import { BITRATE_LIMITS, ConnectionType, MediaCallKind, PeerStats } from "../types/rtc";

/**
 * WebRTC configuration optimized for LAN-first host connections + Google STUN fallback.
 * `iceTransportPolicy: "all"` ensures RFC 1918 host candidates (192.168.x.x, 10.x.x.x)
 * are always gathered and preferred before STUN srflx candidates.
 */
export const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
    { urls: "stun:stun3.l.google.com:19302" },
    { urls: "stun:stun4.l.google.com:19302" },
  ],
  iceTransportPolicy: "all",
  iceCandidatePoolSize: 4,
  bundlePolicy: "max-bundle",
  rtcpMuxPolicy: "require",
};

/**
 * Checks if an IP address or mDNS host belongs to a private local network (LAN/WLAN).
 */
export function isPrivateLanAddress(address?: string | null): boolean {
  if (!address) return false;
  const ip = address.trim().toLowerCase();
  if (!ip) return false;

  if (ip.endsWith(".local")) return true;
  if (ip === "127.0.0.1" || ip === "::1" || ip === "localhost") return true;

  // IPv4 RFC 1918 + link-local
  if (ip.startsWith("192.168.")) return true;
  if (ip.startsWith("10.")) return true;
  if (ip.startsWith("169.254.")) return true;
  if (ip.startsWith("172.")) {
    const secondOctet = Number(ip.split(".")[1]);
    if (secondOctet >= 16 && secondOctet <= 31) return true;
  }

  // IPv6 ULA (fc00::/7) and link-local (fe80::/10)
  if (ip.includes(":") && (ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd"))) {
    return true;
  }

  return false;
}

/**
 * Boosts private IPv4 LAN host ICE candidate priorities in the SDP so WebRTC ICE
 * aggressively prefers direct 192.168.x.x / 10.x.x.x LAN pairs (0 Kbit/s internet upload).
 */
function prioritizeLanCandidatesInSdp(lines: string[]): string[] {
  return lines.map((line) => {
    if (!line.startsWith("a=candidate:")) return line;
    // Format: a=candidate:<foundation> <component> <protocol> <priority> <ip> <port> typ <type> ...
    const parts = line.split(" ");
    if (parts.length < 8) return line;

    const protocol = parts[2]?.toLowerCase();
    const ip = parts[4];
    const typIndex = parts.indexOf("typ");
    const candType = typIndex !== -1 ? parts[typIndex + 1] : "";

    const isRoutableLanIpv4 =
      ip.startsWith("192.168.") ||
      ip.startsWith("10.") ||
      (ip.startsWith("172.") &&
        Number(ip.split(".")[1]) >= 16 &&
        Number(ip.split(".")[1]) <= 31);

    if (candType === "host" && isRoutableLanIpv4) {
      // Highest valid RFC 5245 priority tier for UDP private IPv4 host candidates
      const boostedPriority = protocol === "udp" ? 2130706431 : 2122260223;
      parts[3] = String(boostedPriority);
      return parts.join(" ");
    }

    return line;
  });
}

/**
 * Inserts or updates `b=AS:<kbps>` and `b=TIAS:<bps>` inside a specific media section (`audio` or `video`).
 */
function applySectionBandwidth(lines: string[], mediaType: "audio" | "video", maxBps: number): string[] {
  const maxKbps = Math.round(maxBps / 1000);
  const out: string[] = [];
  let inSection = false;
  let inserted = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith("m=")) {
      inSection = line.startsWith(`m=${mediaType} `);
      inserted = false;
      out.push(line);
      continue;
    }

    if (inSection && (line.startsWith("b=AS:") || line.startsWith("b=TIAS:"))) {
      continue;
    }

    out.push(line);

    if (inSection && !inserted && line.startsWith("c=")) {
      out.push(`b=AS:${maxKbps}`);
      out.push(`b=TIAS:${maxBps}`);
      inserted = true;
    }
  }

  return out;
}

/**
 * Enforces Opus 48kHz Stereo 256 kbps CBR in the SDP:
 * `maxaveragebitrate=256000;stereo=1;sprop-stereo=1;cbr=1;usedtx=0;maxplaybackrate=48000`
 */
function enforceOpusStudioSdp(lines: string[]): string[] {
  let opusPayload: string | null = null;
  for (const line of lines) {
    const match = line.match(/^a=rtpmap:(\d+)\s+opus\/48000\/2/i);
    if (match) {
      opusPayload = match[1];
      break;
    }
  }

  if (!opusPayload) return lines;

  const requiredParams: Record<string, string> = {
    minptime: "10",
    useinbandfec: "1",
    stereo: "1",
    "sprop-stereo": "1",
    maxaveragebitrate: String(BITRATE_LIMITS.AUDIO_OPUS_BPS),
    cbr: "1",
    usedtx: "0",
    maxplaybackrate: "48000",
  };

  const fmtpPrefix = `a=fmtp:${opusPayload} `;
  let foundFmtp = false;

  const updated = lines.map((line) => {
    if (!line.startsWith(fmtpPrefix)) return line;
    foundFmtp = true;

    const rawParams = line.slice(fmtpPrefix.length).trim();
    const paramMap = new Map<string, string>();
    for (const pair of rawParams.split(";")) {
      const trimmed = pair.trim();
      if (!trimmed) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) {
        paramMap.set(trimmed, "");
      } else {
        paramMap.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
      }
    }

    for (const [k, v] of Object.entries(requiredParams)) {
      paramMap.set(k, v);
    }

    const serialized = Array.from(paramMap.entries())
      .map(([k, v]) => (v === "" ? k : `${k}=${v}`))
      .join(";");
    return `${fmtpPrefix}${serialized}`;
  });

  if (!foundFmtp) {
    const rtpmapIdx = updated.findIndex((l) => l.startsWith(`a=rtpmap:${opusPayload} `));
    if (rtpmapIdx !== -1) {
      const serialized = Object.entries(requiredParams)
        .map(([k, v]) => `${k}=${v}`)
        .join(";");
      updated.splice(rtpmapIdx + 1, 0, `${fmtpPrefix}${serialized}`);
    }
  }

  return updated;
}

/**
 * Full SDP transformer passed to PeerJS `sdpTransform` for both offers and answers.
 */
export function mungeSdp(
  sdp: string,
  kind: MediaCallKind,
  customVideoMaxBps?: number
): string {
  const lineEnding = sdp.includes("\r\n") ? "\r\n" : "\n";
  let lines = sdp.split(/\r?\n/);

  lines = prioritizeLanCandidatesInSdp(lines);
  lines = enforceOpusStudioSdp(lines);

  if (kind === "audio") {
    lines = applySectionBandwidth(lines, "audio", BITRATE_LIMITS.AUDIO_OPUS_BPS);
  } else if (kind === "webcam") {
    lines = applySectionBandwidth(
      lines,
      "video",
      customVideoMaxBps ?? BITRATE_LIMITS.WEBCAM_MAX_BPS
    );
  } else if (kind === "screen") {
    lines = applySectionBandwidth(
      lines,
      "video",
      customVideoMaxBps ?? BITRATE_LIMITS.SCREEN_MAX_BPS
    );
  }

  return lines.join(lineEnding);
}

/**
 * Applies sender-side RTP encoding limits (`maxBitrate`, `degradationPreference`, `priority`)
 * directly onto RTCRtpSender so Chromium's encoder respects our exact targets.
 */
export async function applySenderParameters(
  pc: RTCPeerConnection | undefined,
  kind: MediaCallKind,
  customVideoMaxBps?: number
): Promise<void> {
  if (!pc) return;

  const senders = pc.getSenders();
  for (const sender of senders) {
    const track = sender.track;
    if (!track) continue;

    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }

      if (track.kind === "audio") {
        params.encodings[0].maxBitrate = BITRATE_LIMITS.AUDIO_OPUS_BPS;
        params.encodings[0].priority = "high";
        params.encodings[0].networkPriority = "high";
      } else if (track.kind === "video") {
        const maxVideoBps =
          customVideoMaxBps ??
          (kind === "screen" ? BITRATE_LIMITS.SCREEN_MAX_BPS : BITRATE_LIMITS.WEBCAM_MAX_BPS);
        params.encodings[0].maxBitrate = maxVideoBps;
        params.degradationPreference =
          kind === "screen" ? "maintain-resolution" : "maintain-framerate";
      }

      await sender.setParameters(params);
    } catch {
      // Some WebRTC states reject setParameters until negotiation settles; safe to ignore and retry.
    }
  }
}

/**
 * Hints Chromium's WebRTC jitter buffer to keep video playout latency minimal,
 * preventing slow-motion catch-up bursts on Internet P2P connections.
 */
export function applyReceiverLowLatency(pc: RTCPeerConnection | undefined): void {
  if (!pc) return;
  try {
    for (const receiver of pc.getReceivers()) {
      if (receiver.track?.kind !== "video") continue;
      const r = receiver as RTCRtpReceiver & { playoutDelayHint?: number };
      if ("playoutDelayHint" in r) {
        r.playoutDelayHint = 0;
      }
    }
  } catch {
    // Ignore if browser does not support playoutDelayHint
  }
}

export interface StatsAccumulator {
  lastTs: number;
  lastAudioBytes: number;
  lastVideoBytes: number;
}

/**
 * Collects live WebRTC diagnostics (Ping, LAN Direkt vs Internet P2P, Audio/Video bitrate, Packet loss)
 * across all active RTCPeerConnections for a single remote participant.
 */
export async function collectPeerDiagnostics(
  connections: Array<{ kind: MediaCallKind; pc?: RTCPeerConnection }>,
  accumulator: StatsAccumulator,
  fallbackRttMs: number | null
): Promise<PeerStats> {
  let pingMs: number | null = null;
  let connectionType: ConnectionType = "connecting";
  let localIp: string | undefined;
  let remoteIp: string | undefined;
  let localCandidateType: string | undefined;
  let remoteCandidateType: string | undefined;

  let totalAudioBytes = 0;
  let totalVideoBytes = 0;
  let totalPacketsReceived = 0;
  let totalPacketsLost = 0;
  let opusStereo = true;

  for (const { kind, pc } of connections) {
    if (!pc || pc.connectionState === "closed") continue;

    let report: RTCStatsReport;
    try {
      report = await pc.getStats();
    } catch {
      continue;
    }

    const candidates = new Map<string, Record<string, unknown>>();
    let selectedPairId: string | null = null;
    const candidatePairs: Array<Record<string, unknown>> = [];

    report.forEach((stat) => {
      const s = stat as unknown as Record<string, unknown>;
      if (s.type === "local-candidate" || s.type === "remote-candidate") {
        candidates.set(String(s.id), s);
      } else if (s.type === "transport" && s.selectedCandidatePairId) {
        selectedPairId = String(s.selectedCandidatePairId);
      } else if (s.type === "candidate-pair") {
        candidatePairs.push(s);
      } else if (s.type === "inbound-rtp") {
        const mediaKind = String(s.kind || s.mediaType || "");
        const bytes = Number(s.bytesReceived || 0);
        if (mediaKind === "audio") {
          totalAudioBytes += bytes;
        } else if (mediaKind === "video") {
          totalVideoBytes += bytes;
        }
        totalPacketsReceived += Number(s.packetsReceived || 0);
        totalPacketsLost += Math.max(0, Number(s.packetsLost || 0));
      } else if (s.type === "codec") {
        const mime = String(s.mimeType || "").toLowerCase();
        if (mime.includes("opus")) {
          const fmtp = String(s.sdpFmtpLine || "");
          if (fmtp.includes("stereo=0")) {
            opusStereo = false;
          }
        }
      }
    });

    // Prefer the audio connection's selected candidate pair for primary Ping + LAN detection
    if (kind === "audio" || connectionType === "connecting") {
      let activePair = selectedPairId
        ? candidatePairs.find((p) => String(p.id) === selectedPairId)
        : undefined;

      if (!activePair) {
        activePair =
          candidatePairs.find((p) => p.state === "succeeded" && p.nominated === true) ||
          candidatePairs.find((p) => p.state === "succeeded");
      }

      if (activePair) {
        if (typeof activePair.currentRoundTripTime === "number") {
          pingMs = Math.max(0, Math.round(activePair.currentRoundTripTime * 1000));
        }

        const localCand = candidates.get(String(activePair.localCandidateId));
        const remoteCand = candidates.get(String(activePair.remoteCandidateId));

        localCandidateType = localCand ? String(localCand.candidateType || "") : undefined;
        remoteCandidateType = remoteCand ? String(remoteCand.candidateType || "") : undefined;
        localIp = localCand ? String(localCand.address || localCand.ip || "") : undefined;
        remoteIp = remoteCand ? String(remoteCand.address || remoteCand.ip || "") : undefined;

        if (localCandidateType === "relay" || remoteCandidateType === "relay") {
          connectionType = "relay";
        } else if (isPrivateLanAddress(remoteIp)) {
          // Only report LAN Direkt when the remote ICE candidate is genuinely a private LAN IP or .local
          connectionType = "lan";
        } else if (localCandidateType || remoteCandidateType) {
          connectionType = "p2p";
        }
      }
    }
  }

  const now = performance.now();
  let audioBitrateKbps = 0;
  let videoBitrateKbps = 0;

  if (accumulator.lastTs > 0) {
    const dtSec = (now - accumulator.lastTs) / 1000;
    if (dtSec > 0.2) {
      const audioDelta = Math.max(0, totalAudioBytes - accumulator.lastAudioBytes);
      const videoDelta = Math.max(0, totalVideoBytes - accumulator.lastVideoBytes);
      audioBitrateKbps = Math.round((audioDelta * 8) / (dtSec * 1000));
      videoBitrateKbps = Math.round((videoDelta * 8) / (dtSec * 1000));
    }
  }

  accumulator.lastTs = now;
  accumulator.lastAudioBytes = totalAudioBytes;
  accumulator.lastVideoBytes = totalVideoBytes;

  const totalPackets = totalPacketsReceived + totalPacketsLost;
  const packetLossPct =
    totalPackets > 0 ? Math.round((totalPacketsLost / totalPackets) * 1000) / 10 : 0;

  return {
    pingMs: pingMs ?? fallbackRttMs,
    connectionType,
    localIp,
    remoteIp,
    localCandidateType,
    remoteCandidateType,
    audioBitrateKbps,
    videoBitrateKbps,
    packetLossPct,
    opusStereo,
  };
}

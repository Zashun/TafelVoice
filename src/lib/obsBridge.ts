import { TafelRoomManager } from "./roomManager";

export interface ObsServerInfo {
  running: boolean;
  port: number;
  baseUrl: string;
}

interface PendingObsRequest {
  clientId: string;
  userId: string;
  mode: "peer" | "audio";
}

/**
 * Bridges live per-participant WebRTC audio & webcam tracks from TafelRoomManager
 * to local OBS Studio Browser Sources via the Rust HTTP signaling server on 127.0.0.1.
 */
export class ObsBridge {
  private baseUrl: string;
  private manager: TafelRoomManager;
  private pollTimer: number | null = null;
  private activePeers = new Map<string, RTCPeerConnection>();

  constructor(baseUrl: string, manager: TafelRoomManager) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.manager = manager;
  }

  start(): void {
    if (this.pollTimer !== null) return;
    this.pollTimer = window.setInterval(() => {
      this.pollPending().catch(() => {});
    }, 1400);
  }

  stop(): void {
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const pc of this.activePeers.values()) {
      try {
        pc.close();
      } catch {
        // ignore
      }
    }
    this.activePeers.clear();
  }

  private async pollPending(): Promise<void> {
    const res = await fetch(`${this.baseUrl}/obs/api/pending`);
    if (!res.ok) return;
    const list = (await res.json()) as PendingObsRequest[];
    if (!Array.isArray(list) || list.length === 0) return;

    for (const req of list) {
      this.handleRequest(req).catch(() => {});
    }
  }

  private async handleRequest(req: PendingObsRequest): Promise<void> {
    const snap = this.manager.getSnapshot();
    const participant = snap.participants.find((p) => p.userId === req.userId);
    if (!participant) return;

    const audioTracks = participant.audioStream?.getAudioTracks() || [];
    const videoTracks =
      req.mode === "peer" ? participant.webcamStream?.getVideoTracks() || [] : [];

    if (audioTracks.length === 0 && videoTracks.length === 0) return;

    const pc = new RTCPeerConnection({ iceServers: [] });
    this.activePeers.set(req.clientId, pc);

    pc.onconnectionstatechange = () => {
      if (
        pc.connectionState === "disconnected" ||
        pc.connectionState === "failed" ||
        pc.connectionState === "closed"
      ) {
        this.activePeers.delete(req.clientId);
        try {
          pc.close();
        } catch {
          // ignore
        }
      }
    };

    for (const track of audioTracks) {
      if (participant.audioStream) {
        pc.addTrack(track, participant.audioStream);
      }
    }
    for (const track of videoTracks) {
      if (participant.webcamStream) {
        pc.addTrack(track, participant.webcamStream);
      }
    }

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    await new Promise<void>((resolve) => {
      if (pc.iceGatheringState === "complete") {
        resolve();
        return;
      }
      const timer = window.setTimeout(resolve, 400);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === "complete") {
          window.clearTimeout(timer);
          resolve();
        }
      };
    });

    const localSdp = pc.localDescription?.sdp;
    if (!localSdp) return;

    await fetch(`${this.baseUrl}/obs/api/offer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId: req.clientId, sdp: localSdp }),
    });

    // Wait for OBS browser source answer
    for (let i = 0; i < 16; i++) {
      await new Promise((r) => window.setTimeout(r, 350));
      const ansRes = await fetch(
        `${this.baseUrl}/obs/api/answer/${encodeURIComponent(req.clientId)}`
      );
      if (!ansRes.ok) continue;
      const data = (await ansRes.json()) as { sdp?: string | null };
      if (data.sdp) {
        await pc.setRemoteDescription({ type: "answer", sdp: data.sdp });
        return;
      }
    }

    // Timeout cleanup
    this.activePeers.delete(req.clientId);
    pc.close();
  }
}

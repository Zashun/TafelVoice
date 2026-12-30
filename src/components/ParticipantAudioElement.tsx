import { useEffect, useRef } from "react";
import { applyOutputDevice, getSharedAudioContext } from "../lib/audioEngine";

interface ParticipantAudioElementProps {
  peerId: string;
  stream: MediaStream | null;
  volume: number; // 0..200
  muted: boolean;
  outputDeviceId: string;
  label?: string;
  onSpeakingChange?: (peerId: string, isSpeaking: boolean, level: number) => void;
}

/**
 * Dedicated per-participant <audio> output with Web Audio GainNode (0–200% boost),
 * setSinkId output device routing, and lightweight remote speaking detection.
 */
export function ParticipantAudioElement({
  peerId,
  stream,
  volume,
  muted,
  outputDeviceId,
  label = "voice",
  onSpeakingChange,
}: ParticipantAudioElementProps) {
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const onSpeakingRef = useRef(onSpeakingChange);
  onSpeakingRef.current = onSpeakingChange;

  useEffect(() => {
    const audioEl = audioElRef.current;
    if (!audioEl || !stream || stream.getAudioTracks().length === 0) {
      if (audioEl) audioEl.srcObject = null;
      gainNodeRef.current = null;
      return;
    }

    // Chromium/WebView2 workaround: a remote WebRTC MediaStream must be attached to an
    // active <audio> element for MediaStreamAudioSourceNode to pull audio frames.
    const mutedSink = new Audio();
    mutedSink.muted = true;
    mutedSink.autoplay = true;
    mutedSink.srcObject = stream;
    mutedSink.play().catch(() => {});

    let source: MediaStreamAudioSourceNode | null = null;
    let monoSum: GainNode | null = null;
    let gainNode: GainNode | null = null;
    let analyser: AnalyserNode | null = null;
    let destination: MediaStreamAudioDestinationNode | null = null;
    let pollTimer: number | null = null;

    try {
      const ctx = getSharedAudioContext();
      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
      source = ctx.createMediaStreamSource(stream);

      gainNode = ctx.createGain();
      gainNode.channelCount = 2;
      gainNode.channelCountMode = "explicit";
      gainNode.channelInterpretation = "speakers";
      gainNode.gain.value = muted ? 0 : Math.max(0, Math.min(2, volume / 100));
      gainNodeRef.current = gainNode;

      destination = ctx.createMediaStreamDestination();
      destination.channelCount = 2;
      destination.channelCountMode = "explicit";
      destination.channelInterpretation = "speakers";

      if (label === "voice") {
        // Force centered dual-mono (L = R) for voice playback on all peers (LAN & P2P):
        // 1) Downmix to 1ch mono using 'speakers' interpretation (sums L+R evenly)
        // 2) Upmix to 2ch stereo using 'speakers' interpretation (identical L & R channels)
        monoSum = ctx.createGain();
        monoSum.channelCount = 1;
        monoSum.channelCountMode = "explicit";
        monoSum.channelInterpretation = "speakers";
        source.connect(monoSum);
        monoSum.connect(gainNode);
      } else {
        // Preserve true stereo for screenshare audio
        source.connect(gainNode);
      }
      gainNode.connect(destination);

      if (onSpeakingRef.current) {
        analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.6;
        (monoSum ?? source).connect(analyser);
        const buf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));

        pollTimer = window.setInterval(() => {
          if (!analyser || !onSpeakingRef.current) return;
          analyser.getByteTimeDomainData(buf);
          let sumSq = 0;
          for (let i = 0; i < buf.length; i++) {
            const norm = (buf[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.min(1, Math.sqrt(sumSq / buf.length) * 3.2);
          onSpeakingRef.current(peerId, rms > 0.05, rms);
        }, 120);
      }

      audioEl.srcObject = destination.stream;
      audioEl.volume = 1;
      audioEl.muted = muted;
      applyOutputDevice(audioEl, outputDeviceId);
      audioEl.play().catch(() => {});
    } catch {
      // Safe fallback directly to the <audio> element (0..100%)
      audioEl.srcObject = stream;
      audioEl.volume = Math.max(0, Math.min(1, volume / 100));
      audioEl.muted = muted;
      applyOutputDevice(audioEl, outputDeviceId);
      audioEl.play().catch(() => {});
    }

    return () => {
      if (pollTimer !== null) window.clearInterval(pollTimer);
      try {
        source?.disconnect();
        monoSum?.disconnect();
        gainNode?.disconnect();
        analyser?.disconnect();
      } catch {
        // ignore
      }
      gainNodeRef.current = null;
      mutedSink.srcObject = null;
      if (audioEl) {
        audioEl.srcObject = null;
      }
    };
    // Intentionally rebuild graph only when stream or peerId changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream, peerId]);

  // Smoothly update volume (0–200%) and mute state without rebuilding Web Audio graph
  useEffect(() => {
    const audioEl = audioElRef.current;
    if (gainNodeRef.current) {
      const ctx = getSharedAudioContext();
      const target = muted ? 0 : Math.max(0, Math.min(2, volume / 100));
      gainNodeRef.current.gain.setTargetAtTime(target, ctx.currentTime, 0.015);
    } else if (audioEl) {
      audioEl.volume = Math.max(0, Math.min(1, volume / 100));
    }
    if (audioEl) {
      audioEl.muted = muted;
    }
  }, [volume, muted]);

  // Update output device (setSinkId) dynamically
  useEffect(() => {
    applyOutputDevice(audioElRef.current, outputDeviceId);
  }, [outputDeviceId]);

  return (
    <audio
      ref={audioElRef}
      autoPlay
      playsInline
      data-peer-id={peerId}
      data-audio-kind={label}
      className="hidden"
    />
  );
}

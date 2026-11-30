import { soundManager } from "./soundManager";

export function startIncomingRing(): void {
  soundManager.startIncomingRing();
}

export function startOutgoingRing(): void {
  soundManager.startOutgoingRing();
}

export function stopRing(): void {
  soundManager.stopRing();
}

export function playCallChime(kind: "join" | "leave"): void {
  if (kind === "join") {
    soundManager.playCallJoin();
  } else {
    soundManager.playCallLeave();
  }
}

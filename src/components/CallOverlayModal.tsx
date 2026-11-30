import { Phone, PhoneOff, Video } from "lucide-react";
import { CallSignalPayload, Profile, formatHandle, getInitials } from "../types/social";

interface CallOverlayModalProps {
  incomingCall: CallSignalPayload | null;
  outgoingCall: { target: Profile; callId: string; withVideo?: boolean } | null;
  onAccept: (withVideo: boolean) => void;
  onDecline: () => void;
  onCancelOutgoing: () => void;
}

export function CallOverlayModal({
  incomingCall,
  outgoingCall,
  onAccept,
  onDecline,
  onCancelOutgoing,
}: CallOverlayModalProps) {
  if (!incomingCall && !outgoingCall) return null;

  const isIncoming = Boolean(incomingCall);
  const displayHandle = incomingCall
    ? `${incomingCall.fromUsername}#${incomingCall.fromTag}`
    : outgoingCall
      ? formatHandle(outgoingCall.target)
      : "";
  const avatarColor = incomingCall
    ? incomingCall.fromAvatarColor
    : outgoingCall?.target.avatar_color || "#6366f1";
  const initials = getInitials(
    incomingCall ? incomingCall.fromUsername : outgoingCall?.target.username || "TV"
  );

  const isGroupInvite = Boolean(incomingCall?.groupName);
  const isVideoInvite = Boolean(incomingCall?.withVideo || outgoingCall?.withVideo);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-3xl border border-white/10 bg-[#141824] p-7 text-center shadow-2xl">
        <div className="relative mx-auto flex h-24 w-24 items-center justify-center">
          <span
            className="absolute inset-0 animate-ping rounded-full opacity-25"
            style={{ backgroundColor: avatarColor }}
          />
          <div
            className="relative flex h-20 w-20 items-center justify-center rounded-full text-2xl font-bold text-white shadow-xl"
            style={{ backgroundColor: avatarColor }}
          >
            {initials}
          </div>
        </div>

        <h2 className="mt-5 text-lg font-bold text-white">{displayHandle}</h2>
        <p className="mt-1 text-xs text-zinc-400">
          {isIncoming
            ? isGroupInvite
              ? `lädt dich in den Gruppen-Call „${incomingCall?.groupName}“ ein`
              : isVideoInvite
                ? "startet einen Videoanruf · 256 kbit/s Stereo WebRTC"
                : "ruft dich an · 256 kbit/s Stereo WebRTC"
            : isVideoInvite
              ? "Videoanruf klingelt… Warte auf Antwort"
              : "Klingelt… Warte auf Antwort"}
        </p>

        <div className="mt-7 flex flex-col gap-2.5">
          {isIncoming ? (
            <>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => onAccept(true)}
                  className="flex items-center justify-center gap-2 rounded-2xl bg-indigo-500 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 hover:bg-indigo-400 transition-colors"
                >
                  <Video className="h-4.5 w-4.5 shrink-0" />
                  <span>Mit Kamera annehmen</span>
                </button>
                <button
                  type="button"
                  onClick={() => onAccept(false)}
                  className="flex items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-emerald-500/25 hover:bg-emerald-400 transition-colors"
                >
                  <Phone className="h-4.5 w-4.5 shrink-0" />
                  <span>Nur mit Audio annehmen</span>
                </button>
              </div>
              <button
                type="button"
                onClick={onDecline}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-rose-600/90 px-5 py-2.5 text-sm font-semibold text-white hover:bg-rose-500 transition-colors"
              >
                <PhoneOff className="h-4 w-4" />
                <span>Ablehnen</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onCancelOutgoing}
              className="mx-auto flex items-center gap-2 rounded-2xl bg-rose-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-rose-600/25 hover:bg-rose-500 transition-colors"
            >
              <PhoneOff className="h-4.5 w-4.5" />
              <span>Auflegen</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

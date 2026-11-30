export interface Profile {
  id: string;
  username: string;
  tag: string;
  avatar_color: string;
  avatar_url?: string | null;
  created_at?: string;
}

export interface FriendItem {
  friendshipId: string;
  profile: Profile;
  status: "pending" | "accepted";
  direction: "incoming" | "outgoing";
}

export interface Group {
  id: string;
  name: string;
  owner_id: string;
  invite_code: string;
  voice_channel_name: string;
  avatar_url?: string | null;
  banner_url?: string | null;
  description?: string | null;
  accent_color?: string | null;
  created_at: string;
}

export type GroupChannelType = "voice" | "text";

export interface GroupChannel {
  id: string;
  group_id: string;
  name: string;
  type: GroupChannelType;
  icon?: string | null;
  bitrate_kbps: number;
  user_limit: number;
  position: number;
  created_at?: string;
}

export interface GroupMember {
  group_id: string;
  user_id: string;
  role: "owner" | "member";
  role_title?: string | null;
  role_color?: string | null;
  profile: Profile;
}

export interface MessageReaction {
  id: string;
  message_id: string;
  user_id: string;
  emoji: string;
  created_at?: string;
}

export interface ChatMessage {
  id: string;
  sender_id: string;
  recipient_id: string | null;
  group_id: string | null;
  channel_id?: string | null;
  content: string;
  reply_to_id?: string | null;
  is_pinned?: boolean;
  created_at: string;
  sender?: Profile;
  reactions?: MessageReaction[];
  reactions_map?: Record<string, string[]>;
}

export type ManualStatus = "online" | "away" | "dnd";
export type PresenceStatus = "online" | "away" | "dnd" | "in-call" | "offline";

export interface UserPresence {
  userId: string;
  username: string;
  tag: string;
  avatarColor: string;
  avatarUrl?: string | null;
  status: "online" | "away" | "dnd" | "in-call";
  manualStatus?: ManualStatus;
  statusText?: string | null;
  activeVoiceChannelId: string | null;
  activeVoiceChannelLabel: string | null;
}

export interface CallSignalPayload {
  callId: string;
  roomName: string;
  roomSecret: string;
  fromUserId: string;
  fromUsername: string;
  fromTag: string;
  fromAvatarColor: string;
  fromAvatarUrl?: string | null;
  toUserId: string;
  withVideo?: boolean;
  groupId?: string;
  groupInviteCode?: string;
  groupName?: string;
  groupVoiceChannelName?: string;
}

export interface GroupUpgradePayload {
  groupId: string;
  inviteCode: string;
  groupName: string;
  voiceChannelName: string;
  roomName: string;
  roomSecret: string;
  fromUsername: string;
}

export interface ActiveCallMeta {
  kind: "dm" | "group";
  channelId: string; // "dm:<friendId>" or "group:<groupId>"
  title: string;
  subtitle: string;
  roomName: string;
  roomSecret: string;
  groupId?: string;
  friendProfile?: Profile;
}

export function formatHandle(profile: Pick<Profile, "username" | "tag">): string {
  return `${profile.username}#${profile.tag}`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase() || "TV";
}

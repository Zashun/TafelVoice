import { User } from "@supabase/supabase-js";
import {
  ChatMessage,
  FriendItem,
  Group,
  GroupChannel,
  GroupChannelType,
  GroupMember,
  MessageReaction,
  Profile,
} from "../types/social";
import { supabase } from "./supabase";

const AVATAR_COLORS = [
  "#6366f1",
  "#8b5cf6",
  "#ec4899",
  "#10b981",
  "#0ea5e9",
  "#f59e0b",
  "#ef4444",
];

function randomTag(): string {
  return String(Math.floor(Math.random() * 10000)).padStart(4, "0");
}

export async function ensureOwnProfile(user: User): Promise<Profile> {
  const { data: existing, error: fetchError } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  if (existing && !fetchError) {
    return existing as Profile;
  }

  // Fallback if signup trigger hasn't completed or user was created before schema
  const rawName =
    (typeof user.user_metadata?.username === "string" && user.user_metadata.username.trim()) ||
    user.email?.split("@")[0] ||
    "TafelUser";
  const cleanName = rawName.replace(/[#\s]+/g, "").slice(0, 24) || "TafelUser";
  const avatarColor = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];

  const { data: inserted, error: insertError } = await supabase
    .from("profiles")
    .insert({
      id: user.id,
      username: cleanName,
      tag: randomTag(),
      avatar_color: avatarColor,
    })
    .select("*")
    .single();

  if (insertError) {
    // Re-read in case trigger inserted concurrently
    const { data: retry } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", user.id)
      .single();
    if (retry) return retry as Profile;
    throw new Error(insertError.message);
  }

  return inserted as Profile;
}

export async function fetchFriends(myUserId: string): Promise<FriendItem[]> {
  const { data: rows, error } = await supabase
    .from("friendships")
    .select("id, user_id, friend_id, status, created_at")
    .or(`user_id.eq.${myUserId},friend_id.eq.${myUserId}`)
    .order("created_at", { ascending: false });

  if (error) throw new Error(error.message);
  if (!rows || rows.length === 0) return [];

  const otherIds = Array.from(
    new Set(rows.map((r) => (r.user_id === myUserId ? r.friend_id : r.user_id)))
  );

  const { data: profiles, error: profErr } = await supabase
    .from("profiles")
    .select("*")
    .in("id", otherIds);

  if (profErr) throw new Error(profErr.message);
  const profileMap = new Map<string, Profile>(
    (profiles || []).map((p) => [p.id, p as Profile])
  );

  const result: FriendItem[] = [];
  for (const row of rows) {
    const otherId = row.user_id === myUserId ? row.friend_id : row.user_id;
    const profile = profileMap.get(otherId);
    if (!profile) continue;
    result.push({
      friendshipId: row.id,
      profile,
      status: row.status as "pending" | "accepted",
      direction: row.user_id === myUserId ? "outgoing" : "incoming",
    });
  }

  return result;
}

export async function sendFriendRequestByTag(
  myUserId: string,
  handleInput: string
): Promise<Profile> {
  const trimmed = handleInput.trim();
  const hashIdx = trimmed.lastIndexOf("#");
  if (hashIdx <= 0) {
    throw new Error("Bitte im Format Name#1234 eingeben.");
  }

  const username = trimmed.slice(0, hashIdx).trim();
  const tag = trimmed.slice(hashIdx + 1).trim();
  if (!/^\d{4}$/.test(tag)) {
    throw new Error("Der Tag muss genau 4 Ziffern haben (z. B. Basti#4821).");
  }

  const { data: target, error: lookupErr } = await supabase
    .from("profiles")
    .select("*")
    .ilike("username", username)
    .eq("tag", tag)
    .maybeSingle();

  if (lookupErr) throw new Error(lookupErr.message);
  if (!target) {
    throw new Error(`Kein Benutzer „${username}#${tag}“ gefunden.`);
  }
  if (target.id === myUserId) {
    throw new Error("Du kannst dir selbst keine Freundschaftsanfrage senden.");
  }

  const { error: insertErr } = await supabase.from("friendships").insert({
    user_id: myUserId,
    friend_id: target.id,
    status: "pending",
  });

  if (insertErr) {
    if (insertErr.code === "23505") {
      throw new Error("Ihr seid bereits befreundet oder eine Anfrage ist schon offen.");
    }
    throw new Error(insertErr.message);
  }

  return target as Profile;
}

export async function acceptFriendRequest(friendshipId: string): Promise<void> {
  const { error } = await supabase
    .from("friendships")
    .update({ status: "accepted" })
    .eq("id", friendshipId);
  if (error) throw new Error(error.message);
}

export async function deleteFriendship(friendshipId: string): Promise<void> {
  const { error } = await supabase.from("friendships").delete().eq("id", friendshipId);
  if (error) throw new Error(error.message);
}

export async function fetchMyGroups(): Promise<Group[]> {
  const { data, error } = await supabase
    .from("groups")
    .select("*")
    .order("created_at", { ascending: true });

  if (error) throw new Error(error.message);
  return (data || []) as Group[];
}

export async function fetchGroupMembers(groupId: string): Promise<GroupMember[]> {
  let { data: rows, error } = await supabase
    .from("group_members")
    .select("group_id, user_id, role, role_title, role_color")
    .eq("group_id", groupId);

  if (error && (error.message.includes("role_title") || error.message.includes("role_color"))) {
    const fallback = await supabase
      .from("group_members")
      .select("group_id, user_id, role")
      .eq("group_id", groupId);
    rows = (fallback.data || []).map((r) => ({
      ...r,
      role_title: null,
      role_color: null,
    }));
    error = fallback.error;
  }

  if (error) throw new Error(error.message);
  if (!rows || rows.length === 0) return [];

  const ids = rows.map((r) => r.user_id);
  const { data: profiles, error: profErr } = await supabase
    .from("profiles")
    .select("*")
    .in("id", ids);

  if (profErr) throw new Error(profErr.message);
  const profileMap = new Map<string, Profile>(
    (profiles || []).map((p) => [p.id, p as Profile])
  );

  return rows
    .map((r): GroupMember | null => {
      const profile = profileMap.get(r.user_id);
      if (!profile) return null;
      return {
        group_id: r.group_id,
        user_id: r.user_id,
        role: r.role as "owner" | "member",
        role_title: r.role_title ?? null,
        role_color: r.role_color ?? null,
        profile,
      };
    })
    .filter((m): m is GroupMember => m !== null);
}

export async function createGroup(
  ownerId: string,
  name: string,
  voiceChannelName = "Lobby / Zocken"
): Promise<Group> {
  const cleanName = name.trim();
  if (cleanName.length < 2) {
    throw new Error("Gruppenname muss mindestens 2 Zeichen lang sein.");
  }

  const { data, error } = await supabase
    .from("groups")
    .insert({
      name: cleanName,
      owner_id: ownerId,
      voice_channel_name: voiceChannelName.trim() || "Lobby / Zocken",
    })
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  return data as Group;
}

export async function joinGroupByInvite(code: string): Promise<Group> {
  const { data, error } = await supabase.rpc("join_group_by_invite", {
    code: code.trim(),
  });
  if (error) throw new Error(error.message);
  return data as Group;
}

export async function leaveGroup(groupId: string, myUserId: string): Promise<void> {
  const { error } = await supabase
    .from("group_members")
    .delete()
    .eq("group_id", groupId)
    .eq("user_id", myUserId);
  if (error) throw new Error(error.message);
}

export async function updateOwnAvatar(
  userId: string,
  avatarUrl: string | null
): Promise<Profile> {
  const { data, error } = await supabase
    .from("profiles")
    .update({ avatar_url: avatarUrl })
    .eq("id", userId)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data as Profile;
}

export async function updateGroupCustomization(
  groupId: string,
  patch: {
    name?: string;
    voice_channel_name?: string;
    avatar_url?: string | null;
    banner_url?: string | null;
    description?: string | null;
    accent_color?: string | null;
  }
): Promise<Group> {
  let { data, error } = await supabase
    .from("groups")
    .update(patch)
    .eq("id", groupId)
    .select("*")
    .single();
  if (error && error.message.includes("banner_url")) {
    const { banner_url: _omit, ...rest } = patch;
    const retry = await supabase.from("groups").update(rest).eq("id", groupId).select("*").single();
    data = retry.data;
    error = retry.error;
  }
  if (error) throw new Error(error.message);
  return data as Group;
}

export async function fetchGroupChannels(group: Group): Promise<GroupChannel[]> {
  const { data, error } = await supabase
    .from("group_channels")
    .select("*")
    .eq("group_id", group.id)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });

  if (!error && data && data.length > 0) {
    return data as GroupChannel[];
  }

  // Graceful virtual fallback if supabase/group_channels.sql hasn't been executed yet
  return [
    {
      id: `default-text-${group.id}`,
      group_id: group.id,
      name: "allgemein",
      type: "text",
      icon: "💬",
      bitrate_kbps: 256,
      user_limit: 0,
      position: 0,
    },
    {
      id: `default-voice-${group.id}`,
      group_id: group.id,
      name: group.voice_channel_name || "Lobby / Zocken",
      type: "voice",
      icon: "🔊",
      bitrate_kbps: 256,
      user_limit: 0,
      position: 0,
    },
  ];
}

export async function createGroupChannel(
  groupId: string,
  input: {
    name: string;
    type: GroupChannelType;
    icon?: string | null;
    bitrate_kbps?: number;
    user_limit?: number;
    position?: number;
  }
): Promise<GroupChannel> {
  const { data, error } = await supabase
    .from("group_channels")
    .insert({
      group_id: groupId,
      name: input.name.trim(),
      type: input.type,
      icon: input.icon || (input.type === "voice" ? "🔊" : "💬"),
      bitrate_kbps: input.bitrate_kbps ?? 256,
      user_limit: input.user_limit ?? 0,
      position: input.position ?? 0,
    })
    .select("*")
    .single();
  if (error) {
    throw new Error(
      error.message.includes("group_channels")
        ? "Bitte führe einmalig supabase/group_channels.sql im Supabase SQL Editor aus."
        : error.message
    );
  }
  return data as GroupChannel;
}

export async function updateGroupChannel(
  channelId: string,
  patch: {
    name?: string;
    icon?: string | null;
    bitrate_kbps?: number;
    user_limit?: number;
  }
): Promise<GroupChannel> {
  const { data, error } = await supabase
    .from("group_channels")
    .update(patch)
    .eq("id", channelId)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data as GroupChannel;
}

export async function deleteGroupChannel(channelId: string): Promise<void> {
  const { error } = await supabase.from("group_channels").delete().eq("id", channelId);
  if (error) throw new Error(error.message);
}

export async function updateGroupMemberRole(
  groupId: string,
  userId: string,
  roleTitle: string | null,
  roleColor: string | null
): Promise<void> {
  const { error } = await supabase
    .from("group_members")
    .update({
      role_title: roleTitle?.trim() || null,
      role_color: roleColor || null,
    })
    .eq("group_id", groupId)
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
}

export async function removeGroupMember(groupId: string, userId: string): Promise<void> {
  const { error } = await supabase
    .from("group_members")
    .delete()
    .eq("group_id", groupId)
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
}

export async function regenerateGroupInviteCode(groupId: string): Promise<string> {
  const { data, error } = await supabase.rpc("regenerate_group_invite_code", {
    target_group_id: groupId,
  });
  if (!error && typeof data === "string") return data;

  // Fallback direct update for owners if RPC wasn't created yet
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const arr = new Uint8Array(6);
  crypto.getRandomValues(arr);
  const newCode = Array.from(arr, (b) => chars[b % chars.length]).join("");
  const { error: updErr } = await supabase
    .from("groups")
    .update({ invite_code: newCode })
    .eq("id", groupId);
  if (updErr) throw new Error(updErr.message);
  return newCode;
}

export async function togglePinMessage(messageId: string, isPinned: boolean): Promise<void> {
  const { error } = await supabase
    .from("messages")
    .update({ is_pinned: isPinned })
    .eq("id", messageId);
  if (error) throw new Error(error.message);
}

async function attachSendersAndReactions(messages: ChatMessage[]): Promise<ChatMessage[]> {
  if (messages.length === 0) return [];
  const senderIds = Array.from(new Set(messages.map((m) => m.sender_id)));
  const msgIds = messages.map((m) => m.id);

  const [profilesRes, reactionsRes] = await Promise.all([
    supabase.from("profiles").select("*").in("id", senderIds),
    supabase.from("message_reactions").select("*").in("message_id", msgIds),
  ]);

  const map = new Map<string, Profile>(
    (profilesRes.data || []).map((p) => [p.id, p as Profile])
  );
  const tableReactMap = new Map<string, MessageReaction[]>();
  if (!reactionsRes.error && reactionsRes.data) {
    for (const r of reactionsRes.data as MessageReaction[]) {
      const list = tableReactMap.get(r.message_id) || [];
      list.push(r);
      tableReactMap.set(r.message_id, list);
    }
  }

  return messages.map((rawMsg) => {
    const m = rawMsg as ChatMessage & { reactions?: unknown };
    // Support both JSONB `messages.reactions` (`{ "👍": ["uid1", ...] }`) AND `message_reactions` table
    let normalizedReactions: MessageReaction[] = [];
    if (
      m.reactions &&
      typeof m.reactions === "object" &&
      !Array.isArray(m.reactions)
    ) {
      const jsonMap = m.reactions as Record<string, unknown>;
      for (const [emoji, users] of Object.entries(jsonMap)) {
        if (Array.isArray(users)) {
          for (const uid of users) {
            if (typeof uid === "string") {
              normalizedReactions.push({
                id: `${m.id}:${emoji}:${uid}`,
                message_id: m.id,
                user_id: uid,
                emoji,
              });
            }
          }
        }
      }
    }

    const fromTable = tableReactMap.get(m.id) || [];
    if (fromTable.length > 0 && normalizedReactions.length === 0) {
      normalizedReactions = fromTable;
    }

    return {
      ...m,
      content: typeof m.content === "string" ? m.content : String(m.content ?? ""),
      sender: map.get(m.sender_id),
      reactions: normalizedReactions,
    };
  });
}

export async function fetchDmMessages(
  myUserId: string,
  friendId: string
): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from("messages")
    .select("*")
    .is("group_id", null)
    .or(
      `and(sender_id.eq.${myUserId},recipient_id.eq.${friendId}),and(sender_id.eq.${friendId},recipient_id.eq.${myUserId})`
    )
    .order("created_at", { ascending: true })
    .limit(100);

  if (error) throw new Error(error.message);
  return attachSendersAndReactions((data || []) as ChatMessage[]);
}

export async function fetchGroupMessages(
  groupId: string,
  channelId?: string | null,
  includeUnassigned = true
): Promise<ChatMessage[]> {
  const isRealChannel = Boolean(channelId && !channelId.startsWith("default-"));
  let query = supabase
    .from("messages")
    .select("*")
    .eq("group_id", groupId)
    .order("created_at", { ascending: true })
    .limit(120);

  if (isRealChannel && channelId) {
    if (includeUnassigned) {
      query = query.or(`channel_id.eq.${channelId},channel_id.is.null`);
    } else {
      query = query.eq("channel_id", channelId);
    }
  }

  let { data, error } = await query;
  if (error && error.message.includes("channel_id")) {
    const retry = await supabase
      .from("messages")
      .select("*")
      .eq("group_id", groupId)
      .order("created_at", { ascending: true })
      .limit(120);
    data = retry.data;
    error = retry.error;
  }

  if (error) throw new Error(error.message);
  return attachSendersAndReactions((data || []) as ChatMessage[]);
}

export async function sendDmMessage(
  myUserId: string,
  friendId: string,
  content: string,
  replyToId?: string | null
): Promise<ChatMessage> {
  const row: Record<string, unknown> = {
    sender_id: myUserId,
    recipient_id: friendId,
    group_id: null,
    content: content.trim(),
  };
  if (replyToId) row.reply_to_id = replyToId;

  let { data, error } = await supabase.from("messages").insert(row).select("*").single();
  if (error && replyToId && error.message.includes("reply_to_id")) {
    // Graceful fallback if chat_v1_4.sql hasn't been executed yet
    delete row.reply_to_id;
    const retry = await supabase.from("messages").insert(row).select("*").single();
    data = retry.data;
    error = retry.error;
  }

  if (error) throw new Error(error.message);
  const [withSender] = await attachSendersAndReactions([data as ChatMessage]);
  return withSender;
}

export async function sendGroupMessage(
  myUserId: string,
  groupId: string,
  content: string,
  replyToId?: string | null,
  channelId?: string | null
): Promise<ChatMessage> {
  const isRealChannel = Boolean(channelId && !channelId.startsWith("default-"));
  const row: Record<string, unknown> = {
    sender_id: myUserId,
    recipient_id: null,
    group_id: groupId,
    content: content.trim(),
  };
  if (replyToId) row.reply_to_id = replyToId;
  if (isRealChannel && channelId) row.channel_id = channelId;

  let { data, error } = await supabase.from("messages").insert(row).select("*").single();
  if (error && (error.message.includes("reply_to_id") || error.message.includes("channel_id"))) {
    if (error.message.includes("reply_to_id")) delete row.reply_to_id;
    if (error.message.includes("channel_id")) delete row.channel_id;
    const retry = await supabase.from("messages").insert(row).select("*").single();
    data = retry.data;
    error = retry.error;
  }

  if (error) throw new Error(error.message);
  const [withSender] = await attachSendersAndReactions([data as ChatMessage]);
  return withSender;
}

export async function toggleMessageReaction(
  messageId: string,
  userId: string,
  emoji: string,
  alreadyReacted: boolean
): Promise<void> {
  // 1. Prefer atomic SECURITY DEFINER RPC on messages.reactions (jsonb)
  const { error: rpcErr } = await supabase.rpc("toggle_message_reaction", {
    target_message_id: messageId,
    target_emoji: emoji,
  });
  if (!rpcErr) return;

  // 2. Fallback to message_reactions table if fix_reactions.sql hasn't been executed yet
  if (alreadyReacted) {
    const { error } = await supabase
      .from("message_reactions")
      .delete()
      .eq("message_id", messageId)
      .eq("user_id", userId)
      .eq("emoji", emoji);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabase.from("message_reactions").insert({
      message_id: messageId,
      user_id: userId,
      emoji,
    });
    if (error && error.code !== "23505") throw new Error(error.message);
  }
}

import { User } from "@supabase/supabase-js";
import { ChatMessage, FriendItem, Group, GroupMember, Profile } from "../types/social";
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
  const { data: rows, error } = await supabase
    .from("group_members")
    .select("group_id, user_id, role")
    .eq("group_id", groupId);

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
    .map((r) => {
      const profile = profileMap.get(r.user_id);
      if (!profile) return null;
      return {
        group_id: r.group_id,
        user_id: r.user_id,
        role: r.role as "owner" | "member",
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
    description?: string | null;
    accent_color?: string | null;
  }
): Promise<Group> {
  const { data, error } = await supabase
    .from("groups")
    .update(patch)
    .eq("id", groupId)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data as Group;
}

async function attachSenders(messages: ChatMessage[]): Promise<ChatMessage[]> {
  if (messages.length === 0) return [];
  const senderIds = Array.from(new Set(messages.map((m) => m.sender_id)));
  const { data: profiles } = await supabase.from("profiles").select("*").in("id", senderIds);
  const map = new Map<string, Profile>((profiles || []).map((p) => [p.id, p as Profile]));
  return messages.map((m) => ({
    ...m,
    sender: map.get(m.sender_id),
  }));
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
  return attachSenders((data || []) as ChatMessage[]);
}

export async function fetchGroupMessages(groupId: string): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from("messages")
    .select("*")
    .eq("group_id", groupId)
    .order("created_at", { ascending: true })
    .limit(120);

  if (error) throw new Error(error.message);
  return attachSenders((data || []) as ChatMessage[]);
}

export async function sendDmMessage(
  myUserId: string,
  friendId: string,
  content: string
): Promise<ChatMessage> {
  const { data, error } = await supabase
    .from("messages")
    .insert({
      sender_id: myUserId,
      recipient_id: friendId,
      group_id: null,
      content: content.trim(),
    })
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  const [withSender] = await attachSenders([data as ChatMessage]);
  return withSender;
}

export async function sendGroupMessage(
  myUserId: string,
  groupId: string,
  content: string
): Promise<ChatMessage> {
  const { data, error } = await supabase
    .from("messages")
    .insert({
      sender_id: myUserId,
      recipient_id: null,
      group_id: groupId,
      content: content.trim(),
    })
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  const [withSender] = await attachSenders([data as ChatMessage]);
  return withSender;
}

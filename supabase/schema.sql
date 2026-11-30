-- =============================================================================
-- TafelVoice v1.1.0 - Supabase Database Schema, RLS Policies & Auto-Profile Trigger
-- Run this script once in the Supabase SQL Editor:
-- https://supabase.com/dashboard/project/rdebezwaqrfcocdocnit/sql/new
-- =============================================================================

create extension if not exists "pgcrypto";

-- 1. PROFILES
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null check (char_length(trim(username)) >= 2 and char_length(username) <= 32),
  tag text not null check (tag ~ '^[0-9]{4}$'),
  avatar_color text not null default '#6366f1',
  created_at timestamptz not null default now(),
  unique (username, tag)
);

-- 2. FRIENDSHIPS (unique unordered pair prevents duplicate/reverse requests)
create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  friend_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  check (user_id <> friend_id)
);

create unique index if not exists friendships_unique_pair_idx
  on public.friendships (least(user_id, friend_id), greatest(user_id, friend_id));

-- 3. GROUPS (Discord-style Servers) & GROUP MEMBERS
create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) >= 2 and char_length(name) <= 40),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  invite_code text not null unique default upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 8)),
  voice_channel_name text not null default 'Lobby / Zocken',
  created_at timestamptz not null default now()
);

create table if not exists public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

-- 4. MESSAGES (Persistent DM & Group Text Chat)
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid references public.profiles(id) on delete cascade,
  group_id uuid references public.groups(id) on delete cascade,
  content text not null check (char_length(trim(content)) >= 1 and char_length(content) <= 2000),
  created_at timestamptz not null default now(),
  check (
    (recipient_id is not null and group_id is null) or
    (recipient_id is null and group_id is not null)
  )
);

create index if not exists messages_dm_idx
  on public.messages (least(sender_id, recipient_id), greatest(sender_id, recipient_id), created_at desc)
  where recipient_id is not null;

create index if not exists messages_group_idx
  on public.messages (group_id, created_at desc)
  where group_id is not null;

-- =============================================================================
-- HELPER FUNCTIONS (SECURITY DEFINER avoids RLS recursion)
-- =============================================================================

create or replace function public.is_group_member(target_group_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.group_members
    where group_id = target_group_id and user_id = auth.uid()
  );
$$;

-- Join a group via invite code safely under strict RLS
create or replace function public.join_group_by_invite(code text)
returns public.groups
language plpgsql
security definer
set search_path = public
as $$
declare
  target_group public.groups;
begin
  select * into target_group
  from public.groups
  where upper(invite_code) = upper(trim(code))
  limit 1;

  if target_group.id is null then
    raise exception 'Ungültiger Einladungscode';
  end if;

  insert into public.group_members (group_id, user_id, role)
  values (target_group.id, auth.uid(), 'member')
  on conflict (group_id, user_id) do nothing;

  return target_group;
end;
$$;

-- Automatically add group owner as member on group creation
create or replace function public.handle_new_group()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.group_members (group_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict (group_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_group_created on public.groups;
create trigger on_group_created
  after insert on public.groups
  for each row execute function public.handle_new_group();

-- =============================================================================
-- AUTO-PROFILE TRIGGER ON AUTH SIGNUP (random unique 4-digit #Tag)
-- =============================================================================

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  desired_name text;
  candidate_tag text;
  colors text[] := array['#6366f1', '#8b5cf6', '#ec4899', '#10b981', '#0ea5e9', '#f59e0b', '#ef4444'];
  picked_color text;
  attempts int := 0;
begin
  desired_name := coalesce(
    nullif(trim(new.raw_user_meta_data->>'username'), ''),
    split_part(coalesce(new.email, 'User'), '@', 1)
  );
  desired_name := left(regexp_replace(desired_name, '[#\s]+', '', 'g'), 24);
  if char_length(desired_name) < 2 then
    desired_name := 'TafelUser';
  end if;

  picked_color := colors[1 + floor(random() * array_length(colors, 1))::int];

  loop
    attempts := attempts + 1;
    candidate_tag := lpad(floor(random() * 10000)::int::text, 4, '0');
    begin
      insert into public.profiles (id, username, tag, avatar_color)
      values (new.id, desired_name, candidate_tag, picked_color);
      exit;
    exception when unique_violation then
      if attempts >= 25 then
        desired_name := left(desired_name, 18) || lpad(floor(random() * 1000)::int::text, 3, '0');
      end if;
    end;
  end loop;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- =============================================================================
-- ROW LEVEL SECURITY (RLS)
-- =============================================================================

alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.messages enable row level security;

-- PROFILES
drop policy if exists "Profiles readable by authenticated users" on public.profiles;
create policy "Profiles readable by authenticated users"
  on public.profiles for select
  to authenticated
  using (true);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
  on public.profiles for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "Users can insert own profile" on public.profiles;
create policy "Users can insert own profile"
  on public.profiles for insert
  to authenticated
  with check (auth.uid() = id);

-- FRIENDSHIPS
drop policy if exists "Users can view own friendships" on public.friendships;
create policy "Users can view own friendships"
  on public.friendships for select
  to authenticated
  using (auth.uid() = user_id or auth.uid() = friend_id);

drop policy if exists "Users can send friend requests" on public.friendships;
create policy "Users can send friend requests"
  on public.friendships for insert
  to authenticated
  with check (auth.uid() = user_id and status = 'pending');

drop policy if exists "Recipients can accept friend requests" on public.friendships;
create policy "Recipients can accept friend requests"
  on public.friendships for update
  to authenticated
  using (auth.uid() = friend_id)
  with check (auth.uid() = friend_id and status = 'accepted');

drop policy if exists "Users can delete or reject own friendships" on public.friendships;
create policy "Users can delete or reject own friendships"
  on public.friendships for delete
  to authenticated
  using (auth.uid() = user_id or auth.uid() = friend_id);

-- GROUPS
drop policy if exists "Members can view their groups" on public.groups;
create policy "Members can view their groups"
  on public.groups for select
  to authenticated
  using (owner_id = auth.uid() or public.is_group_member(id));

drop policy if exists "Authenticated users can create groups" on public.groups;
create policy "Authenticated users can create groups"
  on public.groups for insert
  to authenticated
  with check (auth.uid() = owner_id);

drop policy if exists "Owners can update their groups" on public.groups;
create policy "Owners can update their groups"
  on public.groups for update
  to authenticated
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

drop policy if exists "Owners can delete their groups" on public.groups;
create policy "Owners can delete their groups"
  on public.groups for delete
  to authenticated
  using (auth.uid() = owner_id);

-- GROUP MEMBERS
drop policy if exists "Group members can view roster" on public.group_members;
create policy "Group members can view roster"
  on public.group_members for select
  to authenticated
  using (public.is_group_member(group_id));

drop policy if exists "Users can leave or owner can remove members" on public.group_members;
create policy "Users can leave or owner can remove members"
  on public.group_members for delete
  to authenticated
  using (
    auth.uid() = user_id or
    exists (select 1 from public.groups g where g.id = group_id and g.owner_id = auth.uid())
  );

-- MESSAGES
drop policy if exists "Users can read their DMs and group messages" on public.messages;
create policy "Users can read their DMs and group messages"
  on public.messages for select
  to authenticated
  using (
    (recipient_id is not null and (auth.uid() = sender_id or auth.uid() = recipient_id)) or
    (group_id is not null and public.is_group_member(group_id))
  );

drop policy if exists "Users can send DMs and group messages" on public.messages;
create policy "Users can send DMs and group messages"
  on public.messages for insert
  to authenticated
  with check (
    auth.uid() = sender_id and (
      (recipient_id is not null and group_id is null) or
      (group_id is not null and recipient_id is null and public.is_group_member(group_id))
    )
  );

-- =============================================================================
-- ENABLE SUPABASE REALTIME FOR LIVE CHAT & FRIENDSHIPS
-- =============================================================================
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'friendships'
  ) then
    alter publication supabase_realtime add table public.friendships;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'group_members'
  ) then
    alter publication supabase_realtime add table public.group_members;
  end if;
end $$;

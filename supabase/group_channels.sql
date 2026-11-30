-- =============================================================================
-- TafelVoice v1.5.0 - Group Channels, Custom Role Badges, Pins & Invite Codes
-- Run this script once in the Supabase SQL Editor.
-- =============================================================================

-- 1. Extend groups, group_members & messages
alter table public.groups
  add column if not exists banner_url text;

alter table public.group_members
  add column if not exists role_title text,
  add column if not exists role_color text;

alter table public.messages
  add column if not exists is_pinned boolean not null default false;

-- 2. Create group_channels table (multiple text & voice channels per group)
create table if not exists public.group_channels (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  name text not null check (char_length(trim(name)) >= 1 and char_length(name) <= 40),
  type text not null check (type in ('voice', 'text')),
  icon text,
  bitrate_kbps int not null default 256 check (bitrate_kbps >= 32 and bitrate_kbps <= 512),
  user_limit int not null default 0 check (user_limit >= 0 and user_limit <= 99),
  position int not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists group_channels_group_pos_idx
  on public.group_channels (group_id, type, position, created_at);

alter table public.messages
  add column if not exists channel_id uuid references public.group_channels(id) on delete cascade;

create index if not exists messages_channel_idx
  on public.messages (channel_id, created_at desc)
  where channel_id is not null;

-- 3. Backfill default #allgemein text channel & existing voice channel for all existing groups
insert into public.group_channels (group_id, name, type, icon, bitrate_kbps, user_limit, position)
select g.id, 'allgemein', 'text', '💬', 256, 0, 0
from public.groups g
where not exists (
  select 1 from public.group_channels c
  where c.group_id = g.id and c.type = 'text'
);

insert into public.group_channels (group_id, name, type, icon, bitrate_kbps, user_limit, position)
select g.id, coalesce(nullif(trim(g.voice_channel_name), ''), 'Lobby / Zocken'), 'voice', '🔊', 256, 0, 0
from public.groups g
where not exists (
  select 1 from public.group_channels c
  where c.group_id = g.id and c.type = 'voice'
);

-- 4. Auto-create default text & voice channels when a new group is created
create or replace function public.handle_new_group_channels()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.group_channels (group_id, name, type, icon, bitrate_kbps, user_limit, position)
  values
    (new.id, 'allgemein', 'text', '💬', 256, 0, 0),
    (new.id, coalesce(nullif(trim(new.voice_channel_name), ''), 'Lobby / Zocken'), 'voice', '🔊', 256, 0, 0);
  return new;
end;
$$;

drop trigger if exists on_group_created_channels on public.groups;
create trigger on_group_created_channels
  after insert on public.groups
  for each row execute function public.handle_new_group_channels();

-- 5. RPC: Regenerate 6-char invite code (Group Owner only)
create or replace function public.regenerate_group_invite_code(target_group_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  new_code text;
begin
  if not exists (
    select 1 from public.groups where id = target_group_id and owner_id = auth.uid()
  ) then
    raise exception 'Nur der Gruppen-Ersteller kann den Code neu generieren.';
  end if;

  new_code := upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 6));

  update public.groups
  set invite_code = new_code
  where id = target_group_id;

  return new_code;
end;
$$;

grant execute on function public.regenerate_group_invite_code(uuid) to authenticated;

-- 6. RLS Policies for group_channels & group_members role updates
alter table public.group_channels enable row level security;

drop policy if exists "Group members can view channels" on public.group_channels;
create policy "Group members can view channels"
  on public.group_channels for select
  to authenticated
  using (public.is_group_member(group_id));

drop policy if exists "Group owners can manage channels" on public.group_channels;
create policy "Group owners can manage channels"
  on public.group_channels for all
  to authenticated
  using (
    exists (
      select 1 from public.groups g
      where g.id = group_id and g.owner_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.groups g
      where g.id = group_id and g.owner_id = auth.uid()
    )
  );

drop policy if exists "Group owners can update member roles" on public.group_members;
create policy "Group owners can update member roles"
  on public.group_members for update
  to authenticated
  using (
    exists (
      select 1 from public.groups g
      where g.id = group_id and g.owner_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.groups g
      where g.id = group_id and g.owner_id = auth.uid()
    )
  );

-- Ensure messages UPDATE policy also allows pinning by participants
drop policy if exists "Participants can update message reactions" on public.messages;
create policy "Participants can update message reactions"
  on public.messages for update
  to authenticated
  using (
    (recipient_id is not null and (auth.uid() = sender_id or auth.uid() = recipient_id)) or
    (group_id is not null and public.is_group_member(group_id))
  )
  with check (
    (recipient_id is not null and (auth.uid() = sender_id or auth.uid() = recipient_id)) or
    (group_id is not null and public.is_group_member(group_id))
  );

-- 7. Enable Supabase Realtime for group_channels & groups
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'group_channels'
  ) then
    alter publication supabase_realtime add table public.group_channels;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'groups'
  ) then
    alter publication supabase_realtime add table public.groups;
  end if;
end $$;

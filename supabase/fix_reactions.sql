-- =============================================================================
-- TafelVoice v1.4.1 - Reliable Emoji Reactions on public.messages (JSONB + RPC)
-- Run this script once in the Supabase SQL Editor.
-- =============================================================================

-- 1. Ensure reply_to_id and reactions jsonb columns exist on public.messages
alter table public.messages
  add column if not exists reply_to_id uuid references public.messages(id) on delete set null,
  add column if not exists reactions jsonb not null default '{}'::jsonb;

-- 2. Allow authenticated DM / Group participants to UPDATE reactions on messages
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

-- 3. Atomic SECURITY DEFINER RPC to toggle an emoji reaction for auth.uid()
create or replace function public.toggle_message_reaction(
  target_message_id uuid,
  target_emoji text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid text := auth.uid()::text;
  msg public.messages;
  current_reactions jsonb;
  users_arr jsonb;
  new_arr jsonb;
begin
  if uid is null then
    raise exception 'Nicht angemeldet';
  end if;

  if target_emoji is null or char_length(trim(target_emoji)) = 0 or char_length(target_emoji) > 16 then
    raise exception 'Ungültiges Emoji';
  end if;

  select * into msg from public.messages where id = target_message_id;
  if msg.id is null then
    raise exception 'Nachricht nicht gefunden';
  end if;

  -- Verify user has access to this DM or group message
  if msg.recipient_id is not null then
    if msg.sender_id <> auth.uid() and msg.recipient_id <> auth.uid() then
      raise exception 'Kein Zugriff auf diese Direktnachricht';
    end if;
  elsif msg.group_id is not null then
    if not public.is_group_member(msg.group_id) then
      raise exception 'Kein Mitglied dieser Gruppe';
    end if;
  end if;

  current_reactions := coalesce(msg.reactions, '{}'::jsonb);
  users_arr := coalesce(current_reactions -> target_emoji, '[]'::jsonb);

  if users_arr ? uid then
    select coalesce(jsonb_agg(elem), '[]'::jsonb)
    into new_arr
    from jsonb_array_elements_text(users_arr) as elem
    where elem <> uid;
  else
    new_arr := users_arr || to_jsonb(uid);
  end if;

  if jsonb_array_length(new_arr) = 0 then
    current_reactions := current_reactions - target_emoji;
  else
    current_reactions := jsonb_set(current_reactions, array[target_emoji], new_arr, true);
  end if;

  update public.messages
  set reactions = current_reactions
  where id = target_message_id;

  return current_reactions;
end;
$$;

grant execute on function public.toggle_message_reaction(uuid, text) to authenticated;

-- 4. Ensure public.messages is in supabase_realtime publication
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;

-- =============================================================================
-- TafelVoice v1.4.0 - Message Replies & Emoji Reactions
-- Run this script once in the Supabase SQL Editor.
-- =============================================================================

-- 1. Add optional reply_to_id to public.messages
alter table public.messages
  add column if not exists reply_to_id uuid references public.messages(id) on delete set null;

-- 2. Create public.message_reactions
create table if not exists public.message_reactions (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (char_length(emoji) >= 1 and char_length(emoji) <= 16),
  created_at timestamptz not null default now(),
  unique (message_id, user_id, emoji)
);

create index if not exists message_reactions_msg_idx
  on public.message_reactions (message_id);

alter table public.message_reactions enable row level security;

drop policy if exists "Authenticated users can read reactions" on public.message_reactions;
create policy "Authenticated users can read reactions"
  on public.message_reactions for select
  to authenticated
  using (true);

drop policy if exists "Users can add own reactions" on public.message_reactions;
create policy "Users can add own reactions"
  on public.message_reactions for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can remove own reactions" on public.message_reactions;
create policy "Users can remove own reactions"
  on public.message_reactions for delete
  to authenticated
  using (auth.uid() = user_id);

-- 3. Enable Supabase Realtime for live reactions
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'message_reactions'
  ) then
    alter publication supabase_realtime add table public.message_reactions;
  end if;
end $$;

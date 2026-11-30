-- =============================================================================
-- TafelVoice v1.5.0 - Profile Avatars, Group Avatars & Banners + Storage RLS
-- Run this script once in the Supabase SQL Editor.
-- =============================================================================

-- 1. Extend profiles & groups tables with customization columns
alter table public.profiles
  add column if not exists avatar_url text;

alter table public.groups
  add column if not exists avatar_url text,
  add column if not exists banner_url text,
  add column if not exists description text,
  add column if not exists accent_color text default '#6366f1';

-- 2. Create public Storage bucket `avatars` (if not already present)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  5242880, -- 5 MB limit (for avatars + group banners)
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
  public = true,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

-- 3. Storage RLS Policies for bucket `avatars` (users/, profiles/ & groups/)
drop policy if exists "Avatars are publicly readable" on storage.objects;
create policy "Avatars are publicly readable"
  on storage.objects for select
  to public
  using (bucket_id = 'avatars');

drop policy if exists "Users can upload own avatar" on storage.objects;
create policy "Users can upload own avatar"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'avatars' and (
      ((storage.foldername(name))[1] in ('users', 'profiles') and (storage.foldername(name))[2] = auth.uid()::text)
      or
      ((storage.foldername(name))[1] = 'groups')
    )
  );

drop policy if exists "Users can update own avatar" on storage.objects;
create policy "Users can update own avatar"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'avatars' and (
      ((storage.foldername(name))[1] in ('users', 'profiles') and (storage.foldername(name))[2] = auth.uid()::text)
      or
      ((storage.foldername(name))[1] = 'groups')
    )
  )
  with check (
    bucket_id = 'avatars' and (
      ((storage.foldername(name))[1] in ('users', 'profiles') and (storage.foldername(name))[2] = auth.uid()::text)
      or
      ((storage.foldername(name))[1] = 'groups')
    )
  );

drop policy if exists "Users can delete own avatar" on storage.objects;
create policy "Users can delete own avatar"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'avatars' and (
      ((storage.foldername(name))[1] in ('users', 'profiles') and (storage.foldername(name))[2] = auth.uid()::text)
      or
      ((storage.foldername(name))[1] = 'groups')
    )
  );

drop policy if exists "Group owners can manage group avatars" on storage.objects;

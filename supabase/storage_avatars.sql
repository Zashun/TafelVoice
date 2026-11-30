-- =============================================================================
-- TafelVoice v1.3.0 - Profile Avatars, Group Customization & Storage RLS
-- Run this script once in the Supabase SQL Editor.
-- =============================================================================

-- 1. Extend profiles & groups tables with customization columns
alter table public.profiles
  add column if not exists avatar_url text;

alter table public.groups
  add column if not exists avatar_url text,
  add column if not exists description text,
  add column if not exists accent_color text default '#6366f1';

-- 2. Create public Storage bucket `avatars` (if not already present)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  2097152, -- 2 MB limit
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
  public = true,
  file_size_limit = 2097152,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

-- 3. Storage RLS Policies for bucket `avatars`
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
      (storage.foldername(name))[1] = 'users' and
      (storage.foldername(name))[2] = auth.uid()::text
    )
  );

drop policy if exists "Users can update own avatar" on storage.objects;
create policy "Users can update own avatar"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'avatars' and (
      (storage.foldername(name))[1] = 'users' and
      (storage.foldername(name))[2] = auth.uid()::text
    )
  )
  with check (
    bucket_id = 'avatars' and (
      (storage.foldername(name))[1] = 'users' and
      (storage.foldername(name))[2] = auth.uid()::text
    )
  );

drop policy if exists "Users can delete own avatar" on storage.objects;
create policy "Users can delete own avatar"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'avatars' and (
      (storage.foldername(name))[1] = 'users' and
      (storage.foldername(name))[2] = auth.uid()::text
    )
  );

drop policy if exists "Group owners can manage group avatars" on storage.objects;
create policy "Group owners can manage group avatars"
  on storage.objects for all
  to authenticated
  using (
    bucket_id = 'avatars' and
    (storage.foldername(name))[1] = 'groups' and
    exists (
      select 1 from public.groups g
      where g.id::text = (storage.foldername(name))[2]
        and g.owner_id = auth.uid()
    )
  )
  with check (
    bucket_id = 'avatars' and
    (storage.foldername(name))[1] = 'groups' and
    exists (
      select 1 from public.groups g
      where g.id::text = (storage.foldername(name))[2]
        and g.owner_id = auth.uid()
    )
  );

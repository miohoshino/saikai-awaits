-- クラブ内の動画 (SPEC v0.2 4-8), step 2: where videos are kept and who can see them.
-- Approved by the client on 2026-11-19.
--   - Only members of the club (minors included) can post and watch; 運営 can watch all.
--   - Videos disappear from view 24 hours after posting (file removal comes in a later step).
--   - Hidden clubs: no posting, and only 運営 can watch.
--   - Video only: no text is stored.

-- True when the caller belongs to the club and the club is not hidden.
-- Takes text so storage policies can pass a folder name without a cast error.
create or replace function public.can_use_club_videos(p_club text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.club_members cm
    join public.clubs c on c.id = cm.club_id
    where cm.club_id::text = p_club and cm.member_id = auth.uid() and not c.hidden
  );
$$;

create table public.club_videos (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  member_id uuid not null default auth.uid() references public.members(id) on delete cascade,
  -- File location in the club-videos bucket: <club id>/<member id>/<file name>
  path text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours'
);
create index club_videos_club_idx on public.club_videos (club_id, created_at desc);
create index club_videos_expires_idx on public.club_videos (expires_at);

alter table public.club_videos enable row level security;
revoke all on public.club_videos from anon, authenticated;
grant select on public.club_videos to authenticated;
-- Only these two columns can be supplied; the poster, times and id are set by the database.
grant insert (club_id, path) on public.club_videos to authenticated;

create policy club_videos_select on public.club_videos for select to authenticated
  using (
    public.is_admin()
    or (expires_at > now() and public.can_use_club_videos(club_id::text))
  );

create policy club_videos_insert on public.club_videos for insert to authenticated
  with check (
    public.is_member()
    and member_id = auth.uid()
    and public.can_use_club_videos(club_id::text)
    and path like club_id::text || '/' || auth.uid()::text || '/%'
    and path !~ '\.\.'
  );

-- Private bucket, 15MB per file, video formats only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('club-videos', 'club-videos', false, 15728640, array['video/mp4','video/webm','video/quicktime'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Watching a file needs a visible video record for it (so membership, the 24 hours and
-- hidden clubs are all checked by the club_videos policy above).
create policy club_videos_file_read on storage.objects for select to authenticated
  using (
    bucket_id = 'club-videos'
    and (public.is_admin() or exists (select 1 from public.club_videos v where v.path = name))
  );

-- Uploading only into <a club I belong to>/<my id>/.
create policy club_videos_file_upload on storage.objects for insert to authenticated
  with check (
    bucket_id = 'club-videos'
    and public.is_member()
    and (storage.foldername(name))[2] = auth.uid()::text
    and public.can_use_club_videos((storage.foldername(name))[1])
  );

revoke execute on function public.can_use_club_videos(text) from public, anon;
grant execute on function public.can_use_club_videos(text) to authenticated;

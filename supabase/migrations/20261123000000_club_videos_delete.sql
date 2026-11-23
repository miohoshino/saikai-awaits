-- クラブ内の動画 (SPEC v0.2 4-8), step 6: deleting a video by hand.
-- Approved by the client on 2026-11-23.
-- Who can delete: the poster, an admin of the club, or 運営. Everyone else is refused.
-- Only the record is deleted here; the file then has no record and the hourly cleanup
-- (cleanup-club-videos) removes it within about an hour. Nobody can open it meanwhile,
-- because watching a file needs a visible record.

create or replace function public.delete_club_video(p_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare v public.club_videos;
begin
  select * into v from public.club_videos where id = p_id;
  if not found then raise exception 'not_found'; end if;
  if not (
    v.member_id = auth.uid()
    or public.is_admin()
    or exists (select 1 from public.club_members m
               where m.club_id = v.club_id and m.member_id = auth.uid() and m.is_admin)
  ) then
    raise exception 'not_allowed';
  end if;
  delete from public.club_videos where id = p_id;
end;
$$;
revoke execute on function public.delete_club_video(uuid) from public, anon;
grant execute on function public.delete_club_video(uuid) to authenticated;

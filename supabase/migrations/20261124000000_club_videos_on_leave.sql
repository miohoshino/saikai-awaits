-- クラブ内の動画 (SPEC v0.2 4-8, decision E), step 7: when someone stops belonging to a club,
-- their videos in that club are deleted at once.
-- Approved by the client on 2026-11-24.
-- Works for every way membership ends: leaving the club, withdrawal, 運営 deleting the member,
-- and the club being deleted. The files are then removed by the hourly cleanup.

create or replace function public.club_members_delete_videos()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  delete from public.club_videos where club_id = old.club_id and member_id = old.member_id;
  return old;
end;
$$;
revoke execute on function public.club_members_delete_videos() from public, anon, authenticated;

drop trigger if exists club_members_delete_videos on public.club_members;
create trigger club_members_delete_videos
  after delete on public.club_members
  for each row execute function public.club_members_delete_videos();

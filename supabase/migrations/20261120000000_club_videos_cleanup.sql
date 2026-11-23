-- クラブ内の動画 (SPEC v0.2 4-8), step 5: remove videos 24 hours after posting.
-- Approved by the client on 2026-11-20.
-- Every hour pg_cron calls the cleanup-club-videos Edge Function, which deletes expired
-- files and records, and files left without a record (failed posts) after 1 hour.
-- SQL cannot delete storage files itself, so the function does it through the storage API.
--
-- Needs two Vault secrets, created outside this file so they never reach git:
--   club_videos_cleanup_url    https://<project ref>.supabase.co/functions/v1/cleanup-club-videos
--   club_videos_cleanup_secret same value as the function's CLEANUP_SECRET

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- Files in the club-videos bucket with no video record, older than 1 hour.
-- Only the cleanup function (service role) can call this.
create or replace function public.club_video_orphans()
returns table (name text)
language sql stable security definer
set search_path = ''
as $$
  select o.name from storage.objects o
  where o.bucket_id = 'club-videos'
    and o.created_at < now() - interval '1 hour'
    and not exists (select 1 from public.club_videos v where v.path = o.name)
  limit 500;
$$;
revoke execute on function public.club_video_orphans() from public, anon, authenticated;
grant execute on function public.club_video_orphans() to service_role;

select cron.schedule(
  'cleanup-club-videos',
  '17 * * * *',
  $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'club_videos_cleanup_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cleanup-key', (select decrypted_secret from vault.decrypted_secrets where name = 'club_videos_cleanup_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $job$
);

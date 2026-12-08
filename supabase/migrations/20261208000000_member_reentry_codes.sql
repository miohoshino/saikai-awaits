-- ログインIDとパスワード (SPEC v0.3 3-1, 4-7), step 6: 運営's re-entry code.
-- Approved by the client on 2026-12-08 (also for members who never registered a login ID).
--   - 運営 issues a one-time code, valid 24 hours, after checking it is really that person.
--     Issuing again replaces the previous code. The code itself is shown once and kept only as a hash.
--   - The person enters it on the entrance screen: they see their login ID (or register one
--     if they have none), set a new password and are signed in. A 3-hour lock is cleared.
--   - A log keeps who issued a code to whom and when (not the code). It is deleted with the member.

create table public.member_reentry_codes (
  member_id uuid primary key references public.members(id) on delete cascade,
  code_hash text not null unique,
  expires_at timestamptz not null,
  issued_by uuid references public.members(id) on delete set null,
  issued_at timestamptz not null default now()
);
alter table public.member_reentry_codes enable row level security;
revoke all on public.member_reentry_codes from public, anon, authenticated;

create table public.member_reentry_log (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete cascade,
  issued_by uuid references public.members(id) on delete set null,
  issued_at timestamptz not null default now(),
  used_at timestamptz
);
alter table public.member_reentry_log enable row level security;
revoke all on public.member_reentry_log from public, anon, authenticated;

create or replace function public.reentry_code_hash(p_code text)
returns text
language sql immutable
set search_path = ''
as $$
  select encode(extensions.digest(upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex');
$$;
revoke execute on function public.reentry_code_hash(text) from public, anon, authenticated;

-- 運営 only. Returns the new code (shown once).
create or replace function public.admin_issue_reentry_code(p_member uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  raw text := ''; code text; until timestamptz := now() + interval '24 hours';
  b bytea := extensions.gen_random_bytes(12);
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_member = auth.uid() then raise exception 'not_self'; end if;
  if not exists (select 1 from public.members where id = p_member) then raise exception 'not_found'; end if;
  for i in 0..11 loop
    raw := raw || substr(alphabet, (get_byte(b, i) % length(alphabet)) + 1, 1);
  end loop;
  code := substr(raw, 1, 4) || '-' || substr(raw, 5, 4) || '-' || substr(raw, 9, 4);
  insert into public.member_reentry_codes (member_id, code_hash, expires_at, issued_by)
  values (p_member, public.reentry_code_hash(code), until, auth.uid())
  on conflict (member_id) do update
    set code_hash = excluded.code_hash, expires_at = excluded.expires_at,
        issued_by = excluded.issued_by, issued_at = now();
  insert into public.member_reentry_log (member_id, issued_by) values (p_member, auth.uid());
  return jsonb_build_object('code', code, 'expires_at', until);
end;
$$;
revoke execute on function public.admin_issue_reentry_code(uuid) from public, anon;
grant execute on function public.admin_issue_reentry_code(uuid) to authenticated;

-- 運営 only: which members have a code still valid, and until when.
create or replace function public.admin_reentry_codes()
returns table (member_id uuid, expires_at timestamptz)
language sql stable security definer
set search_path = ''
as $$
  select c.member_id, c.expires_at from public.member_reentry_codes c
  where public.is_admin() and c.expires_at > now();
$$;
revoke execute on function public.admin_reentry_codes() from public, anon;
grant execute on function public.admin_reentry_codes() to authenticated;

-- Edge Function only: the member and login ID (null if none) for a valid code.
create or replace function public.find_reentry_code(p_code text)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object('member_id', c.member_id, 'login_id', l.login_id)
  from public.member_reentry_codes c
  left join public.member_logins l on l.member_id = c.member_id
  where c.code_hash = public.reentry_code_hash(p_code) and c.expires_at > now();
$$;
revoke execute on function public.find_reentry_code(text) from public, anon, authenticated;
grant execute on function public.find_reentry_code(text) to service_role;

-- Edge Function only, after the new password is set: the code is used up and any lock cleared.
create or replace function public.use_reentry_code(p_code text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare m uuid;
begin
  delete from public.member_reentry_codes
  where code_hash = public.reentry_code_hash(p_code) and expires_at > now()
  returning member_id into m;
  if m is null then raise exception 'invalid_code'; end if;
  update public.member_logins set failed_count = 0, locked_until = null, updated_at = now() where member_id = m;
  update public.member_reentry_log set used_at = now()
  where id = (select id from public.member_reentry_log where member_id = m and used_at is null order by issued_at desc limit 1);
  return m;
end;
$$;
revoke execute on function public.use_reentry_code(text) from public, anon, authenticated;
grant execute on function public.use_reentry_code(text) to service_role;

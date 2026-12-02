-- ログインIDとパスワード (SPEC v0.3 3-1), step 2: registering a login ID, password and the
-- secret question answer. Approved by the client on 2026-11-30.
--   - The password is kept by Supabase Auth (the account gets a hidden address <id>@login.saikai-awaits.invalid).
--   - This table keeps the login ID and the secret answer (bcrypt hash). Nobody can read it
--     from the app; only the account-login Edge Function (service role) uses it.
--   - The member sees only their own login ID, through my_login_id().
--   - Withdrawal deletes the member, which deletes this row.

create table public.member_logins (
  member_id uuid primary key references public.members(id) on delete cascade,
  login_id text not null unique check (login_id ~ '^[a-z0-9]{4,20}$'),
  answer_hash text not null,
  failed_count int not null default 0,
  locked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.member_logins enable row level security;
revoke all on public.member_logins from public, anon, authenticated;

-- The caller's own login ID, or null when not registered.
create or replace function public.my_login_id()
returns text
language sql stable security definer
set search_path = ''
as $$
  select login_id from public.member_logins where member_id = auth.uid();
$$;
revoke execute on function public.my_login_id() from public, anon;
grant execute on function public.my_login_id() to authenticated;

-- Used by the Edge Function only. The answer is normalised to YYYY-MM before hashing.
create or replace function public.create_member_login(p_member uuid, p_login_id text, p_answer text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_answer !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'invalid_answer'; end if;
  insert into public.member_logins (member_id, login_id, answer_hash)
  values (p_member, lower(p_login_id), extensions.crypt(p_answer, extensions.gen_salt('bf')));
end;
$$;
revoke execute on function public.create_member_login(uuid, text, text) from public, anon, authenticated;
grant execute on function public.create_member_login(uuid, text, text) to service_role;

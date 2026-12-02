-- ログインIDとパスワード (SPEC v0.3 3-1), step 4: new password with the secret question.
-- Approved by the client on 2026-12-02.
--   - 10 wrong answers in a row lock the secret question for 3 hours; then 10 more tries.
--   - A right answer resets the count.
--   - Only the account-login Edge Function (service role) can call the check.

alter table public.member_logins drop column if exists locked;
alter table public.member_logins add column if not exists locked_until timestamptz;

-- Returns {"status":"ok","member_id":...} | {"status":"wrong"} | {"status":"locked","until":...}.
-- An unknown login ID answers "wrong", the same as a wrong answer.
create or replace function public.check_member_answer(p_login_id text, p_answer text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare r public.member_logins; fails int;
begin
  select * into r from public.member_logins where login_id = lower(trim(p_login_id)) for update;
  if not found then return jsonb_build_object('status', 'wrong'); end if;

  if r.locked_until is not null and r.locked_until > now() then
    return jsonb_build_object('status', 'locked', 'until', r.locked_until);
  end if;
  if r.locked_until is not null then  -- the 3 hours are over: 10 new tries
    r.failed_count := 0;
  end if;

  if p_answer ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
     and r.answer_hash = extensions.crypt(p_answer, r.answer_hash) then
    update public.member_logins set failed_count = 0, locked_until = null, updated_at = now()
    where member_id = r.member_id;
    return jsonb_build_object('status', 'ok', 'member_id', r.member_id);
  end if;

  fails := r.failed_count + 1;
  update public.member_logins
  set failed_count = fails,
      locked_until = case when fails >= 10 then now() + interval '3 hours' else null end,
      updated_at = now()
  where member_id = r.member_id;
  if fails >= 10 then
    return jsonb_build_object('status', 'locked', 'until', now() + interval '3 hours');
  end if;
  return jsonb_build_object('status', 'wrong');
end;
$$;
revoke execute on function public.check_member_answer(text, text) from public, anon, authenticated;
grant execute on function public.check_member_answer(text, text) to service_role;

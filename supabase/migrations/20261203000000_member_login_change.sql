-- ログインIDとパスワード (SPEC v0.3 3-1), step 5: changing the secret answer from My Page.
-- Approved by the client on 2026-12-03. A new answer also clears the wrong-answer count and
-- any 3-hour lock. Only the account-login Edge Function (service role) can call it, after it
-- has checked the member's current password.

create or replace function public.set_member_answer(p_member uuid, p_answer text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_answer !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'invalid_answer'; end if;
  update public.member_logins
  set answer_hash = extensions.crypt(p_answer, extensions.gen_salt('bf')),
      failed_count = 0, locked_until = null, updated_at = now()
  where member_id = p_member;
  if not found then raise exception 'not_registered'; end if;
end;
$$;
revoke execute on function public.set_member_answer(uuid, text) from public, anon, authenticated;
grant execute on function public.set_member_answer(uuid, text) to service_role;

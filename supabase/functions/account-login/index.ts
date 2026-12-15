// ログインIDとパスワード (SPEC v0.3 3-1).
// action "recover": before signing in, a member who forgot the password sets a new one with
// the login ID and the secret answer (10 wrong in a row lock it for 3 hours; see
// check_member_answer in migration 20261202000000).
// actions "code_check" / "code_use": a member with 運営's re-entry code (one-time, 24 hours)
// sees their login ID, or registers one if they have none, and sets a new password.
// action "change": a signed-in member changes their password or secret answer; the current
// password is checked first.
// action "register": a signed-in member adds a login ID, password and secret answer to their
// own account, so they can sign in from other browsers. The password is kept by Supabase Auth
// under a hidden address <id>@login.saikai-awaits.invalid (no email is collected or sent).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

export const LOGIN_DOMAIN = "login.saikai-awaits.invalid";
const ID_RE = /^[a-z0-9]{4,20}$/;
const ANSWER_RE = /^[0-9]{4}-(0[1-9]|1[0-2])$/;

// Only the app's own pages may call this from a browser (release R4): the domain, the Vercel address and local development.
const ALLOWED_ORIGINS = new Set([
  "https://www.saikai-awaits.jp",
  "https://saikai-awaits.jp",
  "https://saikai-awaits-mocha.vercel.app",
  "http://localhost:3000",
]);
const cors = {
  "Vary": "Origin",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function register(req: Request, body: Record<string, unknown>) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: { user } } = await admin.auth.getUser(token);
  if (!user) return reply({ error: "not_signed_in" }, 401);

  const loginId = String(body.login_id || "").trim().toLowerCase();
  const password = String(body.password || "");
  const answer = String(body.answer || "");
  if (!ID_RE.test(loginId)) return reply({ error: "invalid_id" }, 400);
  if (password.length < 8 || password.length > 72) return reply({ error: "invalid_password" }, 400);
  if (!ANSWER_RE.test(answer)) return reply({ error: "invalid_answer" }, 400);

  const { data: member } = await admin.from("members").select("id").eq("id", user.id).maybeSingle();
  if (!member) return reply({ error: "not_member" }, 403);
  const { data: existing } = await admin.from("member_logins").select("member_id").eq("member_id", user.id).maybeSingle();
  if (existing) return reply({ error: "already_registered" }, 409);

  const { error: e1 } = await admin.rpc("create_member_login", { p_member: user.id, p_login_id: loginId, p_answer: answer });
  if (e1) return reply({ error: e1.code === "23505" ? "id_taken" : "failed" }, e1.code === "23505" ? 409 : 500);

  const { error: e2 } = await admin.auth.admin.updateUserById(user.id, {
    email: `${loginId}@${LOGIN_DOMAIN}`, password, email_confirm: true,
  });
  if (e2) {
    console.error("updateUserById", e2.message);
    await admin.from("member_logins").delete().eq("member_id", user.id);
    return reply({ error: "failed" }, 500);
  }
  return reply({ ok: true, login_id: loginId });
}

async function signedInUser(req: Request) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: { user } } = await admin.auth.getUser(token);
  return user;
}

async function change(req: Request, body: Record<string, unknown>) {
  const user = await signedInUser(req);
  if (!user?.email?.endsWith("@" + LOGIN_DOMAIN)) return reply({ error: "not_signed_in" }, 401);

  // Check the current password with a throwaway sign-in, then end only that sign-in.
  const check = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: pwErr } = await check.auth.signInWithPassword({ email: user.email, password: String(body.current_password || "") });
  if (pwErr) return reply({ error: pwErr.status === 429 ? "rate_limited" : "wrong_password" }, pwErr.status === 429 ? 429 : 400);
  await check.auth.signOut({ scope: "local" });

  if (body.kind === "password") {
    const password = String(body.password || "");
    if (password.length < 8 || password.length > 72) return reply({ error: "invalid_password" }, 400);
    const { error } = await admin.auth.admin.updateUserById(user.id, { password });
    if (error) throw new Error("updateUserById: " + error.message);
    return reply({ ok: true });
  }
  if (body.kind === "answer") {
    const answer = String(body.answer || "");
    if (!ANSWER_RE.test(answer)) return reply({ error: "invalid_answer" }, 400);
    const { error } = await admin.rpc("set_member_answer", { p_member: user.id, p_answer: answer });
    if (error) throw new Error("set_member_answer: " + error.message);
    return reply({ ok: true });
  }
  return reply({ error: "bad_request" }, 400);
}

async function findCode(code: string) {
  const { data, error } = await admin.rpc("find_reentry_code", { p_code: code });
  if (error) throw new Error("find_reentry_code: " + error.message);
  return data as { member_id: string; login_id: string | null } | null;
}

async function codeCheck(body: Record<string, unknown>) {
  const found = await findCode(String(body.code || ""));
  if (!found) return reply({ error: "invalid_code" }, 400);
  return reply({ ok: true, login_id: found.login_id });
}

async function codeUse(body: Record<string, unknown>) {
  const code = String(body.code || "");
  const password = String(body.password || "");
  const found = await findCode(code);
  if (!found) return reply({ error: "invalid_code" }, 400);
  if (password.length < 8 || password.length > 72) return reply({ error: "invalid_password" }, 400);

  let loginId = found.login_id;
  if (loginId) {
    const { error } = await admin.auth.admin.updateUserById(found.member_id, { password });
    if (error) throw new Error("updateUserById: " + error.message);
  } else {
    loginId = String(body.login_id || "").trim().toLowerCase();
    const answer = String(body.answer || "");
    if (!ID_RE.test(loginId)) return reply({ error: "invalid_id" }, 400);
    if (!ANSWER_RE.test(answer)) return reply({ error: "invalid_answer" }, 400);
    const { error: e1 } = await admin.rpc("create_member_login", { p_member: found.member_id, p_login_id: loginId, p_answer: answer });
    if (e1) return reply({ error: e1.code === "23505" ? "id_taken" : "failed" }, e1.code === "23505" ? 409 : 500);
    const { error: e2 } = await admin.auth.admin.updateUserById(found.member_id, {
      email: `${loginId}@${LOGIN_DOMAIN}`, password, email_confirm: true,
    });
    if (e2) {
      await admin.from("member_logins").delete().eq("member_id", found.member_id);
      throw new Error("updateUserById: " + e2.message);
    }
  }
  const { error: e3 } = await admin.rpc("use_reentry_code", { p_code: code });
  if (e3) throw new Error("use_reentry_code: " + e3.message);
  return reply({ ok: true, login_id: loginId });
}

async function recover(body: Record<string, unknown>) {
  const loginId = String(body.login_id || "").trim().toLowerCase();
  const password = String(body.password || "");
  const answer = String(body.answer || "");
  if (password.length < 8 || password.length > 72) return reply({ error: "invalid_password" }, 400);
  if (!ID_RE.test(loginId) || !ANSWER_RE.test(answer)) return reply({ error: "wrong" }, 400);

  const { data, error } = await admin.rpc("check_member_answer", { p_login_id: loginId, p_answer: answer });
  if (error) throw new Error("check_member_answer: " + error.message);
  if (data?.status === "locked") return reply({ error: "locked", until: data.until }, 423);
  if (data?.status !== "ok") return reply({ error: "wrong" }, 400);

  const { error: e2 } = await admin.auth.admin.updateUserById(data.member_id, { password });
  if (e2) throw new Error("updateUserById: " + e2.message);
  return reply({ ok: true });
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  // A browser on some other site is turned away; calls without an Origin (not from a browser page) are unaffected.
  if (origin && !ALLOWED_ORIGINS.has(origin)) return new Response(JSON.stringify({ error: "origin" }), { status: 403, headers: { "Content-Type": "application/json" } });
  const res = await handle(req);
  if (origin) res.headers.set("Access-Control-Allow-Origin", origin);
  return res;
});

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "method" }, 405);
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { return reply({ error: "bad_request" }, 400); }
  try {
    if (body.action === "register") return await register(req, body);
    if (body.action === "recover") return await recover(body);
    if (body.action === "change") return await change(req, body);
    if (body.action === "code_check") return await codeCheck(body);
    if (body.action === "code_use") return await codeUse(body);
    return reply({ error: "unknown_action" }, 400);
  } catch (e) {
    console.error(e);
    return reply({ error: "failed" }, 500);
  }
}

// Supabase Edge Function "accounts".
// Actions (POST JSON { action, ... }):
//   reset   anyone: { email } emails a password reset link. Always answers ok, so it never
//           reveals whether an email has an account. At most 3 emails per address per hour.
//   list    admin only: every account with its name, phone, sign-in dates and what it holds.
//   update  admin only: { id, full_name, phone, email } changes a client's details.
//   delete  admin only: { id } deletes a client account and everything in it: profile, plans
//           (the floor plan is saved inside the plan), quotes, submissions, timeline, confirmed
//           quotes, document records and the uploaded files. Admin accounts cannot be deleted here.
// The reset link opens SITE_URL/planner.html, where the client sets a new password.
// Secrets (Supabase dashboard, Edge Functions, Secrets):
//   SITE_URL            optional, defaults to https://frankspace-lovat.vercel.app (change it when the domain is live)
//   GMAIL_USER, GMAIL_APP_PASSWORD   send the reset email from this Gmail account, if set
//   RESEND_API_KEY, QUOTE_FROM_EMAIL send through Resend, if the sender is on a verified domain
//   Without either, Supabase's own email service sends the reset email.
import { createClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const URL_ = Deno.env.get('SUPABASE_URL')!;
const db = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const SITE = (Deno.env.get('SITE_URL') || 'https://frankspace-lovat.vercel.app').replace(/\/+$/, '');
const BUCKET = 'client-docs';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?\d{8,15}$/;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/* ---------- Password reset ---------- */

function resetHtml(name: string, link: string) {
  return `<div style="font-family:Arial,sans-serif;color:#1f2a44;max-width:520px;line-height:1.5">
  <p>Hello${name ? ' ' + esc(name) : ''},</p>
  <p>We received a request to reset the password for your Frank Space account. Press the button below to choose a new password. The link works once and expires in 1 hour.</p>
  <p style="margin:28px 0"><a href="${esc(link)}" style="background:#1f2a44;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600">Choose a new password</a></p>
  <p style="font-size:13px;color:#6b7280">If the button does not work, copy this link into your browser:<br><span style="word-break:break-all">${esc(link)}</span></p>
  <p style="font-size:13px;color:#6b7280">If you did not ask for this, you can ignore this email. Your password stays the same.</p>
  <p>Frank Space<br><span style="color:#6b7280">Just being Frank, from start to finish</span></p></div>`;
}

async function sendReset(to: string, name: string, link: string): Promise<string | null> {
  const subject = 'Reset your Frank Space password';
  const html = resetHtml(name, link);
  const gUser = Deno.env.get('GMAIL_USER');
  const gPass = (Deno.env.get('GMAIL_APP_PASSWORD') || '').replace(/\s/g, '');
  if (gUser && gPass) {
    try {
      const t = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: gUser, pass: gPass } });
      await t.sendMail({ from: `"Frank Space" <${gUser}>`, to, subject, html });
      return 'gmail';
    } catch (e) { console.error('Gmail failed', String(e).slice(0, 300)); }
  }
  const key = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('QUOTE_FROM_EMAIL');
  if (key && from && !/resend\.dev/i.test(from)) {
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [to], subject, html }),
      });
      if (r.ok) return 'resend';
      console.error('Resend failed', r.status, (await r.text()).slice(0, 300));
    } catch (e) { console.error('Resend unreachable', String(e).slice(0, 200)); }
  }
  return null;
}

async function reset(body: Record<string, unknown>) {
  const email = String(body.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) return json({ error: 'Please enter a valid email address.' }, 400);
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const [mine, all] = await Promise.all([
    db.from('password_reset_log').select('id', { count: 'exact', head: true }).eq('email', email).gte('sent_at', hourAgo),
    db.from('password_reset_log').select('id', { count: 'exact', head: true }).gte('sent_at', hourAgo),
  ]);
  if ((mine.count ?? 0) >= 3 || (all.count ?? 0) >= 60) { console.log('reset rate-limited'); return json({ ok: true }); }
  await db.from('password_reset_log').insert({ email });

  const { data, error } = await db.auth.admin.generateLink({ type: 'recovery', email });
  if (error || !data?.properties?.hashed_token) { console.log('reset: no account or link error'); return json({ ok: true }); }
  const link = `${SITE}/planner.html#recovery=${encodeURIComponent(data.properties.hashed_token)}`;
  const name = String((data.user?.user_metadata as Record<string, unknown>)?.full_name || '').split(' ')[0];
  const via = await sendReset(email, name, link);
  if (!via) {
    // Fall back to Supabase's own email service (uses its own link to the site).
    const anon = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, { auth: { persistSession: false } });
    const r = await anon.auth.resetPasswordForEmail(email, { redirectTo: `${SITE}/planner.html` });
    console.log('reset via supabase', r.error ? r.error.message : 'sent');
  } else console.log('reset via', via);
  return json({ ok: true });
}

/* ---------- Admin ---------- */

async function caller(req: Request) {
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data } = await db.auth.getUser(token);
  if (!data?.user) return null;
  const { data: a } = await db.from('admins').select('user_id').eq('user_id', data.user.id).maybeSingle();
  return a ? data.user : null;
}

async function allUsers() {
  const out = [];
  for (let page = 1; page < 50; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    out.push(...data.users);
    if (data.users.length < 1000) break;
  }
  return out;
}

async function list() {
  const [users, p, a, q, s, d, cq] = await Promise.all([
    allUsers(),
    db.from('profiles').select('id, full_name, phone, email'),
    db.from('admins').select('user_id'),
    db.from('quotes').select('user_id'),
    db.from('quote_submissions').select('user_id'),
    db.from('client_documents').select('user_id'),
    db.from('confirmed_quotes').select('user_id, status'),
  ]);
  const count = (rows: { user_id: string }[] | null, id: string) => (rows || []).filter((r) => r.user_id === id).length;
  const admins = new Set((a.data || []).map((r) => r.user_id));
  const accounts = users.map((u) => {
    const prof = (p.data || []).find((r) => r.id === u.id);
    const meta = (u.user_metadata || {}) as Record<string, unknown>;
    return {
      id: u.id,
      email: u.email,
      full_name: prof?.full_name ?? meta.full_name ?? '',
      phone: prof?.phone ?? meta.phone ?? '',
      created_at: u.created_at,
      last_sign_in_at: u.last_sign_in_at,
      is_admin: admins.has(u.id),
      quotes: count(q.data, u.id),
      submissions: count(s.data, u.id),
      documents: count(d.data, u.id),
      confirmed_quotes: (cq.data || []).filter((r) => r.user_id === u.id && r.status === 'issued').length,
    };
  }).sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)));
  return json({ accounts });
}

async function update(body: Record<string, unknown>) {
  const id = String(body.id || '');
  const fullName = String(body.full_name || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const phone = String(body.phone || '').replace(/[\s()-]/g, '');
  const email = String(body.email || '').trim().toLowerCase();
  if (!id) return json({ error: 'No account given.' }, 400);
  if (fullName.length < 2) return json({ error: 'Please enter the full name.' }, 400);
  if (phone && !PHONE_RE.test(phone)) return json({ error: 'Please enter a valid mobile number, for example +65 9123 4567.' }, 400);
  if (!EMAIL_RE.test(email)) return json({ error: 'Please enter a valid email address.' }, 400);
  const { data: got, error: ge } = await db.auth.admin.getUserById(id);
  if (ge || !got?.user) return json({ error: 'That account no longer exists.' }, 404);
  const patch: Record<string, unknown> = { user_metadata: { ...(got.user.user_metadata || {}), full_name: fullName, phone } };
  if (email !== got.user.email) { patch.email = email; patch.email_confirm = true; }
  const { error } = await db.auth.admin.updateUserById(id, patch);
  if (error) {
    if (/already|registered|exists|unique/i.test(error.message)) return json({ error: 'Another account already uses that email.' }, 409);
    return json({ error: `Could not update the account (${error.message}).` }, 400);
  }
  const pr = await db.from('profiles').upsert({ id, full_name: fullName, phone, email }, { onConflict: 'id' });
  if (pr.error) return json({ error: `Login updated, but the profile was not (${pr.error.message}).` }, 500);
  return json({ ok: true });
}

async function listFolder(prefix: string): Promise<string[]> {
  const paths: string[] = [];
  for (let offset = 0; offset < 100000; offset += 1000) {
    const { data, error } = await db.storage.from(BUCKET).list(prefix, { limit: 1000, offset });
    if (error || !data?.length) break;
    for (const f of data) {
      if (f.id) paths.push(`${prefix}/${f.name}`);
      else paths.push(...await listFolder(`${prefix}/${f.name}`)); // a sub-folder
    }
    if (data.length < 1000) break;
  }
  return paths;
}

async function remove(body: Record<string, unknown>, me: { id: string }) {
  const id = String(body.id || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'No account given.' }, 400);
  if (id === me.id) return json({ error: 'You cannot delete your own account here.' }, 400);
  const { data: adm } = await db.from('admins').select('user_id').eq('user_id', id).maybeSingle();
  if (adm) return json({ error: 'This is an admin account. Remove its admin rights first.' }, 400);
  const { data: got } = await db.auth.admin.getUserById(id);
  if (!got?.user) return json({ error: 'That account no longer exists.' }, 404);

  // 1. Uploaded files: everything in the client's folder, plus any file a document record points to.
  const { data: docs } = await db.from('client_documents').select('path').eq('user_id', id);
  const paths = [...new Set([...(await listFolder(id)), ...(docs || []).map((d) => d.path).filter(Boolean)])];
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await db.storage.from(BUCKET).remove(paths.slice(i, i + 100));
    if (error) return json({ error: `Could not delete the uploaded files (${error.message}). Nothing else was deleted.` }, 500);
  }
  // 2. The account. Profile, plans (with the floor plan), quotes, submissions, journey,
  //    milestones, confirmed quotes and document records are removed with it by the database.
  const { error } = await db.auth.admin.deleteUser(id);
  if (error) return json({ error: `Files deleted, but the account was not (${error.message}).` }, 500);
  console.log('account deleted', id, 'files', paths.length);
  return json({ ok: true, files: paths.length });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: 'Bad request' }, 400); }
  try {
    if (body.action === 'reset') return await reset(body);
    const me = await caller(req);
    if (!me) return json({ error: 'Admin sign-in required.' }, 403);
    if (body.action === 'list') return await list();
    if (body.action === 'update') return await update(body);
    if (body.action === 'delete') return await remove(body, me);
    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    console.error('accounts error', String(e).slice(0, 300));
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
});

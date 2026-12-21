// Supabase Edge Function "submit-quote".
// A signed-in client presses "Submit to Frank Space for discount". The browser sends the quote
// as a PDF plus the items behind it. This function:
//   1. checks the sign-in and looks up the client's name and phone from their account,
//   2. works out the total again from the private rate card, so an edited page cannot fake a price,
//   3. records the submission, and
//   4. emails Frank Space (Resend) with the client's details and the PDF attached, and
//   5. emails the client a copy of their quote with a short thank-you.
// Secrets (Supabase dashboard, Edge Functions, Secrets):
//   RESEND_API_KEY      Resend API key
//   QUOTE_TO_EMAIL      where submissions are sent
//   QUOTE_FROM_EMAIL    sender, e.g. "Frank Space <quotes@yourdomain.sg>", once your domain is verified in Resend.
//                       Needed for the client's copy: without a verified domain Resend only delivers to your own address.
//   QUOTE_REPLY_TO      optional address clients reach when they reply (defaults to QUOTE_TO_EMAIL)
//   GMAIL_USER, GMAIL_APP_PASSWORD
//                       optional: send the client's copy from this Gmail account (Google app password,
//                       needs 2-Step Verification). Used instead of Resend for the client's copy while
//                       there is no verified domain. Gmail is reached on port 465; Supabase blocks 25 and 587.
import { createClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6';
import { priceAll } from './price_core.js';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

const MAX_PDF_BASE64 = 8 * 1024 * 1024; // about 6 MB of PDF
const MAX_PER_HOUR = 5;

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const money = (n: number | null) => (n == null ? 'not available' : 'S$' + Math.round(n).toLocaleString('en-SG'));

async function sendEmail(key: string, msg: Record<string, unknown>) {
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(msg),
    });
    return res.ok ? null : `Resend ${res.status}: ${(await res.text()).slice(0, 300)}`;
  } catch (e) {
    return `Resend unreachable: ${String(e).slice(0, 200)}`;
  }
}

// Send through Gmail (SMTP over TLS, port 465). Returns null when sent, otherwise the reason.
async function sendGmail(user: string, pass: string, msg: { to: string; replyTo?: string; subject: string; html: string; filename: string; pdf: string }) {
  try {
    const transport = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass } });
    await transport.sendMail({
      from: `"Frank Space" <${user}>`,
      to: msg.to,
      replyTo: msg.replyTo,
      subject: msg.subject,
      html: msg.html,
      attachments: [{ filename: msg.filename, content: msg.pdf, encoding: 'base64', contentType: 'application/pdf' }],
    });
    return null;
  } catch (e) {
    return `Gmail: ${String((e as Error)?.message || e).slice(0, 300)}`;
  }
}

async function rateCardTotal(items: Record<string, { on?: boolean }>, property: string) {
  const [ri, rs] = await Promise.all([
    db.from('rate_items').select('*'),
    db.from('rate_settings').select('key,value'),
  ]);
  if (ri.error || rs.error) return null;
  const rates: Record<string, unknown> = {};
  for (const r of ri.data) rates[`${r.category}|${r.item_id}`] = r;
  const s = Object.fromEntries(rs.data.map((x) => [x.key, x.value == null ? null : Number(x.value)]));
  const settings = {
    premium_factor: s.premium_factor ?? 1,
    condition_factors: [s.factor_lay_new ?? 1, s.factor_overlay ?? 1, s.factor_hack_replace ?? 1],
    wastage_pct: s.wastage_pct ?? 0,
    hack_psf: s.hack_psf ?? null,
  };
  const on = Object.fromEntries(Object.entries(items).filter(([, x]) => x && x.on));
  const prices = priceAll(rates, settings, { property, items: on });
  let total = 0;
  for (const p of Object.values(prices) as { price: number | null; pending?: boolean }[]) {
    if (p.pending) continue; // priced at the site visit, left out of the total
    if (p.price == null) return null;
    total += p.price;
  }
  return total;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  // 1. Who is this?
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: auth } = await db.auth.getUser(token);
  const user = auth?.user;
  if (!user) return json({ error: 'Please sign in again.' }, 401);

  let body: { ref?: string; property?: string; type?: string; total?: number; pdf?: string; items?: Record<string, { on?: boolean }>; text?: string };
  try { body = await req.json(); } catch { return json({ error: 'Bad request' }, 400); }
  const ref = String(body.ref || '').slice(0, 40);
  const pdf = String(body.pdf || '');
  const items = body.items && typeof body.items === 'object' ? body.items : {};
  if (!/^FS-[\w-]+$/.test(ref) || !pdf || pdf.length > MAX_PDF_BASE64 || !/^[A-Za-z0-9+/=]+$/.test(pdf) || Object.keys(items).length > 200) {
    return json({ error: 'Bad request' }, 400);
  }

  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await db.from('quote_submissions').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('created_at', since);
  if ((count ?? 0) >= MAX_PER_HOUR) return json({ error: 'You have sent several quotes in the last hour. Please try again later, or call us.' }, 429);

  const { data: profile } = await db.from('profiles').select('full_name,phone,email').eq('id', user.id).maybeSingle();
  const meta = (user.user_metadata || {}) as Record<string, string>;
  const name = profile?.full_name || meta.full_name || '';
  const phone = profile?.phone || meta.phone || '';
  const email = user.email || profile?.email || '';
  const property = String(body.property || '').slice(0, 120);
  const clientTotal = Number.isFinite(Number(body.total)) ? Math.round(Number(body.total)) : null;

  // 2. Check the total against the rate card.
  const checked = await rateCardTotal(items, body.type === 'Condo' ? 'Condo' : 'HDB');
  const matches = checked != null && clientTotal != null && checked === clientTotal;
  const check = checked == null
    ? 'Could not be checked against the rate card.'
    : matches
      ? `Matches the rate card (${money(checked)}).`
      : `DOES NOT MATCH. The client's page showed ${money(clientTotal)}, the rate card gives ${money(checked)} for the same items. Use the rate card figure.`;

  // 3. Record it.
  const { data: row } = await db.from('quote_submissions').insert({
    user_id: user.id, ref, full_name: name, phone, email, property, client_total: clientTotal, rate_card_total: checked,
  }).select('id').single();

  // 4. Email Frank Space.
  const key = Deno.env.get('RESEND_API_KEY');
  const to = Deno.env.get('QUOTE_TO_EMAIL');
  const from = Deno.env.get('QUOTE_FROM_EMAIL') || 'Frank Space quotes <onboarding@resend.dev>';
  let emailError: string | null = null;
  if (!key || !to) {
    emailError = 'Email not set up (RESEND_API_KEY or QUOTE_TO_EMAIL missing)';
  } else {
    const tel = phone.replace(/[^\d+]/g, '');
    const html = `
      <h2 style="margin:0 0 8px">Discount request ${esc(ref)}</h2>
      <p>A client has submitted their quote and asked for a discount. The PDF is attached.</p>
      <table cellpadding="6" style="border-collapse:collapse">
        <tr><td><b>Name</b></td><td>${esc(name)}</td></tr>
        <tr><td><b>Mobile</b></td><td><a href="tel:${esc(tel)}">${esc(phone)}</a></td></tr>
        <tr><td><b>Email</b></td><td><a href="mailto:${esc(email)}">${esc(email)}</a></td></tr>
        <tr><td><b>Home</b></td><td>${esc(property)}</td></tr>
        <tr><td><b>Total</b></td><td>${money(clientTotal)}</td></tr>
        <tr><td><b>Price check</b></td><td>${esc(check)}</td></tr>
      </table>
      ${body.text ? `<h3>Quote summary</h3><pre style="font-family:inherit;white-space:pre-wrap">${esc(String(body.text).slice(0, 20000))}</pre>` : ''}
      <p style="color:#777">Reply to this email to answer the client directly.</p>`;
    emailError = await sendEmail(key, {
      from,
      to: to.split(',').map((x) => x.trim()).filter(Boolean),
      reply_to: email || undefined,
      subject: `Discount request ${ref}: ${name || email}, ${money(clientTotal)}`,
      html,
      attachments: [{ filename: `Frank-Space-quote-${ref}.pdf`, content: pdf }],
    });
  }

  // 5. The client's copy.
  let clientError: string | null = null;
  const gmailUser = Deno.env.get('GMAIL_USER');
  const gmailPass = (Deno.env.get('GMAIL_APP_PASSWORD') || '').replace(/\s/g, '');
  const useGmail = !!(gmailUser && gmailPass);
  if (!key && !useGmail) {
    clientError = 'Email not set up (no RESEND_API_KEY or Gmail secrets)';
  } else if (!email) {
    clientError = 'No client email';
  } else {
    const first = (name || '').split(' ')[0];
    const replyTo = Deno.env.get('QUOTE_REPLY_TO') || (to || '').split(',')[0].trim() || undefined;
    const clientHtml = `
      <div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1d2640;max-width:560px">
        <p style="font-size:20px;font-weight:bold;margin:0 0 16px">Frank<span style="color:#e0674a">Space</span></p>
        <p>Hi ${esc(first || 'there')},</p>
        <p>Thank you for planning your renovation with us. Your quote <b>${esc(ref)}</b> has been sent to Frank Space with your request for a discount.</p>
        <p>Our consultant will get back to you for a friendly meetup to go through your plan, answer your questions and talk about what we can do on the price.</p>
        <p>Your quote is attached as a PDF for your records.</p>
        <table cellpadding="4" style="border-collapse:collapse;margin:8px 0 16px">
          <tr><td style="color:#6b7280">Reference</td><td><b>${esc(ref)}</b></td></tr>
          <tr><td style="color:#6b7280">Home</td><td>${esc(property)}</td></tr>
          <tr><td style="color:#6b7280">Total estimate</td><td><b>${money(checked ?? clientTotal)}</b></td></tr>
        </table>
        <p style="font-size:13px;color:#6b7280">This is a preliminary estimate, not a binding quotation. Permit and approval charges are not included.</p>
        <p>Just being Frank, from start to finish.<br>The Frank Space team</p>
      </div>`;
    const subject = `Your Frank Space quote ${ref}`;
    const filename = `Frank-Space-quote-${ref}.pdf`;
    clientError = useGmail
      ? await sendGmail(gmailUser!, gmailPass, { to: email, replyTo, subject, html: clientHtml, filename, pdf })
      : await sendEmail(key!, {
      from,
      to: [email],
      reply_to: replyTo,
      subject: `Your Frank Space quote ${ref}`,
      html: clientHtml,
      attachments: [{ filename: `Frank-Space-quote-${ref}.pdf`, content: pdf }],
    });
  }

  if (row) {
    await db.from('quote_submissions').update({
      emailed: !emailError, email_error: emailError, client_emailed: !clientError, client_email_error: clientError,
    }).eq('id', row.id);
  }
  if (emailError) console.error('submit-quote team email', ref, emailError);
  if (clientError) console.error('submit-quote client email', ref, clientError);

  // The client's request is on record either way; the team can also see it in quote_submissions.
  return json({ ok: true, ref, copySent: !clientError });
});

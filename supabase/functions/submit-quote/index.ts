// Supabase Edge Function "submit-quote".
// A signed-in client presses "Submit to Frank Space for discount". The browser sends the quote
// as a PDF plus the items behind it. This function:
//   1. checks the sign-in and looks up the client's name and phone from their account,
//   2. works out the total again from the private rate card, so an edited page cannot fake a price,
//   3. records the submission, and
//   4. emails Frank Space (Resend) with the client's details and the PDF attached.
// Secrets (Supabase dashboard, Edge Functions, Secrets):
//   RESEND_API_KEY      Resend API key
//   QUOTE_TO_EMAIL      where submissions are sent
//   QUOTE_FROM_EMAIL    optional sender, e.g. "Frank Space <quotes@yourdomain.sg>" once your domain is verified in Resend
import { createClient } from 'npm:@supabase/supabase-js@2';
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

async function rateCardTotal(items: Record<string, { on?: boolean }>) {
  const [ri, rs] = await Promise.all([
    db.from('rate_items').select('category,item_id,kind,price,options,decking_rate,has_grade,has_condition'),
    db.from('rate_settings').select('key,value'),
  ]);
  if (ri.error || rs.error) return null;
  const rates: Record<string, unknown> = {};
  for (const r of ri.data) rates[`${r.category}|${r.item_id}`] = r;
  const s = Object.fromEntries(rs.data.map((x) => [x.key, Number(x.value)]));
  const settings = {
    premium_factor: s.premium_factor ?? 1,
    condition_factors: [s.factor_lay_new ?? 1, s.factor_overlay ?? 1, s.factor_hack_replace ?? 1],
  };
  const on = Object.fromEntries(Object.entries(items).filter(([, x]) => x && x.on));
  const prices = priceAll(rates, settings, { items: on });
  let total = 0;
  for (const p of Object.values(prices) as { price: number | null }[]) {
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

  let body: { ref?: string; property?: string; total?: number; pdf?: string; items?: Record<string, { on?: boolean }>; text?: string };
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
  const checked = await rateCardTotal(items);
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
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from,
          to: to.split(',').map((x) => x.trim()).filter(Boolean),
          reply_to: email || undefined,
          subject: `Discount request ${ref}: ${name || email}, ${money(clientTotal)}`,
          html,
          attachments: [{ filename: `Frank-Space-quote-${ref}.pdf`, content: pdf }],
        }),
      });
      if (!res.ok) emailError = `Resend ${res.status}: ${(await res.text()).slice(0, 300)}`;
    } catch (e) {
      emailError = `Resend unreachable: ${String(e).slice(0, 200)}`;
    }
  }
  if (row) await db.from('quote_submissions').update({ emailed: !emailError, email_error: emailError }).eq('id', row.id);
  if (emailError) console.error('submit-quote', ref, emailError);

  // The client's request is on record either way; the team can also see it in quote_submissions.
  return json({ ok: true, ref });
});

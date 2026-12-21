// Supabase Edge Function "price": works out planner prices from the private rate card.
// The browser sends the items a client is looking at; it gets back prices for those only.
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

// Keep the rate card in memory for a minute, so edits show up quickly without a database read per click.
let cache: { at: number; rates: Record<string, unknown>; settings: unknown } | null = null;
async function loadRates() {
  if (cache && Date.now() - cache.at < 60_000) return cache;
  const [items, settings] = await Promise.all([
    db.from('rate_items').select('*'),
    db.from('rate_settings').select('key,value'),
  ]);
  if (items.error || settings.error) throw new Error('rate card unavailable');
  const rates: Record<string, unknown> = {};
  for (const r of items.data) rates[`${r.category}|${r.item_id}`] = r;
  const s = Object.fromEntries(settings.data.map((x) => [x.key, x.value == null ? null : Number(x.value)]));
  cache = {
    at: Date.now(),
    rates,
    settings: {
      premium_factor: s.premium_factor ?? 1,
      condition_factors: [s.factor_lay_new ?? 1, s.factor_overlay ?? 1, s.factor_hack_replace ?? 1],
      wastage_pct: s.wastage_pct ?? 0,
      hack_psf: s.hack_psf ?? null,
    },
  };
  return cache;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  let body: { items?: Record<string, unknown> };
  try { body = await req.json(); } catch { return json({ error: 'Bad request' }, 400); }
  const count = Object.keys(body?.items || {}).length;
  if (!count || count > 200) return json({ error: 'Bad request' }, 400);
  try {
    const { rates, settings } = await loadRates();
    return json({ prices: priceAll(rates, settings, body) });
  } catch {
    return json({ error: 'Prices are unavailable right now' }, 503);
  }
});

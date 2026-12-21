// Frank Space pricing. Runs on the server only (Supabase Edge Functions "price" and "submit-quote").
// rates:    { "category|item": row of rate_items }
// settings: { premium_factor, condition_factors: [lay new, overlay, hack and replace], wastage_pct, hack_psf }
// request:  { property: 'HDB' | 'Condo', items: { "roomId|category|itemId": { on, grade, condition, option, qty } } }
// Returns   { "roomId|category|itemId": { price, from, unit, standard, options, rates, parts, pending } } in S$.
//
// HDB and condo: every price column has a *_condo twin. For a condo the twin is used when it is filled in,
// otherwise the HDB figure. A rate that is blank in both makes the item "pending": priced at the site visit.
//
// Flooring and tiling (rows with a labour rate) are priced per sq ft:
//   material (Basic or Premium) x area x (1 + wastage)  +  labour x works scope factor x area
//   + hacking and disposal x area, for "To hack and replace".
// Decking replaces all of that with one decking rate per sq ft.

const round = (n) => (n == null || !Number.isFinite(n) ? null : Math.round(n));
const r2 = (n) => Math.round(n * 100) / 100;
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const pick = (r, field, condo) => {
  if (condo) {
    const c = r[`${field}_condo`];
    if (c != null && c !== '') return c;
  }
  return r[field];
};

export function priceAll(rates, settings, request) {
  const out = {};
  const condo = Boolean(request && request.property === 'Condo');
  const factors = settings.condition_factors;
  const premium = settings.premium_factor;
  const wastage = settings.wastage_pct ?? 0;
  const hackPsf = settings.hack_psf ?? null;
  const noQty = { price: null, from: null, unit: null, standard: null, options: null };

  for (const [key, x] of Object.entries((request && request.items) || {})) {
    const parts = key.split('|');
    if (parts.length !== 3 || !x) continue;
    const r = rates[`${parts[1]}|${parts[2]}`];
    if (!r) continue;

    if (r.kind === 'choice') {
      const raw = pick(r, 'options', condo) || {};
      const perUnit = r.unit != null && r.unit !== '';
      const qty = perUnit ? Number(x.qty) : 1;
      if (perUnit && !(qty > 0 && qty <= 100000)) { out[key] = noQty; continue; }
      const unitRates = {};
      const options = {};
      for (const [name, p] of Object.entries(raw)) {
        const rate = num(p);
        unitRates[name] = rate;
        options[name] = rate == null ? null : round(rate * qty);
      }
      const names = Object.keys(options);
      const chosen = names.includes(x.option) ? x.option : names[0];
      const known = Object.values(options).filter((v) => v != null);
      const from = known.length ? Math.min(...known) : null;
      if (options[chosen] == null) {
        out[key] = { ...noQty, from, options, rates: unitRates, pending: true };
        continue;
      }
      out[key] = { price: options[chosen], from, unit: perUnit ? unitRates[chosen] : null, standard: options[chosen], options, rates: unitRates };
      continue;
    }

    const grade = r.has_grade || r.kind === 'grade' || r.kind === 'floor';
    const cond = r.has_condition || r.kind === 'floor';
    let qty = 1;
    if (r.kind === 'measured') {
      qty = Number(x.qty);
      if (!(qty > 0) || qty > 100000) { out[key] = noQty; continue; }
    }
    const ci = cond ? (Number.isInteger(x.condition) ? x.condition : 0) : 0;
    const base = num(pick(r, 'price', condo));
    const premRaw = num(pick(r, 'price_premium', condo));
    const labour = num(pick(r, 'labour', condo));
    const deckRate = num(pick(r, 'decking_rate', condo));
    const isPremium = grade && x.grade === 'Premium';
    const premRate = premRaw ?? (base == null ? null : base * premium);

    // Decking: one rate per sq ft.
    if (cond && ci === 3 && deckRate != null) {
      const p = round(deckRate * qty);
      out[key] = { price: p, from: p, unit: deckRate, standard: p, options: null };
      continue;
    }

    // Flooring and tiling: material + labour + hacking, per sq ft.
    if (labour != null) {
      const matQty = qty * (1 + wastage);
      const f = cond ? (factors[ci] ?? 1) : 1;
      const from = base == null ? null : round(base * matQty + labour * qty * Math.min(...factors));
      const hack = cond && ci === 2 ? hackPsf : 0;
      if (base == null || (isPremium && premRate == null) || hack == null) {
        out[key] = { ...noQty, from, pending: true };
        continue;
      }
      const lab = labour * f * qty + hack * qty;
      const standard = base * matQty + lab;
      const current = (isPremium ? premRate : base) * matQty + lab;
      out[key] = {
        price: round(current), from, unit: null, standard: round(standard), options: null,
        parts: {
          area: Math.round(qty * 10) / 10,
          materialQty: Math.round(matQty * 10) / 10,
          wastage,
          material: r2(isPremium ? premRate : base),
          labour: r2(labour * f),
          hack: hack ? r2(hack) : 0,
        },
      };
      continue;
    }

    // Everything else: one rate (per unit for measured items), Premium where chosen.
    if (base == null || (isPremium && premRate == null)) {
      out[key] = { ...noQty, pending: true };
      continue;
    }
    const condFactor = cond ? (factors[ci] ?? 1) : 1;
    const standard = base * qty * condFactor;
    const current = (isPremium ? premRate : base) * qty * condFactor;
    const from = base * qty * (cond ? Math.min(...factors) : 1);
    out[key] = { price: round(current), from: round(from), unit: round(base), standard: round(standard), options: null };
  }
  return out;
}

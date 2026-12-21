// Frank Space pricing (copy of ../price/price_core.js: keep the two files the same).
// rates:    { "category|item": { kind, price, options, decking_rate, has_grade, has_condition } }
// settings: { premium_factor, condition_factors: [lay new, overlay, hack and replace] }
// request:  { items: { "roomId|category|itemId": { on, grade, condition, option, qty } } }
// Returns   { "roomId|category|itemId": { price, from, unit, standard, options } } in S$, rounded.

const round = (n) => (n == null || !Number.isFinite(n) ? null : Math.round(n));

export function priceAll(rates, settings, request) {
  const out = {};
  const factors = settings.condition_factors;
  const premium = settings.premium_factor;
  for (const [key, x] of Object.entries((request && request.items) || {})) {
    const parts = key.split('|');
    if (parts.length !== 3) continue;
    const r = rates[`${parts[1]}|${parts[2]}`];
    if (!r) continue;

    if (r.kind === 'choice') {
      const options = {};
      for (const [name, p] of Object.entries(r.options || {})) options[name] = round(Number(p));
      const names = Object.keys(options);
      const chosen = names.includes(x.option) ? x.option : names[0];
      out[key] = { price: options[chosen], from: Math.min(...Object.values(options)), unit: null, standard: options[chosen], options };
      continue;
    }

    const grade = r.has_grade || r.kind === 'grade' || r.kind === 'floor';
    const cond = r.has_condition || r.kind === 'floor';
    let qty = 1;
    if (r.kind === 'measured') {
      qty = Number(x.qty);
      if (!(qty > 0) || qty > 100000) { out[key] = { price: null, from: null, unit: round(Number(r.price)), standard: null, options: null }; continue; }
    }
    const decking = cond && x.condition === 3 && r.decking_rate != null;
    const unit = decking ? Number(r.decking_rate) : Number(r.price);
    const condFactor = cond && !decking ? (factors[x.condition] ?? 1) : 1;
    const standard = unit * qty * condFactor;
    const current = standard * (grade && x.grade === 'Premium' ? premium : 1);
    const from = Number(r.price) * qty * (cond ? Math.min(...factors) : 1);
    out[key] = { price: round(current), from: round(from), unit: round(unit), standard: round(standard), options: null };
  }
  return out;
}

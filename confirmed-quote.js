/*
  Confirmed quotes (public.confirmed_quotes in Supabase).
  After the planner estimate, the Frank Space admin goes through it with the client, edits
  the lines and prices, and issues a confirmed quote. Each change is a new version; an issued
  version cannot be edited, only replaced by a newer one. The client prints, signs and the
  signed scan goes into their documents. Shared by admin.js, journey.js and quote.html.
*/
const CQ = (() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));
  const money = (n) => (n == null ? 'To be confirmed' : 'S$' + Math.round(Number(n)).toLocaleString('en-SG'));
  const day = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

  const ref = (q) => `${q.source_ref || 'FS'}-C${q.version}`;
  const subtotal = (lines) => (lines || []).reduce((a, l) => a + (num(l.amount) || 0), 0);
  const total = (q) => Math.max(0, subtotal(q.lines) - (num(q.discount) || 0));
  const unpriced = (lines) => (lines || []).filter((l) => num(l.amount) == null).length;

  // Lines grouped by area, in the order each area first appears.
  function areas(lines) {
    const out = [];
    (lines || []).forEach((l) => {
      const name = (l.area || '').trim() || 'General';
      let g = out.find((x) => x.name === name);
      if (!g) { g = { name, lines: [] }; out.push(g); }
      g.lines.push(l);
    });
    return out;
  }

  const standardNotes = () => [
    'Payment terms: as set out in the contract.',
    'Any change to the works or prices after signing is agreed in writing before it is carried out.',
  ].join('\n');

  // What the quotation does not cover, one point per line. The planner's own list already
  // names permit charges; older quotes only had that line.
  const standardExcluded = (excluded = [], authority = 'HDB or your condo management (MCST)') => {
    const list = [...excluded];
    if (!list.some((x) => /permit/i.test(x))) list.push(`Permit and approval charges (${authority} or other authorities)`);
    return list.join('\n');
  };

  const bullets = (text) => String(text || '').split('\n').map((s) => s.replace(/^\s*[-•]\s*/, '').trim()).filter(Boolean);

  // Drafts made before "Not included" had its own box kept it at the top of the notes.
  function splitNotes(q) {
    if (q.excluded != null || !/^Not included:/.test(String(q.notes || ''))) return q;
    const [head, ...rest] = String(q.notes).split(/\n\s*\n/);
    return { ...q, excluded: bullets(head.replace(/^Not included:/, '')).join('\n'), notes: rest.join('\n\n') };
  }

  // Same item in the planner quote: by area and wording, ignoring punctuation.
  const key = (area, item) => `${area}|${item}`.toLowerCase().replace(/[^a-z0-9|.]+/g, '');

  // Fill in empty "what is included" boxes from the planner quote's job scope.
  function fillScope(lines, data) {
    const pool = ((data && data.lines) || []).map((l) => ({ k: key(l.area, l.item), scope: (l.scope || []).join('\n'), used: false }));
    let filled = 0;
    const out = lines.map((l) => {
      if (String(l.scope || '').trim()) return l;
      const hit = pool.find((p) => !p.used && p.k === key(l.area, l.item));
      if (!hit || !hit.scope) return l;
      hit.used = true; filled += 1;
      return { ...l, scope: hit.scope };
    });
    return { lines: out, filled };
  }

  // Design theme per area from the planner quote. Newer quotes carry it in quote_data; older ones
  // only in the quote text, as "Kitchen (Modern): S$...".
  function themesFrom(row) {
    const d = row && row.quote_data;
    if (d && d.themes && typeof d.themes === 'object') return { ...d.themes };
    const out = {};
    String((row && row.quote_text) || '').split('\n').forEach((t) => {
      const m = t.match(/^([^-].*?) \(([^)]+)\): (S\$[\d,]+|At site visit|S\$\.\.\.)$/);
      if (!m || /^(Frank Space|Home|Unit size|My budget|Total estimate)/.test(t)) return;
      out[m[1]] = out[m[1]] && out[m[1]] !== m[2] && !out[m[1]].split(' / ').includes(m[2]) ? `${out[m[1]]} / ${m[2]}` : m[2];
    });
    return out;
  }
  // Areas that can carry a theme: every named area except the whole-home line.
  const themeAreas = (lines) => areas(lines).map((g) => g.name).filter((n) => !/^(General|Whole home)$/i.test(n));

  // Start a confirmed quote from what the client submitted in the planner.
  // Newer quotes carry structured lines (quote_data); older ones only have the quote text.
  function fromPlanner(row) {
    const d = row && row.quote_data;
    if (d && Array.isArray(d.lines)) {
      return {
        home: d.home || row.property || '',
        lines: d.lines.map((l) => ({ area: l.area, item: l.item, scope: (l.scope || []).join('\n'), amount: l.amount == null ? '' : l.amount })),
        excluded: standardExcluded(d.excluded || [], d.authority),
        notes: standardNotes(),
        themes: themesFrom(row),
      };
    }
    const lines = [];
    let area = 'General';
    String((row && row.quote_text) || '').split('\n').forEach((t) => {
      const head = t.match(/^([^-].*?)(?: \([^)]*\))?: (S\$[\d,]+|At site visit|S\$\.\.\.)$/);
      if (head && !/^(Frank Space|Home|Unit size|My budget|Total estimate)/.test(t)) { area = head[1]; return; }
      const item = t.match(/^- (.+): (S\$[\d,]+|At site visit|S\$\.\.\.)$/);
      if (item) lines.push({ area, item: item[1], scope: '', amount: /^S\$[\d,]+$/.test(item[2]) ? Number(item[2].replace(/[^\d]/g, '')) : '' });
    });
    return { home: (row && row.property) || '', lines, excluded: standardExcluded(), notes: standardNotes(), themes: themesFrom(row) };
  }

  // The printable quotation, used by quote.html and the editor preview.
  function documentHtml(q, client = {}) {
    q = splitNotes(q);
    const excl = bullets(q.excluded);
    const groups = areas(q.lines);
    const disc = num(q.discount) || 0;
    const left = unpriced(q.lines);
    return `
    <article class="quote cq-doc ${q.status === 'draft' ? 'is-draft' : ''}">
      <header class="quote-head">
        <div><span class="logo">Frank<span>Space</span></span><p class="quote-tag">Just being Frank, from start to finish.</p></div>
        <div class="quote-meta"><strong>${q.status === 'draft' ? 'Draft quotation' : 'Confirmed quotation'}</strong><span>Ref ${esc(ref(q))}</span><span>${day(q.issued_at || q.updated_at || Date.now())}</span></div>
      </header>
      <dl class="quote-facts">
        <div><dt>Prepared for</dt><dd>${esc(client.full_name || '')}${client.phone ? `<br><span class="muted">${esc(client.phone)}</span>` : ''}${client.email ? `<br><span class="muted">${esc(client.email)}</span>` : ''}</dd></div>
        ${q.home || q.address ? `<div><dt>Home</dt><dd>${esc(q.home || '')}${q.address ? `<br><span class="muted">${esc(q.address).replace(/\n/g, '<br>')}</span>` : ''}</dd></div>` : ''}
        ${q.source_ref ? `<div><dt>Based on planner estimate</dt><dd>${esc(q.source_ref)}</dd></div>` : ''}
      </dl>
      ${groups.map((g) => `
        <section class="quote-room">
          <div class="quote-room-head"><h3>${esc(g.name)}</h3><strong>${money(g.lines.reduce((a, l) => a + (num(l.amount) || 0), 0))}</strong></div>
          ${q.themes && String(q.themes[g.name] || '').trim() ? `<p class="muted cq-theme">Theme: ${esc(q.themes[g.name])}</p>` : ''}
          ${g.lines.map((l) => `
            <div class="quote-item">
              <div class="quote-line"><span>${esc(l.item || '')}</span><span>${money(num(l.amount))}</span></div>
              ${String(l.scope || '').trim() ? `<ul class="subscopes">${bullets(l.scope).map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
            </div>`).join('')}
        </section>`).join('')}
      <div class="cq-sums">
        ${disc ? `<div><span>Subtotal</span><span>${money(subtotal(q.lines))}</span></div><div class="cq-discount"><span>${esc(q.discount_label || 'Discount')}</span><span>- ${money(disc)}</span></div>` : ''}
      </div>
      <div class="quote-total"><span>Total</span><strong>${money(total(q))}</strong></div>
      ${left ? `<p class="quote-excl">${left} ${left === 1 ? 'item is' : 'items are'} marked "To be confirmed" and not in this total.</p>` : ''}
      ${excl.length ? `<section class="cq-excl"><h3>Not included in this quotation</h3><ul class="subscopes">${excl.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>` : ''}
      ${String(q.notes || '').trim() ? `<div class="cq-notes">${esc(q.notes).replace(/\n/g, '<br>')}</div>` : ''}
      <div class="cq-sign">
        <div><p class="cq-sign-line"></p><p>Accepted by the client: signature, name and date</p></div>
        <div><p class="cq-sign-line"></p><p>For Frank Space: signature, name and date</p></div>
      </div>
      <p class="quote-small">This confirmed quotation replaces the planner estimate${q.source_ref ? ` ${esc(q.source_ref)}` : ''} and any earlier version of this quotation.</p>
    </article>`;
  }

  return { esc, num, money, day, ref, subtotal, total, unpriced, areas, themesFrom, themeAreas, fromPlanner, standardNotes, standardExcluded, splitNotes, fillScope, documentHtml };
})();

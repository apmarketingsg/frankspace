/*
  Confirmed quote editor on the admin page. The admin starts a draft from the client's
  planner quote (or blank, or from the last issued version), changes items and prices with
  the client, saves, prints, and issues it. Issued versions are locked by the database.
*/
const AdminQuote = (() => {
  const { esc, money, num } = CQ;
  const day = (d) => (d ? CQ.day(d) : '-');
  const dlg = document.getElementById('cq-editor');
  const body = document.getElementById('cq-editor-body');
  let ed = null; // { c, q, dirty }

  /* ---------- Section on the client card ---------- */
  function block(c) {
    const draft = c.cqs.find((q) => q.status === 'draft');
    const issued = c.cqs.filter((q) => q.status === 'issued');
    const latest = issued[0];
    const signed = latest && c.docs.some((d) => d.category === 'signed_quote' && new Date(d.created_at) > new Date(latest.issued_at));
    const row = (q) => `
      <li class="cq-row">
        <span class="cq-row-main"><strong>${esc(CQ.ref(q))}</strong>
          <small>${q.status === 'draft' ? `Draft, last saved ${day(q.updated_at)}` : `Issued ${day(q.issued_at)}${q === latest ? (signed ? ' · signed copy uploaded' : ' · awaiting signed copy') : ' · replaced by a newer version'}`}</small></span>
        <span class="cq-row-total">${money(CQ.total(q))}</span>
        <span class="cq-row-actions">
          ${q.status === 'draft'
            ? `<button type="button" class="btn btn-small" data-do="cq-edit" data-cq="${q.id}">Edit</button><button type="button" class="link-btn" data-do="cq-del" data-cq="${q.id}">Delete draft</button>`
            : `<a class="link-btn" href="quote.html?id=${q.id}" target="_blank" rel="noopener">View and print</a>${q === latest && !draft ? `<button type="button" class="link-btn" data-do="cq-revise" data-cq="${q.id}">New version from this</button>` : ''}`}
        </span>
      </li>`;
    const current = c.cqs.filter((q) => q === draft || q === latest);
    const older = c.cqs.filter((q) => !current.includes(q));
    const summary = draft ? `${CQ.ref(draft)} draft` : latest ? `${CQ.ref(latest)} · ${signed ? 'signed copy uploaded' : 'awaiting signed copy'}` : 'None yet';
    return `
      <details class="admin-cq admin-fold" data-fold="cq-${c.id}" ${AdminApp.isOpen(`cq-${c.id}`, true) ? 'open' : ''}>
        <summary><h3>Confirmed quote</h3><span class="muted">${esc(summary)}</span></summary>
        ${current.length ? `<ul class="cq-list">${current.map(row).join('')}</ul>` : '<p class="panel-hint">None yet. Start one when you go through the planner estimate with the client.</p>'}
        ${older.length ? `<details class="cq-older-list admin-fold" data-fold="cqold-${c.id}" ${AdminApp.isOpen(`cqold-${c.id}`, false) ? 'open' : ''}><summary>Earlier versions (${older.length})</summary><ul class="cq-list">${older.map(row).join('')}</ul></details>` : ''}
        ${draft || latest ? '' : `<div class="cq-start">
          ${c.quote ? '<button type="button" class="btn btn-small" data-do="cq-new-planner">Start from planner quote</button>' : ''}
          <button type="button" class="${c.quote ? 'link-btn' : 'btn btn-small btn-ghost'}" data-do="cq-new-blank">Start a blank quote</button>
        </div>`}
        ${latest && !signed ? '<p class="muted doc-hint">Print the issued version for the client to sign, then upload the scan below as a Signed quote.</p>' : ''}
      </details>`;
  }

  /* ---------- Creating versions ---------- */
  async function create(c, el, from) {
    const version = Math.max(0, ...c.cqs.map((q) => q.version)) + 1;
    let seed;
    if (from === 'planner') {
      const ref = c.submission?.ref || c.quote?.ref;
      const { data, error } = await Auth.db.from('quotes').select('ref, property, quote_data, quote_text').eq('user_id', c.id).eq('ref', ref).maybeSingle();
      if (error || !data) return AdminApp.rowStatus(el, `Could not load the planner quote${error ? ` (${error.message})` : ''}.`, 'warn');
      seed = { ...CQ.fromPlanner(data), source_ref: data.ref, discount: 0, discount_label: 'Discount' };
    } else if (from && from.id) {
      const f = CQ.splitNotes(from);
      seed = { home: f.home, address: f.address, themes: f.themes || {}, lines: f.lines, excluded: f.excluded, notes: f.notes, source_ref: f.source_ref, discount: f.discount, discount_label: f.discount_label };
    } else {
      seed = { home: c.quote?.property || '', lines: [{ area: '', item: '', scope: '', amount: '' }], excluded: CQ.standardExcluded(), notes: CQ.standardNotes(), source_ref: c.submission?.ref || c.quote?.ref || null, discount: 0, discount_label: 'Discount' };
    }
    const row = { user_id: c.id, version, status: 'draft', ...seed, total: null, created_by: Auth.user.id, updated_by: Auth.user.id };
    row.total = CQ.total(row);
    const { data, error } = await Auth.db.from('confirmed_quotes').insert(row).select().single();
    if (error) return AdminApp.rowStatus(el, `Could not start the quote (${error.message}).`, 'warn');
    c.cqs.unshift(data);
    AdminApp.render();
    open(c, data);
  }

  async function action(c, el, b) {
    const q = c.cqs.find((x) => x.id === b.dataset.cq);
    if (b.dataset.do === 'cq-new-planner') return create(c, el, 'planner');
    if (b.dataset.do === 'cq-new-blank') return create(c, el, null);
    if (b.dataset.do === 'cq-revise') return create(c, el, q);
    if (b.dataset.do === 'cq-edit') return open(c, q);
    if (b.dataset.do === 'cq-del') {
      if (!confirm(`Delete draft ${CQ.ref(q)}? This cannot be undone.`)) return;
      const { error } = await Auth.db.from('confirmed_quotes').delete().eq('id', q.id);
      if (error) return AdminApp.rowStatus(el, `Could not delete it (${error.message}).`, 'warn');
      c.cqs = c.cqs.filter((x) => x.id !== q.id);
      AdminApp.render();
    }
  }

  /* ---------- Editor ---------- */
  function open(c, q) {
    ed = { c, q: CQ.splitNotes(JSON.parse(JSON.stringify(q))), dirty: false };
    if (!Array.isArray(ed.q.lines)) ed.q.lines = [];
    if (!ed.q.themes || typeof ed.q.themes !== 'object') ed.q.themes = {};
    draw();
    if (!dlg.open) dlg.showModal();
    if (!Object.keys(ed.q.themes).length && ed.q.source_ref) loadThemes(ed);
  }

  // Drafts started before themes were kept: take them from the planner quote.
  async function loadThemes(cur) {
    const { data } = await Auth.db.from('quotes').select('quote_data, quote_text').eq('user_id', cur.c.id).eq('ref', cur.q.source_ref).maybeSingle();
    if (ed !== cur || !data) return;
    const t = CQ.themesFrom(data);
    const found = CQ.themeAreas(cur.q.lines).filter((a) => t[a]);
    if (!found.length) return;
    found.forEach((a) => { if (!String(cur.q.themes[a] || '').trim()) cur.q.themes[a] = t[a]; });
    cur.dirty = true;
    drawThemes();
    say('Themes filled in from the planner quote. Save to keep them.', 'ok');
  }

  function themesHtml() {
    const list = CQ.themeAreas(ed.q.lines);
    if (!list.length) return '';
    return `<h3>Design theme for each area</h3>
      <p class="muted">Shown under each area on the quotation. Pick from the list or type your own; leave a box empty to leave it out.</p>
      <div class="cq-theme-grid">${list.map((a) => `<label>${esc(a)}<input class="input" list="cq-theme-list" data-theme-area="${esc(a)}" value="${esc(ed.q.themes[a] || '')}" placeholder="e.g. Modern" maxlength="80"></label>`).join('')}</div>`;
  }
  function drawThemes() {
    const box = document.getElementById('cq-themes-box');
    if (box) box.innerHTML = themesHtml();
  }

  function lineHtml(l, i) {
    return `
      <div class="cq-line" data-i="${i}">
        <label>Area<input class="input" list="cq-areas" data-f="area" value="${esc(l.area)}" placeholder="e.g. Kitchen"></label>
        <label class="cq-item">Item<input class="input" data-f="item" value="${esc(l.item)}" placeholder="e.g. Kitchen cabinets, top and bottom"></label>
        <label>Amount (S$)<input class="input" type="number" inputmode="decimal" min="0" step="1" data-f="amount" value="${esc(l.amount ?? '')}" placeholder="To be confirmed"></label>
        <span class="cq-line-tools">
          <button type="button" class="icon-btn" data-ed="up" title="Move up" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>&uarr;</button>
          <button type="button" class="icon-btn" data-ed="down" title="Move down" aria-label="Move down" ${i === ed.q.lines.length - 1 ? 'disabled' : ''}>&darr;</button>
          <button type="button" class="icon-btn danger" data-ed="remove" title="Remove line" aria-label="Remove line">&times;</button>
        </span>
        <label class="cq-scope">What is included (one point per line)<textarea class="input" rows="2" data-f="scope">${esc(l.scope || '')}</textarea></label>
      </div>`;
  }

  function totalsHtml() {
    const q = ed.q;
    const left = CQ.unpriced(q.lines);
    return `<div><span>Subtotal</span><strong>${money(CQ.subtotal(q.lines))}</strong></div>
      <div><span>${esc(q.discount_label || 'Discount')}</span><strong>- ${money(num(q.discount) || 0)}</strong></div>
      <div class="cq-ed-total"><span>Total</span><strong>${money(CQ.total(q))}</strong></div>
      ${left ? `<p class="muted">${left} ${left === 1 ? 'line has' : 'lines have'} no amount and ${left === 1 ? 'shows' : 'show'} as "To be confirmed".</p>` : ''}`;
  }

  function draw() {
    const { c, q } = ed;
    document.getElementById('cq-areas').innerHTML = [...new Set(q.lines.map((l) => l.area).filter(Boolean))].map((a) => `<option value="${esc(a)}">`).join('');
    body.innerHTML = `
      <div class="cq-ed-head">
        <div><p class="eyebrow">Confirmed quote · draft</p><h2 id="cq-title">${esc(CQ.ref(q))} for ${esc(c.full_name || c.email)}</h2>
          <p class="muted">${q.source_ref ? `Started from planner estimate ${esc(q.source_ref)}. ` : ''}Change items and prices with the client, then save. The client only sees it once you issue it.</p></div>
        <button type="button" class="icon-btn" data-ed="close" aria-label="Close">&times;</button>
      </div>
      <div class="cq-home-row">
        <label>Home<input class="input" data-q="home" value="${esc(q.home || '')}"></label>
        <label>Address<textarea class="input" rows="2" data-q="address" maxlength="300" placeholder="e.g. Blk 123 Tampines Street 45, #08-123, Singapore 520123">${esc(q.address || '')}</textarea></label>
      </div>
      <section class="cq-themes" id="cq-themes-box">${themesHtml()}</section>
      ${q.source_ref && q.lines.some((l) => !String(l.scope || '').trim()) ? '<p class="cq-fill"><button type="button" class="link-btn" data-ed="fill">Fill in empty "what is included" boxes from the planner quote</button></p>' : ''}
      <div class="cq-lines">${q.lines.map(lineHtml).join('')}</div>
      <button type="button" class="btn btn-small btn-ghost" data-ed="add">+ Add line</button>
      <div class="cq-ed-bottom">
        <div class="cq-ed-left">
          <div class="cq-discount-row">
            <label>Discount label<input class="input" data-q="discount_label" value="${esc(q.discount_label || 'Discount')}" maxlength="80"></label>
            <label>Discount (S$)<input class="input" type="number" min="0" step="1" data-q="discount" value="${esc(q.discount || '')}" placeholder="0"></label>
          </div>
          <label>Not included (one point per line)<textarea class="input" rows="7" data-q="excluded">${esc(q.excluded || '')}</textarea></label>
          <label>Notes and terms (shown on the quotation)<textarea class="input" rows="3" data-q="notes">${esc(q.notes || '')}</textarea></label>
        </div>
        <div class="cq-ed-totals" id="cq-totals">${totalsHtml()}</div>
      </div>
      <div class="cq-ed-actions">
        <button type="button" class="btn" data-ed="save">Save draft</button>
        <button type="button" class="btn btn-ghost" data-ed="print">Save and print preview</button>
        <button type="button" class="btn btn-issue" data-ed="issue">Issue to client</button>
        <span class="status" id="cq-ed-status" role="status" hidden></span>
      </div>`;
  }

  const say = (msg, kind = 'info') => { const s = document.getElementById('cq-ed-status'); if (!s) return; s.textContent = msg; s.className = `status ${kind}`; s.hidden = !msg; };

  function clean(lines) {
    return lines
      .map((l) => ({ area: String(l.area || '').trim(), item: String(l.item || '').trim(), scope: String(l.scope || '').trim(), amount: num(l.amount) }))
      .filter((l) => l.item || l.scope || l.amount != null);
  }

  async function save(extra = {}) {
    const q = ed.q;
    const lines = clean(q.lines);
    if (!lines.length) { say('Add at least one line before saving.', 'warn'); return null; }
    if (lines.some((l) => !l.item)) { say('Every line needs an item name.', 'warn'); return null; }
    const areasNow = CQ.themeAreas(lines);
    const themes = {};
    areasNow.forEach((a) => { const t = String((q.themes || {})[a] || '').trim(); if (t) themes[a] = t; });
    const patch = {
      home: String(q.home || '').trim() || null, address: String(q.address || '').trim() || null, themes,
      excluded: String(q.excluded || '').trim(), lines, discount: num(q.discount) || 0,
      discount_label: String(q.discount_label || '').trim() || 'Discount', notes: q.notes || null,
      updated_at: new Date().toISOString(), updated_by: Auth.user.id, ...extra,
    };
    patch.total = CQ.total({ ...q, ...patch });
    if (patch.discount > CQ.subtotal(lines)) { say('The discount is larger than the subtotal.', 'warn'); return null; }
    say('Saving...');
    const { data, error } = await Auth.db.from('confirmed_quotes').update(patch).eq('id', q.id).eq('status', 'draft').select().single();
    if (error || !data) { say(`Could not save${error ? ` (${error.message})` : '. It may already have been issued'}.`, 'warn'); return null; }
    const i = ed.c.cqs.findIndex((x) => x.id === data.id);
    ed.c.cqs[i] = data;
    ed.q = JSON.parse(JSON.stringify(data));
    ed.dirty = false;
    AdminApp.render();
    return data;
  }

  dlg.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.themeArea) { ed.q.themes[t.dataset.themeArea] = t.value; ed.dirty = true; return; }
    if (t.dataset.f) {
      const i = Number(t.closest('[data-i]').dataset.i);
      ed.q.lines[i][t.dataset.f] = t.value;
    } else if (t.dataset.q) ed.q[t.dataset.q] = t.value;
    else return;
    ed.dirty = true;
    document.getElementById('cq-totals').innerHTML = totalsHtml();
    if (t.dataset.f === 'area') document.getElementById('cq-areas').innerHTML = [...new Set(ed.q.lines.map((l) => l.area).filter(Boolean))].map((a) => `<option value="${esc(a)}">`).join('');
  });

  // A renamed or new area gets its theme box once the admin leaves the area box.
  dlg.addEventListener('change', (e) => { if (ed && e.target.dataset.f === 'area') drawThemes(); });

  // Theme names from the planner's list (rates.js), for the theme boxes.
  const themeList = document.getElementById('cq-theme-list');
  if (themeList && typeof THEMES !== 'undefined') themeList.innerHTML = THEMES.filter((t) => t.id !== 'unsure').map((t) => `<option value="${esc(t.name)}">`).join('');

  function close() {
    if (ed && ed.dirty && !confirm('Close without saving your changes?')) return;
    ed = null;
    dlg.close();
  }

  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dlg.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ed]');
    if (!b || !ed) return;
    const L = ed.q.lines;
    const i = b.closest('[data-i]') ? Number(b.closest('[data-i]').dataset.i) : -1;
    switch (b.dataset.ed) {
      case 'close': return close();
      case 'fill': {
        say('Loading the planner quote...');
        const { data, error } = await Auth.db.from('quotes').select('quote_data').eq('user_id', ed.c.id).eq('ref', ed.q.source_ref).maybeSingle();
        if (error || !data || !data.quote_data) return say('The planner quote has no job scope saved, so these boxes need filling in by hand.', 'warn');
        const res = CQ.fillScope(ed.q.lines, data.quote_data);
        ed.q.lines = res.lines;
        if (!String(ed.q.excluded || '').trim()) ed.q.excluded = CQ.standardExcluded(data.quote_data.excluded || [], data.quote_data.authority);
        if (res.filled) ed.dirty = true;
        draw();
        const left = ed.q.lines.filter((l) => !String(l.scope || '').trim()).length;
        return say(res.filled ? `Filled ${res.filled} ${res.filled === 1 ? 'line' : 'lines'} from the planner.${left ? ` ${left} did not match a planner item; fill ${left === 1 ? 'it' : 'them'} in by hand.` : ''} Save to keep them.` : 'No lines matched the planner items. Fill them in by hand.', res.filled ? 'ok' : 'warn');
      }
      case 'add': {
        const last = L[L.length - 1];
        L.push({ area: last ? last.area : '', item: '', scope: '', amount: '' });
        ed.dirty = true; draw();
        const inputs = body.querySelectorAll('[data-f="item"]');
        inputs[inputs.length - 1].focus();
        return;
      }
      case 'remove':
        if ((L[i].item || L[i].amount) && !confirm(`Remove "${L[i].item || 'this line'}"?`)) return;
        L.splice(i, 1); ed.dirty = true; return draw();
      case 'up': if (i > 0) { [L[i - 1], L[i]] = [L[i], L[i - 1]]; ed.dirty = true; draw(); } return;
      case 'down': if (i < L.length - 1) { [L[i + 1], L[i]] = [L[i], L[i + 1]]; ed.dirty = true; draw(); } return;
      case 'save': if (await save()) { draw(); say('Draft saved. The client cannot see it yet.', 'ok'); } return;
      case 'print': {
        const win = window.open('', '_blank'); // open first so the browser does not block it
        const data = await save();
        if (!data) { if (win) win.close(); return; }
        draw(); say('Draft saved.', 'ok');
        if (win) win.location = `quote.html?id=${data.id}`;
        return;
      }
      case 'issue': {
        if (CQ.unpriced(clean(L)).length && !confirm('Some lines have no amount and will show as "To be confirmed". Issue anyway?')) return;
        if (!confirm(`Issue ${CQ.ref(ed.q)} to ${ed.c.full_name || ed.c.email}? They will see it in their Documents tab. You cannot edit it after this; any change needs a new version.`)) return;
        const data = await save({ status: 'issued', issued_at: new Date().toISOString() });
        if (!data) return;
        const c = ed.c;
        ed = null; dlg.close();
        const el = document.querySelector(`[data-client="${c.id}"]`);
        if (el) AdminApp.rowStatus(el, `${CQ.ref(data)} issued. The client can see it now. Print it for signing from "View and print".`, 'ok');
        return;
      }
      default:
    }
  });

  return { block, action };
})();

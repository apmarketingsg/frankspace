/*
  Frank Space admin dashboard. Admins are listed in public.admins (Supabase); the
  database's row level security is what lets an admin read every client and change
  their stage. This page only shows what the database allows, so a client who opens
  it sees nothing.
*/
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => (n == null ? '-' : 'S$' + Math.round(Number(n)).toLocaleString('en-SG'));
  const date = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '-');
  const stageOf = (n) => JOURNEY[n - 1];

  let clients = [];

  function show(which) {
    $('admin-signin').hidden = which !== 'signin';
    $('not-admin').hidden = which !== 'not-admin';
    $('dashboard').hidden = which !== 'dashboard' || view !== 'dashboard';
    $('accounts').hidden = which !== 'dashboard' || view !== 'accounts';
    $('admin-views').hidden = which !== 'dashboard';
  }

  // Two views for admins: clients and stages, and accounts (admin-accounts.js).
  let view = 'dashboard';
  $('admin-views').addEventListener('click', (e) => {
    const b = e.target.closest('[data-view]');
    if (!b) return;
    view = b.dataset.view;
    document.querySelectorAll('#admin-views [data-view]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    show('dashboard');
    if (view === 'accounts' && typeof AdminAccounts !== 'undefined') AdminAccounts.load();
    else loadClients();
  });

  function renderUser() {
    const u = Auth.user;
    $('admin-user').innerHTML = u ? `<span class="auth-email">${esc(u.email)}</span><button type="button" class="link-btn" id="admin-out">Sign out</button>` : '';
  }

  async function start() {
    renderUser();
    if (!Auth.user) return show('signin');
    const { data: isAdmin } = await Auth.db.rpc('is_admin');
    if (!isAdmin) return show('not-admin');
    show('dashboard');
    await loadClients();
  }

  function warn(msg) { $('dash-status').textContent = msg; $('dash-status').hidden = !msg; }

  async function loadClients() {
    warn('');
    const [p, j, q, s, d, m, cq] = await Promise.all([
      Auth.db.from('profiles').select('id, full_name, phone, email, created_at'),
      Auth.db.from('journeys').select('*'),
      Auth.db.from('quotes').select('user_id, ref, property, total, updated_at').order('updated_at', { ascending: false }),
      Auth.db.from('quote_submissions').select('user_id, ref, property, client_total, rate_card_total, created_at').order('created_at', { ascending: false }),
      Auth.db.from('client_documents').select('*').order('created_at', { ascending: false }),
      Auth.db.from('milestones').select('*'),
      Auth.db.from('confirmed_quotes').select('*').order('version', { ascending: false }),
    ]);
    const err = [p, j, q, s, d, m, cq].find((r) => r.error);
    if (err) return warn(`Could not load clients (${err.error.message}).`);
    const first = (rows, id) => rows.find((r) => r.user_id === id) || null;
    clients = p.data.filter((c) => c.id !== Auth.user.id).map((c) => {
      const journey = j.data.find((r) => r.user_id === c.id) || { stage: 1, notes: {} };
      return { ...c, journey: { ...journey, notes: journey.notes || {} }, quote: first(q.data, c.id), submission: first(s.data, c.id), submissions: s.data.filter((r) => r.user_id === c.id).length, docs: d.data.filter((r) => r.user_id === c.id), milestones: m.data.filter((r) => r.user_id === c.id), cqs: cq.data.filter((r) => r.user_id === c.id) };
    }).sort((a, b) => new Date(b.submission?.created_at || b.quote?.updated_at || b.created_at) - new Date(a.submission?.created_at || a.quote?.updated_at || a.created_at));
    render();
  }

  function render() {
    $('counts').innerHTML = JOURNEY.map((s) => `<div><strong>${clients.filter((c) => c.journey.stage === s.n).length}</strong><span>${esc(s.name)}</span></div>`).join('');
    const term = $('search').value.trim().toLowerCase();
    const list = clients.filter((c) => (!$('only-submitted').checked || c.submission)
      && (!term || [c.full_name, c.phone, c.email, c.quote?.ref, c.submission?.ref].some((v) => String(v || '').toLowerCase().includes(term))));
    $('clients').innerHTML = list.length ? list.map(card).join('') : '<p class="panel-hint">No clients match.</p>';
  }

  function card(c) {
    const st = c.journey.stage;
    const next = stageOf(st + 1);
    const cur = stageOf(st);
    const ref = c.submission?.ref || c.quote?.ref;
    const total = c.submission ? c.submission.client_total : c.quote?.total;
    const noteKey = cur.id;
    const signed = c.docs.find((x) => x.category === 'signed_quote');
    return `
    <article class="panel admin-client" data-client="${c.id}">
     <details class="admin-client-fold" data-fold="card-${c.id}" ${isOpen(`card-${c.id}`, false) ? 'open' : ''}>
      <summary class="admin-client-head">
        <div>
          <h2>${esc(c.full_name || 'No name')}</h2>
          <p class="admin-contact">${c.phone ? `<a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : 'No phone'} · <a href="mailto:${esc(c.email)}">${esc(c.email)}</a></p>
          <p class="admin-glance muted">${esc([ref, c.submission ? `submitted ${date(c.submission.created_at)}` : 'not submitted', c.cqs.find((q) => q.status === 'issued') ? `confirmed quote ${CQ.ref(c.cqs.find((q) => q.status === 'issued'))}` : ''].filter(Boolean).join(' · '))}</p>
        </div>
        <span class="admin-stage stage-${st}">Stage ${st}: ${esc(cur.name)}</span>
        <span class="admin-chevron" aria-hidden="true"></span>
      </summary>
      <dl class="admin-facts">
        <div><dt>Quote</dt><dd>${ref ? esc(ref) : 'None yet'}</dd></div>
        <div><dt>Home</dt><dd>${esc(c.submission?.property || c.quote?.property || '-')}</dd></div>
        <div><dt>Planner estimate</dt><dd>${money(total)}</dd></div>
        <div><dt>Signed quote</dt><dd>${signed ? `Uploaded ${date(signed.created_at)}` : 'Not uploaded'}</dd></div>
        <div><dt>Submitted</dt><dd>${c.submission ? `${date(c.submission.created_at)}${c.submissions > 1 ? ` (${c.submissions} times)` : ''}` : 'Not yet'}</dd></div>
      </dl>
      ${c.submission && c.submission.rate_card_total != null && Math.round(c.submission.rate_card_total) !== Math.round(c.submission.client_total) ? `<p class="status warn">Client total ${money(c.submission.client_total)} does not match the rate card total ${money(c.submission.rate_card_total)}. Check before signing.</p>` : ''}
      <div class="admin-actions">
        ${next ? `<button type="button" class="btn btn-small" data-do="advance">Approve and unlock ${esc(next.name)}</button>` : '<span class="muted">All stages unlocked.</span>'}
        ${st > 1 ? `<button type="button" class="link-btn" data-do="back">Lock ${esc(cur.name)} again</button>` : ''}
        ${plannerLock(c)}
      </div>
      ${st > 1 ? `
      <div class="admin-note">
        <label for="note-${c.id}">Note to client on ${esc(cur.name)}</label>
        <textarea id="note-${c.id}" class="input" rows="3" maxlength="2000" placeholder="For example: Your HDB permit was approved on 5 Jan 2027. Works start on 12 Jan.">${esc(c.journey.notes[noteKey] || '')}</textarea>
        <button type="button" class="btn btn-small btn-ghost" data-do="note" data-key="${noteKey}">Save note</button>
      </div>` : ''}
      ${typeof AdminQuote !== 'undefined' ? AdminQuote.block(c) : ''}
      ${timelineBlock(c)}
      ${docsBlock(c)}
     </details>
      <p class="status" data-row-status hidden></p>
    </article>`;
  }

  // A client's planner is locked from their latest submission until an admin reopens it.
  const reopenedAfterSubmit = (c) => Boolean(c.journey.planner_reopened_at && c.submission && new Date(c.journey.planner_reopened_at) > new Date(c.submission.created_at));
  function plannerLock(c) {
    if (!c.submission) return '';
    if (reopenedAfterSubmit(c)) return `<span class="muted admin-lock">Planner reopened ${date(c.journey.planner_reopened_at)}. It locks again when they resubmit.</span>`;
    return `<span class="muted admin-lock">Planner locked since ${date(c.submission.created_at)}</span><button type="button" class="link-btn" data-do="reopen">Reopen planner for changes</button>`;
  }

  const openTimelines = new Set(); // client cards with the timeline expanded
  // Folded sections (client card, confirmed quote, documents) keep their state across re-renders.
  const folds = new Map();
  const isOpen = (key, byDefault) => (folds.has(key) ? folds.get(key) : byDefault);

  function timelineBlock(c) {
    const st = c.journey.stage;
    const late = c.milestones.filter((x) => milestoneStatus(x).kind === 'late').length;
    const stages = JOURNEY.filter((s) => s.n <= st + 1);
    const row = (x) => `
      <li class="ms-row ms-${milestoneStatus(x).kind}" data-ms="${x.id}">
        <label class="ms-desc">Description<input type="text" class="input" data-ms-field="title" maxlength="300" value="${esc(x.title)}"></label>
        <label>Start date<input type="date" class="input" data-ms-field="start_on" value="${esc(x.start_on || '')}"></label>
        <label>End date<input type="date" class="input" data-ms-field="end_on" value="${esc(x.end_on || '')}"></label>
        <span class="ms-buttons">
          ${x.done_on ? `<span class="ms-done-text">Done ${fmtDay(x.done_on)}</span><button type="button" class="link-btn" data-do="ms-undo">Undo</button>` : '<button type="button" class="link-btn" data-do="ms-done">Done today</button>'}
          <button type="button" class="btn btn-small btn-ghost" data-do="ms-save">Save</button>
          <button type="button" class="link-btn" data-do="ms-del">Remove</button>
        </span>
      </li>`;
    const blank = (s) => `
      <li class="ms-row ms-new" data-ms-new-row="${s.id}">
        <label class="ms-desc">New milestone<input type="text" class="input" data-ms-new="title" maxlength="300" placeholder="Describe the milestone"></label>
        <label>Start date<input type="date" class="input" data-ms-new="start_on"></label>
        <label>End date<input type="date" class="input" data-ms-new="end_on"></label>
        <span class="ms-buttons"><button type="button" class="btn btn-small" data-do="ms-add">+ Add</button></span>
      </li>`;
    return `
      <details class="admin-timeline" data-timeline ${openTimelines.has(c.id) ? 'open' : ''}>
        <summary><h3>Timeline</h3>${late ? `<span class="muted"><strong class="ms-late-text">${late} behind plan</strong></span>` : ''}</summary>
        ${stages.map((s) => {
          const list = sortMilestones(c.milestones.filter((x) => x.stage === s.id));
          return `<div class="ms-stage"><h4>${esc(s.name)}</h4><ul class="ms-list">${list.map(row).join('')}${blank(s)}</ul></div>`;
        }).join('')}
        <p class="muted doc-hint">Clients see these on each stage page once that stage is open. Fill in the blank row and press Add; a new blank row appears for the next one.</p>
      </details>`;
  }

  async function msWrite(c, el, op, okMsg) {
    const { data, error } = await op;
    if (error) return rowStatus(el, /dates_check/.test(error.message) ? 'The end date cannot be before the start date.' : `Could not save (${error.message}).`, 'warn');
    openTimelines.add(c.id);
    (Array.isArray(data) ? data : []).forEach((r) => {
      const i = c.milestones.findIndex((x) => x.id === r.id);
      if (i >= 0) c.milestones[i] = r; else c.milestones.push(r);
    });
    render();
    const again = document.querySelector(`[data-client="${c.id}"]`);
    if (again) rowStatus(again, okMsg, 'ok');
  }

  const badRange = (start, end) => start && end && end < start;

  async function milestoneAction(c, el, b) {
    const stamp = { updated_at: new Date().toISOString(), updated_by: Auth.user.id };
    if (b.dataset.do === 'ms-add') {
      const box = b.closest('[data-ms-new-row]');
      const v = (f) => box.querySelector(`[data-ms-new="${f}"]`).value.trim() || null;
      const stage = box.dataset.msNewRow;
      const title = v('title');
      if (!title) return rowStatus(el, 'Write a description for the milestone first.', 'warn');
      if (badRange(v('start_on'), v('end_on'))) return rowStatus(el, 'The end date cannot be before the start date.', 'warn');
      const sort = Math.max(0, ...c.milestones.filter((x) => x.stage === stage).map((x) => x.sort)) + 1;
      return msWrite(c, el, Auth.db.from('milestones').insert({ user_id: c.id, stage, title, start_on: v('start_on'), end_on: v('end_on'), sort, ...stamp }).select(), 'Milestone added.');
    }
    const li = b.closest('[data-ms]');
    const ms = c.milestones.find((x) => x.id === li.dataset.ms);
    if (b.dataset.do === 'ms-del') {
      if (!confirm(`Remove "${ms.title}" from the timeline?`)) return;
      const { error } = await Auth.db.from('milestones').delete().eq('id', ms.id);
      if (error) return rowStatus(el, `Could not remove it (${error.message}).`, 'warn');
      c.milestones = c.milestones.filter((x) => x.id !== ms.id);
      openTimelines.add(c.id);
      render();
      return;
    }
    if (b.dataset.do === 'ms-done' || b.dataset.do === 'ms-undo') {
      const done = b.dataset.do === 'ms-done' ? todayISO() : null;
      return msWrite(c, el, Auth.db.from('milestones').update({ done_on: done, ...stamp }).eq('id', ms.id).select(), done ? `"${ms.title}" marked done today.` : `"${ms.title}" is no longer marked done.`);
    }
    const val = (f) => li.querySelector(`[data-ms-field="${f}"]`).value.trim() || null;
    const patch = { title: val('title'), start_on: val('start_on'), end_on: val('end_on'), ...stamp };
    if (!patch.title) return rowStatus(el, 'The description cannot be empty.', 'warn');
    if (badRange(patch.start_on, patch.end_on)) return rowStatus(el, 'The end date cannot be before the start date.', 'warn');
    return msWrite(c, el, Auth.db.from('milestones').update(patch).eq('id', ms.id).select(), 'Milestone saved.');
  }

  function docsBlock(c) {
    const list = [...c.docs].sort((a, b) => DOC_TYPES.findIndex((t) => t.id === a.category) - DOC_TYPES.findIndex((t) => t.id === b.category));
    return `
      <details class="admin-docs admin-fold" data-fold="docs-${c.id}" ${isOpen(`docs-${c.id}`, true) ? 'open' : ''}>
        <summary><h3>Documents for the client</h3><span class="muted">${list.length ? `${list.length} ${list.length === 1 ? 'file' : 'files'}` : 'None yet'}</span></summary>
        ${list.length ? `<ul class="doc-list">${list.map((x) => `
          <li>
            <span class="doc-type">${esc(docTypeName(x.category))}</span>
            <span class="doc-title"><strong>${esc(x.title)}</strong><small>${esc(x.file_name)} · ${docSize(x.size_bytes)} · ${date(x.created_at)}</small></span>
            <button type="button" class="link-btn" data-do="open-doc" data-path="${esc(x.path)}">Open</button>
            <button type="button" class="link-btn" data-do="del-doc" data-doc="${x.id}">Remove</button>
          </li>`).join('')}</ul>` : '<p class="panel-hint">No documents yet. Start with the signed quote once the client has signed it.</p>'}
        <div class="doc-upload">
          <select class="input" data-doc-type aria-label="Document type">${DOC_TYPES.map((t) => `<option value="${t.id}" ${t.id === (c.docs.some((x) => x.category === 'signed_quote') ? 'design_3d' : 'signed_quote') ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
          <input type="text" class="input" data-doc-title maxlength="160" placeholder="Title the client sees, e.g. Signed quotation, 3D render of living room">
          <input type="file" class="input" data-doc-file accept="${DOC_ACCEPT}" multiple aria-label="Choose files">
          <button type="button" class="btn btn-small" data-do="upload">Upload</button>
        </div>
        <p class="muted doc-hint">PDF, JPG, PNG, WebP, HEIC or MP4, up to 50 MB each. Only this client and admins can open these files.</p>
      </details>`;
  }

  function rowStatus(el, msg, kind) {
    const st = el.querySelector('[data-row-status]');
    st.textContent = msg; st.className = `status ${kind}`; st.hidden = !msg;
  }

  async function upload(c, el, btn) {
    const files = [...el.querySelector('[data-doc-file]').files];
    const category = el.querySelector('[data-doc-type]').value;
    const typed = el.querySelector('[data-doc-title]').value.trim();
    if (!files.length) return rowStatus(el, 'Choose a file to upload first.', 'warn');
    const big = files.find((f) => f.size > DOC_MAX_BYTES);
    if (big) return rowStatus(el, `${big.name} is over 50 MB. Please compress it or split it first.`, 'warn');
    btn.disabled = true;
    let done = 0;
    for (const f of files) {
      rowStatus(el, `Uploading ${f.name} (${done + 1} of ${files.length})...`, 'info');
      const safe = f.name.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').slice(-80);
      const path = `${c.id}/${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${safe}`;
      const up = await Auth.db.storage.from(DOC_BUCKET).upload(path, f, { contentType: f.type || undefined, upsert: false });
      if (up.error) { btn.disabled = false; return rowStatus(el, `Could not upload ${f.name} (${up.error.message}).`, 'warn'); }
      const title = typed ? (files.length > 1 ? `${typed} (${done + 1})` : typed) : (files.length > 1 ? `${docTypeName(category)} (${done + 1})` : docTypeName(category));
      const ins = await Auth.db.from('client_documents').insert({ user_id: c.id, category, title, path, file_name: f.name, mime: f.type || null, size_bytes: f.size, uploaded_by: Auth.user.id }).select().single();
      if (ins.error) {
        await Auth.db.storage.from(DOC_BUCKET).remove([path]);
        btn.disabled = false;
        return rowStatus(el, `Could not save ${f.name} (${ins.error.message}).`, 'warn');
      }
      c.docs.unshift(ins.data);
      done += 1;
    }
    render();
    const again = document.querySelector(`[data-client="${c.id}"]`);
    if (again) rowStatus(again, `${done === 1 ? 'Document' : `${done} documents`} uploaded. The client can see ${done === 1 ? 'it' : 'them'} in their Documents tab.`, 'ok');
  }

  async function saveJourney(c, patch, el, okMsg) {
    const row = {
      user_id: c.id,
      stage: c.journey.stage,
      notes: c.journey.notes,
      quote_ref: c.journey.quote_ref || c.submission?.ref || c.quote?.ref || null,
      ...patch,
      updated_at: new Date().toISOString(),
      updated_by: Auth.user.id,
    };
    const { error } = await Auth.db.from('journeys').upsert(row, { onConflict: 'user_id' });
    if (error) {
      const s = el.querySelector('[data-row-status]');
      s.textContent = `Could not save (${error.message}).`; s.className = 'status warn'; s.hidden = false;
      return;
    }
    c.journey = { ...c.journey, ...row };
    render();
    const s = document.querySelector(`[data-client="${c.id}"] [data-row-status]`);
    if (s) { s.textContent = okMsg; s.className = 'status ok'; s.hidden = false; }
  }

  $('clients').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-do]');
    if (!b) return;
    const el = b.closest('[data-client]');
    const c = clients.find((x) => x.id === el.dataset.client);
    const st = c.journey.stage;
    if (b.dataset.do.startsWith('ms-')) return milestoneAction(c, el, b);
    if (b.dataset.do.startsWith('cq-')) return AdminQuote.action(c, el, b);
    if (b.dataset.do === 'open-doc') return openDoc(b.dataset.path);
    if (b.dataset.do === 'upload') return upload(c, el, b);
    if (b.dataset.do === 'del-doc') {
      const doc = c.docs.find((x) => x.id === b.dataset.doc);
      if (!doc || !confirm(`Remove "${doc.title}"? The client will no longer see it.`)) return;
      const { error } = await Auth.db.from('client_documents').delete().eq('id', doc.id);
      if (error) return rowStatus(el, `Could not remove it (${error.message}).`, 'warn');
      await Auth.db.storage.from(DOC_BUCKET).remove([doc.path]);
      c.docs = c.docs.filter((x) => x.id !== doc.id);
      render();
      const again = document.querySelector(`[data-client="${c.id}"]`);
      if (again) rowStatus(again, 'Document removed.', 'ok');
      return;
    }
    if (b.dataset.do === 'advance') {
      const next = stageOf(st + 1);
      const noSigned = st === 1 && !c.docs.some((x) => x.category === 'signed_quote');
      if (!confirm(`${noSigned ? 'No signed quote is uploaded for this client yet. ' : ''}Unlock ${next.name} for ${c.full_name || c.email}? They will see it in their planner straight away.`)) return;
      b.disabled = true;
      return saveJourney(c, { stage: st + 1 }, el, `${next.name} is now open for this client.`);
    }
    if (b.dataset.do === 'reopen') {
      if (!confirm(`Reopen the budget planner for ${c.full_name || c.email}? They can change their plan, and it locks again when they submit it.`)) return;
      return saveJourney(c, { planner_reopened_at: new Date().toISOString() }, el, 'Planner reopened. The client can now change their plan.');
    }
    if (b.dataset.do === 'back') {
      if (!confirm(`Lock ${stageOf(st).name} again for ${c.full_name || c.email}?`)) return;
      return saveJourney(c, { stage: st - 1 }, el, `${stageOf(st).name} is locked again.`);
    }
    if (b.dataset.do === 'note') {
      const text = el.querySelector('textarea').value.trim();
      const notes = { ...c.journey.notes };
      if (text) notes[b.dataset.key] = text; else delete notes[b.dataset.key];
      return saveJourney(c, { notes }, el, 'Note saved. The client sees it on their stage page.');
    }
  });

  $('clients').addEventListener('toggle', (e) => {
    if (e.target.matches('[data-fold]')) { folds.set(e.target.dataset.fold, e.target.open); return; }
    if (!e.target.matches('[data-timeline]')) return;
    const id = e.target.closest('[data-client]').dataset.client;
    if (e.target.open) openTimelines.add(id); else openTimelines.delete(id);
  }, true);
  $('search').addEventListener('input', render);
  $('only-submitted').addEventListener('change', render);
  $('refresh').addEventListener('click', loadClients);
  document.addEventListener('click', (e) => { if (e.target.id === 'admin-out') Auth.signOut(); });

  $('admin-signin').addEventListener('submit', async (e) => {
    e.preventDefault();
    const st = $('signin-status');
    st.hidden = true;
    if (!Auth.db) { st.textContent = 'Sign-in is not available right now.'; st.hidden = false; return; }
    const { error } = await Auth.db.auth.signInWithPassword({ email: $('admin-email').value.trim().toLowerCase(), password: $('admin-password').value });
    $('admin-password').value = '';
    if (error) { st.textContent = /rate|too many/i.test(error.message) ? 'Too many attempts. Please wait a minute.' : 'That email and password do not match.'; st.hidden = false; }
  });

  window.AdminApp = { isOpen, reload: () => loadClients(), render: () => render(), rowStatus: (el, m, k) => rowStatus(el, m, k), find: (id) => clients.find((x) => x.id === id) };

  // The session can be ready before this script runs, so start once it is, then on every change.
  let last;
  const onSession = () => { const id = Auth.user ? Auth.user.id : null; if (id !== last) { last = id; start(); } };
  Auth.onChange(onSession);
  Auth.ready.then(onSession);
})();

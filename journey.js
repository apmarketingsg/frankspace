/*
  Client journey tabs on the planner page. The budget planner is always open.
  Later stages stay locked until Frank Space unlocks them from the admin page,
  which raises public.journeys.stage for this client. Row level security lets a
  client read only their own row and never change it.
*/
(() => {
  const nav = document.getElementById('journey');
  const view = document.getElementById('stage-view');
  const planner = document.querySelector('main.planner');
  let journey = { stage: 1, notes: {} };
  let docs = [];
  let milestones = [];
  let cqs = []; // confirmed quotes issued to this client (drafts stay hidden by the database)
  let thumbs = {};
  let current = 'planner';
  const DOCS_TAB = { n: 0, id: 'documents', name: 'Documents' };

  const escH = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LOCK_ICON = '<svg class="journey-lock" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 11h12v10H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
  const TICK = '&#10003;';
  const byId = (id) => (id === DOCS_TAB.id ? DOCS_TAB : JOURNEY.find((s) => s.id === id) || JOURNEY[0]);
  const open = (s) => (s === DOCS_TAB ? docs.length > 0 || cqs.length > 0 : s.n <= journey.stage);
  const FILE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2h8l5 5v15H6zM14 2v5h5M9 13h7M9 17h7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 8l6 4-6 4z" fill="currentColor"/></svg>';

  function renderNav() {
    nav.innerHTML = `<ol>${[...JOURNEY, DOCS_TAB].map((s) => {
      const locked = !open(s);
      const done = s !== DOCS_TAB && s.n < journey.stage;
      return `<li class="${s.id === current ? 'current' : ''} ${done ? 'done' : ''} ${locked ? 'locked' : ''}">
        <button type="button" data-stage-tab="${s.id}" ${locked ? 'aria-disabled="true"' : ''} ${s.id === current ? 'aria-current="page"' : ''}
          title="${locked ? (s === DOCS_TAB ? 'Your signed quote, designs and other files appear here once we upload them' : 'Opens once Frank Space approves the stage before it') : escH(s.name)}">
          <span class="journey-num">${s === DOCS_TAB ? FILE_ICON : done ? TICK : s.n}</span><span class="journey-name">${escH(s.name)}</span>${locked ? LOCK_ICON : ''}
        </button></li>`;
    }).join('')}</ol>
    <p class="journey-hint" id="journey-hint" role="status" hidden></p>`;
    const cur = nav.querySelector('li.current');
    if (cur) { const ol = cur.parentElement; ol.scrollLeft += cur.getBoundingClientRect().left - ol.getBoundingClientRect().left - 6; }
  }

  function renderStage(s) {
    const note = (journey.notes || {})[s.id];
    const timeline = timelineHtml(s.id);
    const status = s.n < journey.stage ? 'Done' : 'In progress';
    view.innerHTML = `
      <div class="planner-intro">
        <p class="eyebrow">Stage ${s.n} of ${JOURNEY_LAST} · ${status}</p>
        <h1>${escH(s.name)}</h1>
        <p class="lead">${escH(s.lead)}</p>
      </div>
      <div class="stage-layout">
        <div>
          ${timeline}
          ${note ? `<section class="panel stage-note"><p class="eyebrow">Update from Frank Space</p><p>${escH(note).replace(/\n/g, '<br>')}</p></section>` : ''}
          <section class="panel"><h2>What happens</h2><ol class="stage-steps">${s.steps.map((t) => `<li>${escH(t)}</li>`).join('')}</ol></section>
        </div>
        <section class="panel stage-you"><h2>What we need from you</h2><ul class="subscopes">${s.you.map((t) => `<li>${escH(t)}</li>`).join('')}</ul>
          ${journey.quote_ref ? `<p class="muted">Quote reference <strong>${escH(journey.quote_ref)}</strong></p>` : ''}
          ${docs.some((d) => d.category === 'signed_quote') ? '<p class="signed-quote-link"><button type="button" class="btn btn-small btn-ghost" data-stage-tab="documents">Your signed quote and documents</button></p>' : ''}</section>
      </div>`;
  }

  function timelineHtml(stageId, compact = false) {
    const list = sortMilestones(milestones.filter((m) => m.stage === stageId));
    if (!list.length) return compact ? '' : `<section class="panel stage-timeline"><div class="timeline-head"><h2>Timeline</h2></div>
      <p class="muted tl-empty">Your project manager will add the dated milestones for this stage here as they are agreed.</p></section>`;
    const done = list.filter((m) => m.done_on).length;
    const updated = list.map((m) => m.updated_at).sort().pop();
    return `<section class="panel stage-timeline ${compact ? 'compact' : ''}">
      <div class="timeline-head"><h2>${compact ? 'Your timeline' : 'Timeline'}</h2><span class="muted">${done} of ${list.length} done</span></div>
      <ol class="timeline">${list.map((m) => {
        const st = milestoneStatus(m);
        return `<li class="tl-${st.kind}">
          <span class="tl-dot" aria-hidden="true">${st.kind === 'done' ? TICK : ''}</span>
          <div><strong>${escH(m.title)}</strong>
            <span class="tl-when">${escH(milestoneDates(m))}${st.kind === 'tbc' ? '' : ` · <em>${escH(st.label)}</em>`}</span>
          </div></li>`;
      }).join('')}</ol>
      ${updated ? `<p class="muted tl-updated">Last updated ${escH(new Date(updated).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }))}</p>` : ''}
    </section>`;
  }

  // Stage 1 milestones (quote discussion, site survey and so on) are the first card in the planner.
  function renderPlannerTimeline() {
    const box = document.getElementById('planner-timeline');
    if (box) box.innerHTML = timelineHtml('planner', true);
  }

  function docCard(d) {
    const img = /^image\//.test(d.mime || '') && thumbs[d.path];
    return `<button type="button" class="doc-card" data-open-doc="${escH(d.path)}" title="Open ${escH(d.title)}">
      <span class="doc-thumb">${img ? `<img src="${escH(img)}" alt="" loading="lazy">` : /^video\//.test(d.mime || '') ? PLAY_ICON : FILE_ICON}</span>
      <span class="doc-title"><strong>${escH(d.title)}</strong><small>${escH(docTypeName(d.category))} · ${new Date(d.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</small></span>
    </button>`;
  }

  function renderDocs() {
    const signed = docs.filter((d) => d.category === 'signed_quote');
    const groups = DOC_TYPES.filter((t) => t.id !== 'signed_quote').map((t) => [t, docs.filter((d) => d.category === t.id)]).filter(([, l]) => l.length);
    view.innerHTML = `
      <div class="planner-intro">
        <p class="eyebrow">Your documents</p>
        <h1>Documents</h1>
        <p class="lead">Your signed quote, designs and other papers from Frank Space, in one place. Tap any file to open it.</p>
      </div>
      <div class="stage-layout docs-layout">
        <div>
          ${cqs.length ? cqCard() : ''}
          ${signed.map((d) => `<section class="panel doc-feature">
            <span class="doc-thumb" style="width:64px;aspect-ratio:1;border-radius:12px">${FILE_ICON}</span>
            <span class="doc-title"><span class="eyebrow" style="margin:0">Signed quote</span><strong>${escH(d.title)}</strong><small>Uploaded ${new Date(d.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</small></span>
            <button type="button" class="btn btn-small" data-open-doc="${escH(d.path)}">Open</button>
          </section>`).join('')}
          ${groups.length ? `<section class="panel">${groups.map(([t, l]) => `<div class="doc-group"><h3>${escH(t.name)}</h3><div class="doc-grid">${l.map(docCard).join('')}</div></div>`).join('')}</section>` : ''}
        </div>
        <section class="panel stage-you"><h2>About these files</h2><ul class="subscopes">
          <li>The signed quote is the one that counts. The planner estimate was a starting point.</li>
          <li>To sign your confirmed quotation, open it and print it, or sign the copy we bring to you. We upload the signed copy here.</li>
          <li>Only you and the Frank Space team can open these files.</li>
          <li>Something missing or not right? Let your consultant know.</li></ul></section>
      </div>`;
  }

  // The latest confirmed quote first, with earlier versions listed under it.
  function cqCard() {
    const [q, ...older] = cqs;
    const signedAfter = docs.some((d) => d.category === 'signed_quote' && new Date(d.created_at) > new Date(q.issued_at));
    return `<section class="panel doc-feature cq-feature">
      <span class="doc-thumb" style="width:64px;aspect-ratio:1;border-radius:12px">${FILE_ICON}</span>
      <span class="doc-title"><span class="eyebrow" style="margin:0">Confirmed quotation</span><strong>${escH(CQ.ref(q))} · ${escH(CQ.money(CQ.total(q)))}</strong>
        <small>Issued ${escH(CQ.day(q.issued_at))} · ${signedAfter ? 'Signed copy below' : 'Awaiting your signature'}</small></span>
      <a class="btn btn-small" href="quote.html?id=${escH(q.id)}">Open</a>
      ${older.length ? `<p class="cq-older">Earlier versions: ${older.map((o) => `<a href="quote.html?id=${escH(o.id)}">${escH(CQ.ref(o))}</a>`).join(', ')}</p>` : ''}
    </section>`;
  }

  async function loadThumbs() {
    const imgs = docs.filter((d) => /^image\//.test(d.mime || '') && !/heic/i.test(d.mime || '')).map((d) => d.path);
    if (!imgs.length) return;
    const { data } = await Auth.db.storage.from(DOC_BUCKET).createSignedUrls(imgs, 3600);
    (data || []).forEach((r) => { if (r.signedUrl) thumbs[r.path] = r.signedUrl; });
    if (current === DOCS_TAB.id) renderDocs();
  }

  function show(id, push = true) {
    const s = byId(id);
    if (!open(s)) return hint(s);
    current = s.id;
    planner.hidden = s.n !== 1;
    view.hidden = s.n === 1;
    if (s === DOCS_TAB) renderDocs();
    else if (s.n !== 1) renderStage(s);
    renderNav();
    if (push) history.replaceState(null, '', s.n === 1 ? location.pathname : `#${s.id}`);
    window.scrollTo({ top: 0 });
  }

  function hint(s) {
    const el = document.getElementById('journey-hint');
    const prev = JOURNEY[s.n - 2];
    el.textContent = s === DOCS_TAB
      ? (Auth.user ? 'Your signed quote, 3D designs and other files appear here once Frank Space uploads them.' : 'Sign in to see your documents.')
      : !Auth.user
      ? `Sign in to see your renovation stages. ${s.name} opens once Frank Space approves it.`
      : `${s.name} opens once Frank Space approves ${prev.name.toLowerCase()}. We will be in touch.`;
    el.hidden = false;
  }

  async function load() {
    journey = { stage: 1, notes: {} };
    docs = [];
    milestones = [];
    cqs = [];
    if (Auth.user && Auth.db) {
      const [j, d, m, cq] = await Promise.all([
        Auth.db.from('journeys').select('stage, notes, quote_ref').eq('user_id', Auth.user.id).maybeSingle(),
        Auth.db.from('client_documents').select('id, category, title, path, file_name, mime, size_bytes, created_at').eq('user_id', Auth.user.id).order('created_at', { ascending: false }),
        Auth.db.from('milestones').select('id, stage, title, start_on, end_on, done_on, sort, created_at, updated_at').eq('user_id', Auth.user.id),
        Auth.db.from('confirmed_quotes').select('id, version, source_ref, lines, discount, status, issued_at').eq('user_id', Auth.user.id).eq('status', 'issued').order('version', { ascending: false }),
      ]);
      if (Array.isArray(cq.data)) cqs = cq.data;
      if (j.data) journey = { ...j.data, stage: Number(j.data.stage) || 1, notes: j.data.notes || {} };
      if (Array.isArray(d.data)) docs = d.data;
      if (Array.isArray(m.data)) milestones = m.data;
      loadThumbs();
    }
    renderPlannerTimeline();
    const h = location.hash.slice(1);
    const want = h && (h === DOCS_TAB.id || JOURNEY.some((x) => x.id === h)) ? byId(h) : null;
    // On sign-in (or opening the page signed in) go to the stage the client is at now, unless the
    // link names a stage. Later reloads (for example on returning to the tab) keep the current tab.
    const latest = JOURNEY[Math.min(journey.stage, JOURNEY.length) - 1];
    const landing = landed ? null : latest;
    landed = true;
    const s = want || landing || byId(current);
    show(open(s) ? s.id : 'planner', false);
  }
  let landed = false;

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-stage-tab]');
    if (b) return show(b.dataset.stageTab);
    const d = e.target.closest('[data-open-doc]');
    if (d) openDoc(d.dataset.openDoc);
  });
  // The session can be ready before this script runs, so load once it is, then on every change.
  let lastUser;
  const onSession = () => { const id = Auth.user ? Auth.user.id : null; if (id !== lastUser) { lastUser = id; landed = false; load(); } };
  Auth.onChange(onSession);
  Auth.ready.then(onSession);
  window.addEventListener('focus', () => { if (Auth.user) load(); });
  window.addEventListener('quote-submitted', () => setTimeout(() => { if (Auth.user) load(); }, 800));
  renderNav();
})();

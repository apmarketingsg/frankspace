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
  let current = 'planner';

  const escH = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LOCK_ICON = '<svg class="journey-lock" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 11h12v10H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
  const TICK = '&#10003;';
  const byId = (id) => JOURNEY.find((s) => s.id === id) || JOURNEY[0];
  const open = (s) => s.n <= journey.stage;

  function renderNav() {
    nav.innerHTML = `<ol>${JOURNEY.map((s) => {
      const locked = !open(s);
      const done = s.n < journey.stage;
      return `<li class="${s.id === current ? 'current' : ''} ${done ? 'done' : ''} ${locked ? 'locked' : ''}">
        <button type="button" data-stage-tab="${s.id}" ${locked ? 'aria-disabled="true"' : ''} ${s.id === current ? 'aria-current="page"' : ''}
          title="${locked ? 'Opens once Frank Space approves the stage before it' : escH(s.name)}">
          <span class="journey-num">${done ? TICK : s.n}</span><span class="journey-name">${escH(s.name)}</span>${locked ? LOCK_ICON : ''}
        </button></li>`;
    }).join('')}</ol>
    <p class="journey-hint" id="journey-hint" role="status" hidden></p>`;
  }

  function renderStage(s) {
    const note = (journey.notes || {})[s.id];
    const status = s.n < journey.stage ? 'Done' : 'In progress';
    view.innerHTML = `
      <div class="planner-intro">
        <p class="eyebrow">Stage ${s.n} of ${JOURNEY_LAST} · ${status}</p>
        <h1>${escH(s.name)}</h1>
        <p class="lead">${escH(s.lead)}</p>
      </div>
      <div class="stage-layout">
        <div>
          ${note ? `<section class="panel stage-note"><p class="eyebrow">Update from Frank Space</p><p>${escH(note).replace(/\n/g, '<br>')}</p></section>` : ''}
          <section class="panel"><h2>What happens</h2><ol class="stage-steps">${s.steps.map((t) => `<li>${escH(t)}</li>`).join('')}</ol></section>
        </div>
        <section class="panel stage-you"><h2>What we need from you</h2><ul class="subscopes">${s.you.map((t) => `<li>${escH(t)}</li>`).join('')}</ul>
          ${journey.quote_ref ? `<p class="muted">Quote reference <strong>${escH(journey.quote_ref)}</strong></p>` : ''}</section>
      </div>`;
  }

  function show(id, push = true) {
    const s = byId(id);
    if (!open(s)) return hint(s);
    current = s.id;
    planner.hidden = s.n !== 1;
    view.hidden = s.n === 1;
    if (s.n !== 1) renderStage(s);
    renderNav();
    if (push) history.replaceState(null, '', s.n === 1 ? location.pathname : `#${s.id}`);
    window.scrollTo({ top: 0 });
  }

  function hint(s) {
    const el = document.getElementById('journey-hint');
    const prev = JOURNEY[s.n - 2];
    el.textContent = !Auth.user
      ? `Sign in to see your renovation stages. ${s.name} opens once Frank Space approves it.`
      : `${s.name} opens once Frank Space approves ${prev.name.toLowerCase()}. We will be in touch.`;
    el.hidden = false;
  }

  async function load() {
    journey = { stage: 1, notes: {} };
    if (Auth.user && Auth.db) {
      const { data } = await Auth.db.from('journeys').select('stage, notes, quote_ref').eq('user_id', Auth.user.id).maybeSingle();
      if (data) journey = { ...data, notes: data.notes || {} };
    }
    const want = location.hash.slice(1);
    const s = byId(want || current);
    show(open(s) ? s.id : 'planner', false);
  }

  nav.addEventListener('click', (e) => {
    const b = e.target.closest('[data-stage-tab]');
    if (b) show(b.dataset.stageTab);
  });
  // The session can be ready before this script runs, so load once it is, then on every change.
  let lastUser;
  const onSession = () => { const id = Auth.user ? Auth.user.id : null; if (id !== lastUser) { lastUser = id; load(); } };
  Auth.onChange(onSession);
  Auth.ready.then(onSession);
  window.addEventListener('focus', () => { if (Auth.user) load(); });
  renderNav();
})();

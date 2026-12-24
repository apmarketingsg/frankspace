/*
  Frank Space admin: Accounts view. Lists every registered account and lets an admin edit a
  client's name, mobile number and email, or delete the account with everything in it.
  The work is done by the Supabase Edge Function "accounts", which checks the caller is an admin.
*/
const AdminAccounts = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const date = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Never');
  const URL_ = `${SUPABASE_URL}/functions/v1/accounts`;
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  let accounts = [];
  let editing = null; // account id being edited
  let deleting = null; // account being deleted

  async function call(body) {
    const res = await fetch(URL_, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${Auth.token}`, apikey: SUPABASE_PUBLISHABLE_KEY },
      body: JSON.stringify(body),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || `status ${res.status}`);
    return out;
  }

  function note(msg, kind = 'info') {
    const el = $('acc-status');
    el.textContent = msg;
    el.className = `status ${kind}`;
    el.hidden = !msg;
  }

  async function load() {
    note('Loading accounts...');
    try {
      accounts = (await call({ action: 'list' })).accounts || [];
      note('');
    } catch (e) {
      note(`Could not load accounts (${e.message}).`, 'warn');
    }
    render();
  }

  const holds = (a) => {
    const parts = [
      a.quotes ? plural(a.quotes, 'saved plan') : '',
      a.submissions ? `${plural(a.submissions, 'submission')}` : '',
      a.confirmed_quotes ? plural(a.confirmed_quotes, 'confirmed quote') : '',
      a.documents ? plural(a.documents, 'document') : '',
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'Nothing saved yet';
  };

  function row(a) {
    if (editing === a.id) {
      return `
      <article class="panel acc-row acc-editing" data-acc="${a.id}">
        <div class="acc-form">
          <label>Full name<input class="input" data-f="full_name" value="${esc(a.full_name)}" maxlength="120"></label>
          <label>Mobile number<input class="input" data-f="phone" type="tel" value="${esc(a.phone)}" maxlength="30"></label>
          <label>Email (also their sign-in)<input class="input" data-f="email" type="email" value="${esc(a.email)}"></label>
        </div>
        <div class="admin-actions">
          <button type="button" class="btn btn-small" data-acc-do="save">Save changes</button>
          <button type="button" class="link-btn" data-acc-do="cancel">Cancel</button>
        </div>
        <p class="status" data-acc-status hidden></p>
      </article>`;
    }
    return `
    <article class="panel acc-row" data-acc="${a.id}">
      <div class="acc-main">
        <h2>${esc(a.full_name || 'No name')}${a.is_admin ? ' <span class="acc-badge">Admin</span>' : ''}</h2>
        <p class="admin-contact"><a href="mailto:${esc(a.email)}">${esc(a.email)}</a>${a.phone ? ` · <a href="tel:${esc(a.phone)}">${esc(a.phone)}</a>` : ''}</p>
        <p class="admin-glance muted">Registered ${date(a.created_at)} · last signed in ${date(a.last_sign_in_at)} · ${esc(holds(a))}</p>
      </div>
      <div class="acc-actions">
        <button type="button" class="btn btn-small btn-ghost" data-acc-do="edit">Edit</button>
        ${a.is_admin ? '' : '<button type="button" class="btn btn-small btn-danger-ghost" data-acc-do="delete">Delete</button>'}
      </div>
      <p class="status" data-acc-status hidden></p>
    </article>`;
  }

  function render() {
    const term = $('acc-search').value.trim().toLowerCase();
    const list = accounts.filter((a) => !term || [a.full_name, a.phone, a.email].some((v) => String(v || '').toLowerCase().includes(term)));
    const clients = accounts.filter((a) => !a.is_admin).length;
    const shown = list.slice(0, showing);
    const more = list.length - shown.length;
    $('acc-list').innerHTML = (accounts.length ? `<p class="muted acc-count">${plural(clients, 'client account')}, ${plural(accounts.length - clients, 'admin')}.${more ? ` Showing ${shown.length} of ${list.length}, newest first.` : ''}</p>` : '')
      + (list.length ? shown.map(row).join('') : (accounts.length ? '<p class="panel-hint">No accounts match.</p>' : ''))
      + (more ? `<button type="button" class="btn btn-ghost btn-small admin-more" data-acc-more>Show ${Math.min(PAGE, more)} more (${more} not shown)</button>` : '');
  }
  const PAGE = 20;
  let showing = PAGE;

  function rowStatus(el, msg, kind) {
    const st = el.querySelector('[data-acc-status]');
    st.textContent = msg;
    st.className = `status ${kind}`;
    st.hidden = !msg;
  }

  async function save(a, el, btn) {
    const v = (f) => el.querySelector(`[data-f="${f}"]`).value.trim();
    const body = { action: 'update', id: a.id, full_name: v('full_name'), phone: v('phone'), email: v('email') };
    if (body.email.toLowerCase() !== a.email && !confirm(`Change the sign-in email from ${a.email} to ${body.email}? The client must sign in with the new email from now on.`)) return;
    btn.disabled = true;
    rowStatus(el, 'Saving...', 'info');
    try {
      await call(body);
    } catch (e) {
      btn.disabled = false;
      return rowStatus(el, e.message, 'warn');
    }
    editing = null;
    await load();
    note(`Saved ${body.full_name}'s details.`, 'ok');
    if (window.AdminApp && AdminApp.reload) AdminApp.reload();
  }

  function askDelete(a) {
    deleting = a;
    $('acc-del-what').innerHTML = `This deletes <strong>${esc(a.full_name || a.email)}</strong> (${esc(a.email)}) for good: their login, ${esc(holds(a).toLowerCase())}, the floor plan in their plan, their timeline and every uploaded file. It cannot be undone.`;
    $('acc-del-type').value = '';
    $('acc-del-status').hidden = true;
    $('acc-del-go').disabled = false;
    $('acc-delete').showModal();
    setTimeout(() => $('acc-del-type').focus(), 50);
  }

  async function doDelete() {
    const a = deleting;
    const st = $('acc-del-status');
    if (!a) return;
    if ($('acc-del-type').value.trim().toLowerCase() !== String(a.email).toLowerCase()) {
      st.textContent = 'The email does not match. Type it exactly to confirm.';
      st.hidden = false;
      return;
    }
    $('acc-del-go').disabled = true;
    st.textContent = 'Deleting...';
    st.hidden = false;
    try {
      const out = await call({ action: 'delete', id: a.id });
      $('acc-delete').close();
      deleting = null;
      await load();
      note(`Deleted ${a.full_name || a.email}'s account${out.files ? ` and ${plural(out.files, 'uploaded file')}` : ''}.`, 'ok');
      if (window.AdminApp && AdminApp.reload) AdminApp.reload();
    } catch (e) {
      $('acc-del-go').disabled = false;
      st.textContent = e.message;
    }
  }

  $('acc-list').addEventListener('click', (e) => {
    if (e.target.closest('[data-acc-more]')) { showing += PAGE; render(); return; }
    const b = e.target.closest('[data-acc-do]');
    if (!b) return;
    const el = b.closest('[data-acc]');
    const a = accounts.find((x) => x.id === el.dataset.acc);
    if (!a) return;
    const what = b.dataset.accDo;
    if (what === 'edit') { editing = a.id; render(); const f = document.querySelector(`[data-acc="${a.id}"] input`); if (f) f.focus(); }
    if (what === 'cancel') { editing = null; render(); }
    if (what === 'save') save(a, el, b);
    if (what === 'delete') askDelete(a);
  });
  $('acc-list').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('.acc-editing input')) e.target.closest('[data-acc]').querySelector('[data-acc-do="save"]').click();
  });
  $('acc-search').addEventListener('input', () => { showing = PAGE; render(); });
  $('acc-refresh').addEventListener('click', load);
  $('acc-del-go').addEventListener('click', doDelete);
  $('acc-del-cancel').addEventListener('click', () => { $('acc-delete').close(); deleting = null; });
  $('acc-del-type').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doDelete(); } });

  return { load };
})();

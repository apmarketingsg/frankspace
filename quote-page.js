// The printable confirmed quotation page (quote.html). Kept in its own file so the
// site's Content-Security-Policy can refuse all inline scripts.
(() => {
  const box = document.getElementById('cq');
  const say = (msg) => { const s = document.getElementById('cq-status'); s.innerHTML = msg; s.hidden = !msg; };
  const id = new URLSearchParams(location.search).get('id');
  if (document.referrer.includes('/admin')) document.getElementById('back').href = "admin.html";
  document.getElementById('print').addEventListener('click', () => window.print());
  async function load() {
    if (!id) return say('This link is missing the quotation. Open it again from your documents.');
    if (!Auth.user) return say('Please <a href="planner.html">sign in on the planner page</a> to see this quotation.');
    const { data: q, error } = await Auth.db.from('confirmed_quotes').select('*').eq('id', id).maybeSingle();
    if (error || !q) return say('We could not find this quotation, or it has not been issued to you yet.');
    const { data: p } = await Auth.db.from('profiles').select('full_name, phone, email').eq('id', q.user_id).maybeSingle();
    say(q.status === 'draft' ? 'Draft: this version has not been issued to the client yet.' : '');
    document.title = `Frank Space | ${CQ.ref(q)}`;
    box.innerHTML = CQ.documentHtml(q, p || {});
    document.getElementById('print').hidden = false;
  }
  let last;
  const go = () => { const u = Auth.user ? Auth.user.id : null; if (u !== last) { last = u; load(); } };
  Auth.onChange(go);
  Auth.ready.then(go);
})();

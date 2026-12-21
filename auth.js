/*
  Frank Space sign-in (Supabase Auth).
  Clients sign in with their email: we send a sign-in link (and a 6-digit code once the
  email template includes {{ .Token }}, which needs custom SMTP in Supabase).
  The URL and publishable key below are public by design: they only allow what the
  database's row level security lets a signed-in client do (read and save their own quotes).
*/
const SUPABASE_URL = 'https://mgvqilvqitpocxmhnhzl.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_O1QI9DLRzo0OlN5wPLPeFg_UmR2q_Qy';

const Auth = (() => {
  const client = window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  }) : null;

  let session = null;
  const listeners = [];
  let pending = null; // { resolve } while the dialog is open

  const notify = () => listeners.forEach((fn) => fn(session));
  const ready = client
    ? client.auth.getSession().then(({ data }) => { session = data.session; notify(); }).catch(() => {})
    : Promise.resolve();

  if (client) {
    client.auth.onAuthStateChange((_event, s) => {
      session = s;
      notify();
      if (s && pending) finish(true);
    });
  }

  /* ---------- Dialog ---------- */
  const dlg = document.getElementById('login-dialog');
  const $ = (sel) => dlg.querySelector(sel);
  let email = '';

  const REASONS = {
    plan: ['Sign in to upload your floor plan', 'Our AI reads your plan and sizes every room. Sign in with your email so we can keep your plan safe and get back to you.'],
    quote: ['Sign in to see your quote', 'Your quote is saved to your account, so you can come back to it and our team can call you about it. Your plan so far stays as it is.'],
    header: ['Sign in to Frank Space', 'Save your plan and quote to your account.'],
  };

  function show(stage, message = '', kind = 'info') {
    $('[data-stage="email"]').hidden = stage !== 'email';
    $('[data-stage="code"]').hidden = stage !== 'code';
    const st = $('.login-status');
    st.textContent = message;
    st.className = `login-status status ${kind}`;
    st.hidden = !message;
  }

  function open(reason = 'header') {
    const [title, lead] = REASONS[reason] || REASONS.header;
    $('#login-title').textContent = title;
    $('#login-lead').textContent = lead;
    show('email');
    if (!dlg.open) dlg.showModal();
    setTimeout(() => $('#login-email').focus(), 50);
  }

  function finish(ok) {
    if (dlg.open) dlg.close();
    const p = pending;
    pending = null;
    if (p) p.resolve(ok);
  }

  async function sendCode() {
    email = $('#login-email').value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { show('email', 'Please enter a valid email address.', 'warn'); return; }
    if (!client) { show('email', 'Sign-in is not available right now. Please try again later.', 'warn'); return; }
    const btn = $('[data-login="send"]');
    btn.disabled = true;
    const { error } = await client.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname },
    });
    btn.disabled = false;
    if (error) {
      const wait = /rate|seconds|too many/i.test(error.message);
      show('email', wait ? 'Too many sign-in emails in a short time. Please wait a minute and try again.' : `We could not send the email (${error.message}).`, 'warn');
      return;
    }
    $('#login-sent-to').textContent = email;
    $('#login-code').value = '';
    show('code');
  }

  async function verify() {
    const token = $('#login-code').value.replace(/\D/g, '');
    if (token.length < 6) { show('code', 'Please enter the code from the email.', 'warn'); return; }
    const btn = $('[data-login="verify"]');
    btn.disabled = true;
    const { error } = await client.auth.verifyOtp({ email, token, type: 'email' });
    btn.disabled = false;
    if (error) show('code', 'That code did not work. Check the latest email, or send a new code.', 'warn');
    // On success onAuthStateChange closes the dialog.
  }

  dlg.addEventListener('click', (e) => {
    const a = e.target.closest('[data-login]');
    if (e.target === dlg || (a && a.dataset.login === 'close')) { finish(false); return; }
    if (!a) return;
    if (a.dataset.login === 'send') sendCode();
    if (a.dataset.login === 'verify') verify();
    if (a.dataset.login === 'back') show('email');
  });
  dlg.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!$('[data-stage="email"]').hidden) sendCode(); else verify();
  });
  dlg.addEventListener('cancel', () => finish(false));

  // Arrived from an email link that failed (expired, already used, or opened by an email scanner).
  const hashParams = new URLSearchParams(location.hash.slice(1));
  if (hashParams.get('error_code') || hashParams.get('error')) {
    history.replaceState(null, '', location.pathname + location.search);
    setTimeout(() => {
      open('header');
      show('email', 'That sign-in link has expired or was already used. Please enter your email again for a fresh link, and open only the newest email.', 'warn');
    }, 300);
  }

  /* ---------- Public ---------- */
  return {
    ready,
    get user() { return session ? session.user : null; },
    get token() { return session ? session.access_token : null; },
    db: client,
    onChange(fn) { listeners.push(fn); },
    // Resolves true once signed in (straight away if already signed in).
    require(reason) {
      if (session) return Promise.resolve(true);
      open(reason);
      return new Promise((resolve) => { pending = { resolve }; });
    },
    open,
    async signOut() { if (client) await client.auth.signOut(); session = null; notify(); },
  };
})();

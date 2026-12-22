/*
  Frank Space accounts (Supabase Auth, email and password).
  Clients register with their name, mobile number, email and password, then sign in
  with email and password. Name and phone are stored with the account and copied into
  the private profiles table by a database trigger.
  The URL and publishable key below are public by design: they only allow what the
  database's row level security lets a signed-in client do (read and save their own quotes).
*/
const SUPABASE_URL = 'https://mgvqilvqitpocxmhnhzl.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_O1QI9DLRzo0OlN5wPLPeFg_UmR2q_Qy';

const Auth = (() => {
  const client = window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  }) : null;

  let session = null;
  const listeners = [];
  let pending = null; // { resolve } while the dialog is open
  const dlg = document.getElementById('login-dialog');

  const notify = () => listeners.forEach((fn) => fn(session));
  const ready = client
    ? client.auth.getSession().then(({ data }) => { session = data.session; notify(); }).catch(() => {})
    : Promise.resolve();

  if (client) {
    client.auth.onAuthStateChange((_event, s) => {
      session = s;
      notify();
      if (s && dlg && (pending || dlg.open)) finish(true);
    });
  }

  /* ---------- Dialog (planner page only; the admin page has its own form) ---------- */
  const $ = (sel) => dlg.querySelector(sel);
  let mode = 'register';

  const REASONS = {
    plan: ['Create a free account to upload your floor plan', 'Our AI reads your plan and sizes every room. Your account keeps your plan safe so our team can get back to you.'],
    quote: ['Create a free account to see your quote', 'Your quote is saved to your account, so you can come back to it and our team can call you about it. Your plan so far stays as it is.'],
    header: ['Your Frank Space account', 'Save your plan and quote to your account.'],
  };

  function status(message = '', kind = 'info') {
    const st = $('.login-status');
    st.textContent = message;
    st.className = `login-status status ${kind}`;
    st.hidden = !message;
  }

  function setMode(m, keepStatus = false) {
    mode = m;
    $('[data-stage="register"]').hidden = m !== 'register';
    $('[data-stage="signin"]').hidden = m !== 'signin';
    dlg.querySelectorAll('.login-tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.login === `mode-${m}`)));
    // Carry the email across so clients don't type it twice.
    const from = m === 'signin' ? '#reg-email' : '#login-email';
    const to = m === 'signin' ? '#login-email' : '#reg-email';
    if (!$(to).value) $(to).value = $(from).value;
    if (!keepStatus) status();
    setTimeout(() => {
      const first = m === 'register' ? (['#reg-name', '#reg-phone', '#reg-email', '#reg-password'].find((id) => !$(id).value) || '#reg-name') : ($('#login-email').value ? '#login-password' : '#login-email');
      $(first).focus();
    }, 50);
  }

  function open(reason = 'header', startMode = 'register') {
    const [title, lead] = REASONS[reason] || REASONS.header;
    $('#login-title').textContent = title;
    $('#login-lead').textContent = lead;
    setMode(startMode);
    if (!dlg.open) dlg.showModal();
  }

  function finish(ok) {
    if (dlg.open) dlg.close();
    $('#reg-password').value = '';
    $('#login-password').value = '';
    const p = pending;
    pending = null;
    if (p) p.resolve(ok);
  }

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const cleanPhone = (v) => v.replace(/[\s()-]/g, '');
  const PHONE_RE = /^\+?\d{8,15}$/;

  function busy(on) {
    dlg.querySelectorAll('button[type="submit"]').forEach((b) => { b.disabled = on; });
  }

  async function register() {
    const fullName = $('#reg-name').value.trim().replace(/\s+/g, ' ');
    const phone = cleanPhone($('#reg-phone').value.trim());
    const email = $('#reg-email').value.trim().toLowerCase();
    const password = $('#reg-password').value;
    if (fullName.length < 2) return status('Please enter your full name.', 'warn');
    if (!PHONE_RE.test(phone)) return status('Please enter a valid mobile number, for example +65 9123 4567.', 'warn');
    if (!EMAIL_RE.test(email)) return status('Please enter a valid email address.', 'warn');
    if (password.length < 8) return status('Please choose a password of at least 8 characters.', 'warn');
    if (!client) return status('Sign-in is not available right now. Please try again later.', 'warn');

    busy(true);
    const { data, error } = await client.auth.signUp({ email, password, options: { data: { full_name: fullName, phone } } });
    busy(false);
    if (error) {
      if (/already|registered|exists/i.test(error.message)) {
        $('#login-email').value = email;
        setMode('signin', true);
        return status('That email already has an account. Please sign in with your password.', 'warn');
      }
      if (/password/i.test(error.message)) return status(`Please choose a stronger password (${error.message}).`, 'warn');
      if (/rate|seconds|too many/i.test(error.message)) return status('Too many attempts in a short time. Please wait a minute and try again.', 'warn');
      return status(`We could not create your account (${error.message}).`, 'warn');
    }
    // With email confirmation switched off, sign-up returns a session and onAuthStateChange closes the dialog.
    if (!data.session) {
      // Supabase hides existing accounts on sign-up by returning a user with no identities.
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        $('#login-email').value = email;
        setMode('signin', true);
        return status('That email already has an account. Please sign in with your password.', 'warn');
      }
      const { error: e2 } = await client.auth.signInWithPassword({ email, password });
      if (e2) status('Your account is created. Please check your email to confirm it, then sign in.', 'info');
    }
  }

  async function signIn() {
    const email = $('#login-email').value.trim().toLowerCase();
    const password = $('#login-password').value;
    if (!EMAIL_RE.test(email)) return status('Please enter a valid email address.', 'warn');
    if (!password) return status('Please enter your password.', 'warn');
    if (!client) return status('Sign-in is not available right now. Please try again later.', 'warn');
    busy(true);
    const { error } = await client.auth.signInWithPassword({ email, password });
    busy(false);
    if (!error) return; // onAuthStateChange closes the dialog
    if (/not confirmed/i.test(error.message)) return status('Your email is not confirmed yet. Please check your inbox, or contact us and we will activate your account.', 'warn');
    if (/rate|seconds|too many/i.test(error.message)) return status('Too many attempts in a short time. Please wait a minute and try again.', 'warn');
    status('That email and password do not match. New here? Create an account instead.', 'warn');
  }

  if (dlg) dlg.addEventListener('click', (e) => {
    const a = e.target.closest('[data-login]');
    if (e.target === dlg || (a && a.dataset.login === 'close')) { finish(false); return; }
    if (!a) return;
    if (a.dataset.login === 'mode-register') setMode('register');
    if (a.dataset.login === 'mode-signin') setMode('signin');
  });
  if (dlg) dlg.addEventListener('submit', (e) => {
    e.preventDefault();
    if (mode === 'register') register(); else signIn();
  });
  if (dlg) dlg.addEventListener('cancel', () => finish(false));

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

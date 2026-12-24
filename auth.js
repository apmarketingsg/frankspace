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
  let recovering = false; // true while a client sets a new password from a reset link
  const dlg = document.getElementById('login-dialog');

  // A password reset link lands here as #recovery=<token> (our own email) or
  // #access_token=...&type=recovery (Supabase's email). Read it, then clear it from the address bar.
  const hash = new URLSearchParams(location.hash.slice(1));
  const recovery = dlg && client ? {
    token: hash.get('recovery'),
    access: hash.get('type') === 'recovery' ? hash.get('access_token') : null,
    refresh: hash.get('refresh_token'),
    failed: hash.get('error_code') || (hash.get('error') ? 'error' : null),
    forgot: location.hash === '#forgot',
  } : null;
  if (recovery && (recovery.token || recovery.access || recovery.failed || recovery.forgot)) {
    recovering = Boolean(recovery.token || recovery.access);
    history.replaceState(null, '', location.pathname + location.search);
  }

  const notify = () => listeners.forEach((fn) => fn(session));
  const ready = client
    ? client.auth.getSession().then(({ data }) => { session = data.session; notify(); }).catch(() => {})
    : Promise.resolve();

  if (client) {
    client.auth.onAuthStateChange((_event, s) => {
      session = s;
      notify();
      if (s && dlg && !recovering && (pending || dlg.open)) finish(true);
    });
  }

  /* ---------- Dialog (planner page only; the admin page has its own form) ---------- */
  const $ = (sel) => dlg.querySelector(sel);
  let mode = 'register';

  const REASONS = {
    plan: ['Create a free account to upload your floor plan', 'Our AI reads your plan and sizes every room. Your account keeps your plan safe so our team can get back to you.'],
    quote: ['Create a free account to see your quote', 'Your quote is saved to your account, so you can come back to it and our team can call you about it. Your plan so far stays as it is.'],
    header: ['Your Frank Space account', 'Save your plan and quote to your account.'],
    forgot: ['Reset your password', ''],
    newpass: ['Choose a new password', 'Pick a password of at least 8 characters. You will stay signed in.'],
  };

  function status(message = '', kind = 'info') {
    const st = $('.login-status');
    st.textContent = message;
    st.className = `login-status status ${kind}`;
    st.hidden = !message;
  }

  function setMode(m, keepStatus = false) {
    mode = m;
    dlg.querySelectorAll('[data-stage]').forEach((el) => { el.hidden = el.dataset.stage !== m; });
    $('.login-tabs').hidden = m === 'forgot' || m === 'newpass';
    dlg.querySelectorAll('.login-tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.login === `mode-${m}`)));
    if (m === 'forgot' || m === 'newpass') {
      const [title, lead] = REASONS[m];
      $('#login-title').textContent = title;
      $('#login-lead').textContent = lead;
      $('#login-lead').hidden = !lead;
    } else {
      const [title, lead] = REASONS[lastReason] || REASONS.header;
      $('#login-title').textContent = title;
      $('#login-lead').textContent = lead;
      $('#login-lead').hidden = false;
    }
    // Carry the email across so clients don't type it twice.
    const typed = $('#login-email').value || $('#reg-email').value || $('#forgot-email').value;
    ['#login-email', '#reg-email', '#forgot-email'].forEach((id) => { if (!$(id).value) $(id).value = typed; });
    if (!keepStatus) status();
    setTimeout(() => {
      const first = m === 'register' ? (['#reg-name', '#reg-phone', '#reg-email', '#reg-password'].find((id) => !$(id).value) || '#reg-name')
        : m === 'forgot' ? '#forgot-email'
          : m === 'newpass' ? '#new-password'
            : ($('#login-email').value ? '#login-password' : '#login-email');
      $(first).focus();
    }, 50);
  }

  let lastReason = 'header';
  function open(reason = 'header', startMode = 'register') {
    lastReason = reason;
    setMode(startMode);
    if (!dlg.open) dlg.showModal();
  }

  function finish(ok) {
    if (dlg.open) dlg.close();
    $('#reg-password').value = '';
    $('#login-password').value = '';
    $('#new-password').value = '';
    $('#new-password2').value = '';
    recovering = false;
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

  async function forgot() {
    const email = $('#forgot-email').value.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return status('Please enter a valid email address.', 'warn');
    busy(true);
    let ok = false;
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/accounts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_PUBLISHABLE_KEY },
        body: JSON.stringify({ action: 'reset', email }),
      });
      ok = res.ok;
    } catch { /* offline */ }
    busy(false);
    if (!ok) return status('We could not send the email just now. Please try again in a minute, or contact us.', 'warn');
    $('#login-email').value = email;
    status(`If ${email} has a Frank Space account, a reset link is on its way. It expires in 1 hour, so please check your inbox and spam folder soon.`, 'ok');
  }

  async function newPassword() {
    const pw = $('#new-password').value;
    if (pw.length < 8) return status('Please choose a password of at least 8 characters.', 'warn');
    if (pw !== $('#new-password2').value) return status('The two passwords do not match. Please type them again.', 'warn');
    if (!session) return setMode('forgot') || status('Your reset link has expired. Please ask for a new one.', 'warn');
    busy(true);
    const { error } = await client.auth.updateUser({ password: pw });
    busy(false);
    if (error) {
      if (/different|same/i.test(error.message)) return status('Please choose a password different from your old one.', 'warn');
      if (/weak|password/i.test(error.message)) return status(`Please choose a stronger password (${error.message}).`, 'warn');
      return status(`We could not save your new password (${error.message}).`, 'warn');
    }
    $('#new-password').value = '';
    $('#new-password2').value = '';
    dlg.querySelectorAll('[data-stage]').forEach((el) => { el.hidden = true; });
    status('Your password is changed and you are signed in. Use the new password next time.', 'ok');
    recovering = false;
    setTimeout(() => finish(true), 2500);
  }

  // Arriving from a reset link: sign in with the link, then ask for the new password.
  async function startRecovery() {
    if (!recovery) return;
    if (recovery.forgot) { open('header', 'forgot'); return; }
    if (recovery.failed) {
      open('header', 'forgot');
      status('That reset link has expired or was already used. Please ask for a new one below.', 'warn');
      return;
    }
    if (!recovering) return;
    open('header', 'newpass');
    status('Checking your reset link...', 'info');
    busy(true);
    const { error } = recovery.token
      ? await client.auth.verifyOtp({ token_hash: recovery.token, type: 'recovery' })
      : await client.auth.setSession({ access_token: recovery.access, refresh_token: recovery.refresh || '' });
    busy(false);
    if (error) {
      recovering = false;
      setMode('forgot');
      status('That reset link has expired or was already used. Please ask for a new one below.', 'warn');
      return;
    }
    status();
  }

  if (dlg) dlg.addEventListener('click', (e) => {
    const a = e.target.closest('[data-login]');
    if (e.target === dlg || (a && a.dataset.login === 'close')) { finish(false); return; }
    if (!a) return;
    if (a.dataset.login === 'mode-register') setMode('register');
    if (a.dataset.login === 'mode-signin') setMode('signin');
    if (a.dataset.login === 'mode-forgot') setMode('forgot');
  });
  if (dlg) dlg.addEventListener('submit', (e) => {
    e.preventDefault();
    if (mode === 'register') register();
    else if (mode === 'forgot') forgot();
    else if (mode === 'newpass') newPassword();
    else signIn();
  });
  if (dlg) dlg.addEventListener('cancel', () => finish(false));
  ready.then(startRecovery);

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

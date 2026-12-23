// Footer year
document.getElementById('year').textContent = new Date().getFullYear();

// Mobile menu
const toggle = document.querySelector('.nav-toggle');
const links = document.getElementById('nav-links');
toggle.addEventListener('click', () => {
  const open = links.classList.toggle('open');
  toggle.setAttribute('aria-expanded', String(open));
});
links.querySelectorAll('a').forEach((a) =>
  a.addEventListener('click', () => {
    links.classList.remove('open');
    toggle.setAttribute('aria-expanded', 'false');
  })
);

// Journey tracker: highlight the stage in view and fill the progress line
const stages = [...document.querySelectorAll('.stage')];
const navLinks = [...document.querySelectorAll('.journey-nav a')];
const fill = document.querySelector('.journey-progress-fill');

function setActive(n) {
  navLinks.forEach((a) => {
    const s = Number(a.dataset.stage);
    a.classList.toggle('active', s === n);
    a.classList.toggle('done', s < n);
  });
  fill.style.height = `${(n / stages.length) * 100}%`;
  const active = navLinks[n - 1];
  // Keep the active chip visible on the mobile horizontal tracker
  if (active && window.matchMedia('(max-width: 960px)').matches) {
    // Scroll only the tracker strip sideways, never the page itself
    const strip = document.querySelector('.journey-nav');
    strip.scrollTo({
      left: active.offsetLeft - strip.clientWidth / 2 + active.offsetWidth / 2,
      behavior: 'smooth',
    });
  }
}

const stageObserver = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) setActive(Number(entry.target.dataset.stage));
    });
  },
  { rootMargin: '-45% 0px -50% 0px' }
);
stages.forEach((s) => stageObserver.observe(s));

// Reveal on scroll
const revealTargets = document.querySelectorAll('.pillar, .stage');
revealTargets.forEach((el) => el.classList.add('reveal'));
const revealObserver = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('visible');
        revealObserver.unobserve(entry.target);
      }
    });
  },
  { threshold: 0.12 }
);
revealTargets.forEach((el) => revealObserver.observe(el));

// Header account button: shows who is signed in, read from the saved session so this
// page does not need the full sign-in library. The planner checks the session properly.
(function accountLink() {
  const a = document.getElementById('account-link');
  if (!a) return;
  let user = null;
  try { user = (JSON.parse(localStorage.getItem('sb-mgvqilvqitpocxmhnhzl-auth-token') || 'null') || {}).user || null; } catch { user = null; }
  if (!user) return;
  const name = ((user.user_metadata || {}).full_name || user.email || '').trim();
  const avatar = a.querySelector('.account-avatar');
  avatar.textContent = (name.charAt(0) || '?').toUpperCase();
  a.classList.add('signed-in');
  a.querySelector('.account-label').textContent = 'My renovation';
  a.href = 'planner.html';
  a.title = name;
})();

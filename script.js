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
const revealTargets = document.querySelectorAll('.pillar, .stage, .overview-figure');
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

// Contact form: basic validation. The form is not yet connected to a
// backend; set the form's action to your form service URL (see README).
const form = document.querySelector('.contact-form');
const status = form.querySelector('.form-status');
form.addEventListener('submit', (e) => {
  let ok = true;
  form.querySelectorAll('[required]').forEach((input) => {
    const valid = input.value.trim() !== '' && input.checkValidity();
    input.closest('.field').classList.toggle('invalid', !valid);
    if (!valid) ok = false;
  });
  if (!ok) {
    e.preventDefault();
    status.textContent = 'Please fill in your name, mobile and a valid email.';
    return;
  }
  if (form.getAttribute('action') === '#') {
    e.preventDefault();
    status.textContent = 'This form is not connected yet. Please contact us directly for now.';
  }
});

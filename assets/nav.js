(function () {
  var nav       = document.querySelector('.nav');
  var hamburger = document.querySelector('.nav-hamburger');
  var navLinks  = document.querySelector('.nav-links');
  var navCta    = document.querySelector('.nav-cta');

  // ── Logo: bronze bonsai with white or black lettering to suit the nav ──
  var navImg = document.querySelector('.nav-logo img');
  function isLightColor(c) {
    var m = c.match(/[\d.]+/g);
    return !!m && (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255 > 0.6;
  }
  function updateLogo() {
    if (!navImg || navImg.id === 'navLogo') return;
    var link = document.querySelector('.nav-links a');
    if (!link) return;
    var file = isLightColor(getComputedStyle(link).color) ? 'Logo White.png' : 'Logo Black.png';
    var src = navImg.getAttribute('src');
    var next = src.replace(/Logo (Black|White)\.png/, file);
    if (next !== src) navImg.setAttribute('src', next);
  }

  // ── Scroll effect ──────────────────────────────────────────────────────
  var wasScrolled = null;
  function onScroll() {
    if (!nav) return;
    var scrolled = window.scrollY > 40;
    if (scrolled) { nav.classList.add('scrolled'); }
    else { nav.classList.remove('scrolled'); }
    if (scrolled !== wasScrolled) {
      wasScrolled = scrolled;
      updateLogo();
      setTimeout(updateLogo, 350);
    }
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  if (!nav || !hamburger) return;

  // ── Inject CTA buttons into dropdown (once, on first open) ───────────
  var ctaInjected = false;
  function injectMobileCTA() {
    if (ctaInjected || !navLinks || !navCta) return;
    ctaInjected = true;
    var li = document.createElement('li');
    li.className = 'nav-mobile-cta';
    li.style.listStyle = 'none';
    Array.from(navCta.children).forEach(function (child) {
      li.appendChild(child.cloneNode(true));
    });
    navLinks.appendChild(li);
  }

  // ── Open / close helpers ──────────────────────────────────────────────
  function openMenu() {
    injectMobileCTA();
    nav.classList.add('nav-open');
    hamburger.classList.add('open');
    hamburger.setAttribute('aria-expanded', 'true');
    document.body.style.overflow = 'hidden';
  }
  function closeMenu() {
    nav.classList.remove('nav-open');
    hamburger.classList.remove('open');
    hamburger.setAttribute('aria-expanded', 'false');
    document.body.style.overflow = '';
  }

  // ── Hamburger click ───────────────────────────────────────────────────
  hamburger.addEventListener('click', function (e) {
    e.stopPropagation();
    nav.classList.contains('nav-open') ? closeMenu() : openMenu();
  });

  // ── Close on link tap ─────────────────────────────────────────────────
  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('.nav-links a')) closeMenu();
  });

  // ── Close on outside tap ──────────────────────────────────────────────
  document.addEventListener('click', function (e) {
    if (nav.classList.contains('nav-open') && !nav.contains(e.target)) closeMenu();
  });

  // ── Close on Escape ───────────────────────────────────────────────────
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeMenu();
  });
})();

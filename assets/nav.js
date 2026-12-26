(function () {
  var nav       = document.querySelector('.nav');
  var hamburger = document.querySelector('.nav-hamburger');
  var navLinks  = document.querySelector('.nav-links');
  var navCta    = document.querySelector('.nav-cta');

  // ── Logo: bronze bonsai with white or black lettering to suit the nav ──
  var navImg = document.querySelector('.nav-logo img');
  function parseColor(c) {
    var m = c.match(/[\d.]+/g) || [0, 0, 0];
    return { lum: (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255, a: m.length > 3 ? +m[3] : 1 };
  }
  // Measure once, with transitions off, how this page's nav looks before any scrolling.
  var startsDark = false, startsLight = false;
  function measureBase() {
    var link = document.querySelector('.nav-links a');
    if (!nav || !link) return;
    var wasScrolled = nav.classList.contains('scrolled');
    nav.classList.remove('scrolled');
    var bg = parseColor(getComputedStyle(nav).backgroundColor);
    if (bg.a > 0.5) { startsLight = bg.lum > 0.6; startsDark = !startsLight; }
    else { startsDark = parseColor(getComputedStyle(link).color).lum > 0.6; }
    if (wasScrolled) nav.classList.add('scrolled');
  }

  // The state follows the nav's own "scrolled" class, never mid-transition colours.
  function applyNavState() {
    if (!nav) return;
    var onLight = nav.classList.contains('scrolled') || startsLight;
    var onDark = !onLight && startsDark;
    nav.classList.toggle('nav-on-dark', onDark);
    nav.classList.toggle('nav-on-light', onLight);
    if (!navImg || navImg.id === 'navLogo') return;
    var src = navImg.getAttribute('src');
    var next = src.replace(/Logo (Black|White)\.png/, onDark ? 'Logo White.png' : 'Logo Black.png');
    if (next !== src) navImg.setAttribute('src', next);
  }

  // ── Scroll effect ──────────────────────────────────────────────────────
  function onScroll() {
    if (!nav) return;
    if (window.scrollY > 40) { nav.classList.add('scrolled'); }
    else { nav.classList.remove('scrolled'); }
  }
  // Set the starting state with transitions off so nothing fades in on page load.
  if (nav) nav.classList.add('nav-measuring');
  measureBase();
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
  applyNavState();
  if (nav) { void nav.offsetWidth; nav.classList.remove('nav-measuring'); }
  if (nav && window.MutationObserver) {
    new MutationObserver(applyNavState).observe(nav, { attributes: true, attributeFilter: ['class'] });
  }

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

/* ── Partner "Log In" dropdown (Housekeeping & Ops / Owner Portal) ───────
   Uses event delegation so the copy cloned into the mobile menu works too. */
(function () {
  function setOpen(login, open) {
    login.classList.toggle('open', open);
    var toggle = login.querySelector('.nav-login-toggle');
    if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  function closeAll(except) {
    Array.prototype.forEach.call(document.querySelectorAll('.nav-login.open'), function (login) {
      if (login !== except) setOpen(login, false);
    });
  }

  document.addEventListener('click', function (e) {
    var toggle = e.target.closest && e.target.closest('.nav-login-toggle');
    if (toggle) {
      var login = toggle.closest('.nav-login');
      var willOpen = !login.classList.contains('open');
      closeAll(login);
      setOpen(login, willOpen);
      e.stopPropagation();
      return;
    }
    if (!(e.target.closest && e.target.closest('.nav-login-menu'))) closeAll(null);
  });

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var open = document.querySelector('.nav-login.open');
    if (!open) return;
    closeAll(null);
    var toggle = open.querySelector('.nav-login-toggle');
    if (toggle && open.contains(document.activeElement)) toggle.focus();
  });

  // Arrow keys move between the two options while the menu is open.
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    var login = e.target.closest && e.target.closest('.nav-login');
    if (!login) return;
    var items = Array.prototype.slice.call(login.querySelectorAll('.nav-login-menu a'));
    if (!items.length) return;
    e.preventDefault();
    if (!login.classList.contains('open')) { closeAll(login); setOpen(login, true); }
    var idx = items.indexOf(document.activeElement);
    var next = e.key === 'ArrowDown' ? (idx + 1) % items.length : (idx <= 0 ? items.length - 1 : idx - 1);
    items[next].focus();
  });
})();

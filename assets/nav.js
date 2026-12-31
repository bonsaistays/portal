/* Shared public-site header. Guest pages and partner pages each keep their own tab set. */
(function () {
  var GUEST_TABS = [
    { href: '/guests/properties.html', label: 'Properties', match: [/^\/guests\/properties/, /^\/guests\/property/, /^\/guests\/markets\//, /^\/guests\/book/] },
    { href: '/guests/experiences.html', label: 'Experiences', match: [/^\/guests\/experiences/] },
    { href: '/guests/collections.html', label: 'Collections', match: [/^\/guests\/collections/] },
    { href: '/guests/shop.html', label: 'Shop', match: [/^\/guests\/shop/, /^\/guests\/order/] },
    { href: '/guests/loyalty.html', label: 'Bon Voyage', match: [/^\/guests\/loyalty/] },
    { href: '/guests/referral.html', label: 'Refer a Friend', match: [/^\/guests\/referral/] },
    { href: '/guests/about.html', label: 'About', match: [/^\/guests\/about/] }
  ];

  var PARTNER_TABS = [
    { href: '/partners/index.html', label: 'Overview', match: [/^\/partners\/?$/, /^\/partners\/index/] },
    { href: '/partners/services.html', label: 'Services', match: [/^\/partners\/services/, /^\/partners\/for-businesses/] },
    { href: '/partners/list-your-property.html', label: 'List Your Property', match: [/^\/partners\/list-your-property/] },
    { href: '/partners/about.html', label: 'About', match: [/^\/partners\/about/] },
    { href: '/partners/shop.html', label: 'Shop', match: [/^\/partners\/shop/] },
    { href: '/partners/quote.html', label: 'Get a Quote', match: [/^\/partners\/quote/] },
    { href: '/contact.html', label: 'Contact', match: [/^\/contact/] },
    { href: '/partners/referral.html', label: 'Refer & Earn', match: [/^\/partners\/referral/] }
  ];

  var COMPANY_TABS = [
    { href: '/guests/index.html', label: 'For Guests', match: [/^\/guests(\/|$)/] },
    { href: '/partners/index.html', label: 'For Partners', match: [/^\/partners(\/|$)/] },
    { href: '/guests/about.html', label: 'About', match: [/^\/guests\/about/, /^\/careers/] },
    { href: '/contact.html', label: 'Contact', match: [/^\/contact/, /^\/book-a-call/] }
  ];

  function pathNow() {
    var p = location.pathname || '/';
    if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
    return p;
  }

  function isCurrent(tab) {
    var p = pathNow();
    return tab.match.some(function (re) { return re.test(p); });
  }

  function isShopPage() {
    return /\/(guests|partners)\/shop(\.html)?$/.test(pathNow());
  }

  function sectionNow() {
    var p = pathNow();
    if (p === '/' || p === '/index.html' || p === '/index') return 'home';
    if (/^\/partners(\/|$)/.test(p)) return 'partner';
    if (/^\/guests(\/|$)/.test(p)) return 'guest';
    return 'company';
  }

  function tabsFor(section) {
    if (section === 'partner') return PARTNER_TABS;
    if (section === 'guest') return GUEST_TABS;
    return COMPANY_TABS;
  }

  function ctaHTML(section) {
    var cart = isShopPage()
      ? '<button class="cart-btn" type="button" onclick="openCart()">Cart <span class="cart-count hidden" id="navCartCount">0</span></button>'
      : '';

    if (section === 'partner') {
      return (
        '<div class="nav-cta">' +
          cart +
          '<div class="nav-login">' +
            '<button type="button" class="btn btn-outline nav-login-toggle" aria-expanded="false" aria-haspopup="true">Log In</button>' +
            '<div class="nav-login-menu" aria-label="Log in options">' +
              '<a href="https://housekeeping-hub.vercel.app/login" target="_blank" rel="noopener noreferrer">Housekeeping &amp; Ops Portal<span>Cleaning schedules, turnover photos &amp; tasks</span></a>' +
              '<a href="/owner/login.html">Owner Portal<span>Property details, calendar &amp; stays</span></a>' +
            '</div>' +
          '</div>' +
          '<a href="/guests/index.html" class="btn btn-outline" style="padding:10px 18px;font-size:0.82rem;">For Guests</a>' +
          '<a href="/partners/quote.html" class="btn btn-gold" style="padding:10px 18px;font-size:0.82rem;">Get Started</a>' +
        '</div>'
      );
    }

    if (section === 'guest') {
      return (
        '<div class="nav-cta">' +
          cart +
          '<a href="/app/" class="btn btn-primary" style="padding:10px 18px;font-size:0.82rem;">Member Login</a>' +
          '<a href="/partners/index.html" class="btn btn-outline" style="padding:10px 18px;font-size:0.82rem;">For Partners</a>' +
        '</div>'
      );
    }

    return (
      '<div class="nav-cta">' +
        '<a href="/guests/properties.html" class="btn btn-outline" style="padding:10px 18px;font-size:0.82rem;">Browse Stays</a>' +
        '<a href="/partners/index.html" class="btn btn-primary" style="padding:10px 18px;font-size:0.82rem;">Partner with Us</a>' +
      '</div>'
    );
  }

  function headerHTML() {
    var section = sectionNow();
    var links = tabsFor(section).map(function (tab) {
      var current = isCurrent(tab) ? ' aria-current="page"' : '';
      return '<li><a href="' + tab.href + '"' + current + '>' + tab.label + '</a></li>';
    }).join('');

    var badge = section === 'partner'
      ? '<span class="nav-badge partner">Partners</span>'
      : section === 'guest'
        ? '<span class="nav-badge guest">Guests</span>'
        : '';

    return (
      '<div class="nav-inner">' +
        '<a href="/" class="nav-logo">' +
          '<img src="/PhotosLogos/Logo White.png" alt="Bonsai Stays" style="height:52px;width:auto;display:block;" />' +
          badge +
        '</a>' +
        '<ul class="nav-links">' + links + '</ul>' +
        ctaHTML(section) +
        '<button class="nav-hamburger" type="button" aria-label="Open menu" aria-expanded="false">' +
          '<span></span><span></span><span></span>' +
        '</button>' +
      '</div>'
    );
  }

  function ensureHeader() {
    var path = pathNow();
    if (/^\/portal(\/|$)/.test(path) || /^\/admin(\/|$)/.test(path) || /^\/owner(\/|$)/.test(path) || /^\/app(\/|$)/.test(path)) {
      return;
    }
    if (sectionNow() === 'home') {
      var existing = document.querySelector('nav.nav');
      if (existing) existing.remove();
      return;
    }

    var nav = document.querySelector('nav.nav');
    if (!nav) {
      nav = document.createElement('nav');
      nav.className = 'nav';
      nav.id = 'mainNav';
      var bookNav = document.querySelector('nav.book-nav');
      if (bookNav) bookNav.replaceWith(nav);
      else document.body.insertBefore(nav, document.body.firstChild);
    }
    nav.id = nav.id || 'mainNav';
    nav.setAttribute('aria-label', 'Primary');
    nav.innerHTML = headerHTML();
  }

  if (document.body) ensureHeader();
  else document.addEventListener('DOMContentLoaded', ensureHeader);
})();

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

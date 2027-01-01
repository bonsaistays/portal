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
    { href: '/partners/services.html', label: 'Services', match: [/^\/partners\/services/, /^\/partners\/for-businesses/] },
    { href: '/partners/list-your-property.html', label: 'List Your Property', match: [/^\/partners\/list-your-property/] },
    { href: '/partners/shop.html', label: 'Shop', match: [/^\/partners\/shop/] },
    { href: '/contact.html?side=partner', label: 'Contact', match: [/^\/contact/] },
    { href: '/partners/about.html', label: 'About', match: [/^\/partners\/about/] },
    { href: '/partners/referral.html', label: 'Refer & Earn', match: [/^\/partners\/referral/] }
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

  function requestedSide() {
    var side = '';
    try { side = new URLSearchParams(location.search).get('side') || ''; } catch (e) { side = ''; }
    side = side.toLowerCase();
    if (side === 'partner' || side === 'partners') return 'partner';
    if (side === 'guest' || side === 'guests') return 'guest';
    return '';
  }

  function sectionNow() {
    var p = pathNow();
    if (p === '/' || p === '/index.html' || p === '/index') return 'home';
    if (/^\/partners(\/|$)/.test(p)) return 'partner';
    if (/^\/guests(\/|$)/.test(p)) return 'guest';
    // Shared pages such as contact, careers, book-a-call, and 404 follow ?side=,
    // otherwise the guest header.
    return requestedSide() || 'guest';
  }

  function tabsFor(section) {
    if (section === 'partner') return PARTNER_TABS;
    return GUEST_TABS;
  }

  function shopMoreLabels(section) {
    if (!isShopPage()) return [];
    return section === 'partner' ? ['Refer & Earn'] : ['Bon Voyage', 'Refer a Friend'];
  }

  function tabLink(tab) {
    var current = isCurrent(tab) ? ' aria-current="page"' : '';
    return '<a href="' + tab.href + '"' + current + '>' + tab.label + '</a>';
  }

  function cartButtonHTML() {
    return (
      '<button class="cart-btn cart-btn-icon" type="button" onclick="openCart()" aria-label="Open cart">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8h12l-1 12H7L6 8z"/><path d="M9 8V7a3 3 0 0 1 6 0v1"/></svg>' +
        '<span class="cart-count hidden" id="navCartCount">0</span>' +
      '</button>'
    );
  }

  function ctaHTML(section) {
    var cart = isShopPage() ? cartButtonHTML() : '';

    if (section === 'partner') {
      return (
        '<div class="nav-cta">' +
          '<div class="nav-login">' +
            '<button type="button" class="btn btn-outline nav-login-toggle" aria-expanded="false" aria-haspopup="true">Log In</button>' +
            '<div class="nav-login-menu" aria-label="Log in options">' +
              '<a class="login-photo-card login-photo-hk" href="https://housekeeping-hub.vercel.app/login" target="_blank" rel="noopener noreferrer">Housekeeping &amp; Ops Portal<span>Cleaning schedules, turnover photos &amp; tasks</span></a>' +
              '<a class="login-photo-card login-photo-owner" href="/owner/login.html">Owner Portal<span>Property details, calendar &amp; stays</span></a>' +
            '</div>' +
          '</div>' +
          '<a href="/guests/index.html" class="btn btn-outline" style="padding:8px 12px;font-size:0.78rem;">For Guests</a>' +
          cart +
        '</div>'
      );
    }

    return (
      '<div class="nav-cta">' +
        '<a href="/app/" class="btn btn-primary" style="padding:8px 12px;font-size:0.78rem;">Member Login</a>' +
        '<a href="/partners/index.html" class="btn btn-outline" style="padding:8px 12px;font-size:0.78rem;">For Partners</a>' +
        cart +
      '</div>'
    );
  }

  function linkListHTML(section) {
    var moreLabels = shopMoreLabels(section);
    var primary = [];
    var more = [];
    tabsFor(section).forEach(function (tab) {
      if (moreLabels.indexOf(tab.label) !== -1) more.push(tab);
      else primary.push(tab);
    });
    var links = primary.map(function (tab) {
      return '<li>' + tabLink(tab) + '</li>';
    }).join('');
    if (section === 'guest' || section === 'partner') {
      more.push({ href: '/affiliates.html', label: 'Affiliates', match: [/^\/affiliates(\.html)?$/] });
    }
    if (more.length) {
      var moreCurrent = more.some(isCurrent) ? ' aria-current="page"' : '';
      links +=
        '<li class="nav-more">' +
          '<button type="button" class="nav-more-toggle" aria-expanded="false" aria-haspopup="true"' + moreCurrent + '>More</button>' +
          '<div class="nav-more-menu" aria-label="More pages">' +
            more.map(tabLink).join('') +
          '</div>' +
        '</li>';
    }
    return links;
  }

  function headerHTML() {
    var section = sectionNow();
    var links = linkListHTML(section);

    var badge = section === 'partner'
      ? '<span class="nav-badge partner">Partners</span>'
      : '<span class="nav-badge guest">Guests</span>';
    var logoHref = section === 'partner' ? '/partners/index.html' : '/';

    return (
      '<div class="nav-inner">' +
        '<a href="' + logoHref + '" class="nav-logo">' +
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
    if (isShopPage()) document.body.classList.add('shop-page');
    fitHeader();
    window.addEventListener('resize', fitHeader);
    window.addEventListener('load', fitHeader);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitHeader);
    if (sectionNow() === 'guest' || sectionNow() === 'partner') addAffiliateFooterLink();
    loadAffiliateRef();
  }

  function addAffiliateFooterLink() {
    document.querySelectorAll('footer a[href="referral.html"], footer a[href="guests/referral.html"], footer a[href="/guests/referral.html"], footer a[href="../guests/referral.html"]').forEach(function (link) {
      var item = link.parentElement;
      if (!item || !item.parentElement) return;
      if (item.parentElement.querySelector('a[href="/affiliates.html"], a[href="affiliates.html"], a[href="../affiliates.html"]')) return;
      var li = document.createElement('li');
      var a = document.createElement('a');
      a.href = '/affiliates.html';
      a.textContent = 'Affiliates';
      li.appendChild(a);
      item.parentElement.insertBefore(li, item.nextSibling);
    });
  }

  function loadAffiliateRef() {
    if (document.querySelector('script[src="/assets/affiliate-ref.js"], script[src="../assets/affiliate-ref.js"], script[src="assets/affiliate-ref.js"]')) return;
    var script = document.createElement('script');
    script.src = '/assets/affiliate-ref.js';
    document.body.appendChild(script);
  }

  function visibleBox(el) {
    if (!el) return null;
    var style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return null;
    var rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return null;
    return rect;
  }

  function linkGroupBox(links) {
    var items = Array.prototype.filter.call(links.children, function (li) {
      return !li.classList.contains('nav-mobile-cta') && visibleBox(li);
    });
    if (!items.length) return null;
    var left = Infinity;
    var right = -Infinity;
    items.forEach(function (li) {
      var rect = li.getBoundingClientRect();
      if (rect.left < left) left = rect.left;
      if (rect.right > right) right = rect.right;
    });
    return { left: left, right: right };
  }

  function headerOverflows() {
    var cta = document.querySelector('nav.nav .nav-cta');
    var links = document.querySelector('nav.nav .nav-links');
    var logo = document.querySelector('nav.nav .nav-logo');
    if (window.innerWidth < 1024) return false;
    var ctaBox = visibleBox(cta);
    var logoBox = visibleBox(logo);
    var group = links ? linkGroupBox(links) : null;
    if (!ctaBox || !logoBox || !group) return false;
    var gap = ctaBox.left - group.right;
    var logoGap = group.left - logoBox.right;
    return ctaBox.right > window.innerWidth + 1 || gap < 12 || logoGap < 12;
  }

  function primaryCount() {
    var links = document.querySelector('nav.nav .nav-links');
    if (!links) return 0;
    return Array.prototype.filter.call(links.children, function (li) {
      return !li.classList.contains('nav-more') && !li.classList.contains('nav-mobile-cta');
    }).length;
  }

  function fitHeader() {
    var nav = document.querySelector('nav.nav');
    if (!nav || nav.classList.contains('nav-open')) return;
    var links = nav.querySelector('.nav-links');
    if (!links) return;
    if (document.fonts && document.fonts.status !== 'loaded') {
      document.fonts.ready.then(fitHeader);
      return;
    }
    links.innerHTML = linkListHTML(sectionNow());
    nav.classList.remove('nav-tight', 'nav-tighter');
    matchMoreType();
    if (window.innerWidth < 1024) return;
    if (!visibleBox(links) || !visibleBox(nav.querySelector('.nav-cta'))) return;
    if (!headerOverflows()) return;
    nav.classList.add('nav-tight');
    if (!headerOverflows()) return;
    nav.classList.add('nav-tighter');
    var guard = 0;
    while (headerOverflows() && primaryCount() > 4 && guard < 8) {
      guard += 1;
      if (!moveLastLinkToMore()) break;
      matchMoreType();
    }
  }

  function matchMoreType() {
    var link = document.querySelector('nav.nav .nav-links > li > a');
    var more = document.querySelector('nav.nav .nav-more-toggle');
    if (!link || !more) return;
    var style = getComputedStyle(link);
    more.style.fontSize = style.fontSize;
    more.style.fontWeight = style.fontWeight;
  }

  function moveLastLinkToMore() {
    var links = document.querySelector('nav.nav .nav-links');
    if (!links) return false;
    var items = Array.prototype.filter.call(links.children, function (li) {
      return !li.classList.contains('nav-more') && !li.classList.contains('nav-mobile-cta');
    });
    if (items.length <= 4) return false;
    var last = items[items.length - 1];
    var more = links.querySelector('.nav-more');
    if (!more) {
      more = document.createElement('li');
      more.className = 'nav-more';
      more.innerHTML = '<button type="button" class="nav-more-toggle" aria-expanded="false" aria-haspopup="true">More</button><div class="nav-more-menu" aria-label="More pages"></div>';
      links.appendChild(more);
    }
    var menu = more.querySelector('.nav-more-menu');
    var link = last.querySelector('a');
    if (!link || !menu) return false;
    menu.insertBefore(link, menu.firstChild);
    last.remove();
    if (link.getAttribute('aria-current') === 'page') {
      more.querySelector('.nav-more-toggle').setAttribute('aria-current', 'page');
    }
    return true;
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
  document.addEventListener('click', function (e) {
    var toggle = e.target.closest && e.target.closest('.nav-more-toggle');
    var more = document.querySelector('.nav-more');
    if (!more) return;
    if (toggle) {
      var open = !more.classList.contains('open');
      more.classList.toggle('open', open);
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      e.stopPropagation();
      return;
    }
    if (!(e.target.closest && e.target.closest('.nav-more-menu'))) {
      more.classList.remove('open');
      var btn = more.querySelector('.nav-more-toggle');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var more = document.querySelector('.nav-more.open');
    if (!more) return;
    more.classList.remove('open');
    var btn = more.querySelector('.nav-more-toggle');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  });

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

/* In-house website chat. */
(function () {
  var path = location.pathname || '/';
  if (/^\/portal\/guest(\/|$)/.test(path)) {
    // Guest stay page is public and should show the same widget.
  } else if (/^\/(portal|admin|owner|app)(\/|$)/.test(path)) {
    return;
  }
  if (document.querySelector('script[data-bonsai-chat]')) return;
  var s = document.createElement('script');
  s.src = '/assets/chat-widget.js';
  s.defer = true;
  s.setAttribute('data-bonsai-chat', '1');
  document.body.appendChild(s);
})();

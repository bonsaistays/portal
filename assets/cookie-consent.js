(function () {
  var KEY = 'bonsai_analytics_consent';
  var GA_ID = 'G-224V29ZJPD';
  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag !== 'function') {
    window.gtag = function () {};
  }

  function loadAnalytics() {
    if (window.__bonsaiAnalyticsLoaded) return;
    window.__bonsaiAnalyticsLoaded = true;
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', GA_ID);
    var script = document.createElement('script');
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + GA_ID;
    document.head.appendChild(script);
  }

  function choice() {
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  }

  function save(value) {
    try { localStorage.setItem(KEY, value); } catch (e) {}
  }

  function hideBanner() {
    var banner = document.getElementById('cookie-notice');
    if (banner) banner.remove();
  }

  function showBanner() {
    if (document.getElementById('cookie-notice')) return;
    var banner = document.createElement('div');
    banner.id = 'cookie-notice';
    banner.className = 'cookie-notice';
    banner.setAttribute('role', 'dialog');
    banner.setAttribute('aria-label', 'Cookie notice');
    banner.innerHTML = '<p>We use Google Analytics to understand how the site is used. Analytics cookies load only if you accept. <a href="/privacy.html">Privacy Policy</a></p><div class="cookie-notice-actions"><button type="button" class="btn btn-outline" data-cookie="declined">Decline</button><button type="button" class="btn btn-primary" data-cookie="accepted">Accept</button></div>';
    banner.addEventListener('click', function (event) {
      var button = event.target.closest('button[data-cookie]');
      if (!button) return;
      var value = button.getAttribute('data-cookie');
      save(value);
      hideBanner();
      if (value === 'accepted') loadAnalytics();
    });
    document.body.appendChild(banner);
  }

  var saved = choice();
  if (saved === 'accepted') loadAnalytics();
  if (saved !== 'accepted' && saved !== 'declined') {
    if (document.body) showBanner();
    else document.addEventListener('DOMContentLoaded', showBanner);
  }
})();

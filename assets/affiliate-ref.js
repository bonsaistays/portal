/* Stores ?ref=CODE for 30 days and pre-fills affiliate code fields.
   BONSAI- codes belong to the separate $50 refer-a-friend program and are ignored. */
(function () {
  var KEY = 'bonsai_affiliate_ref';
  var MAX_AGE = 30 * 24 * 60 * 60 * 1000;

  function normalize(value) {
    return String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  function read() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return '';
      var saved = JSON.parse(raw);
      if (!saved || !saved.code || Date.now() - Number(saved.at) > MAX_AGE) {
        localStorage.removeItem(KEY);
        return '';
      }
      return normalize(saved.code);
    } catch (e) {
      return '';
    }
  }

  function save(code) {
    var clean = normalize(code);
    if (!clean || /^BONSAI/.test(clean)) return;
    try { localStorage.setItem(KEY, JSON.stringify({ code: clean, at: Date.now() })); } catch (e) {}
    try { document.cookie = 'bonsai_affiliate_ref=' + encodeURIComponent(clean) + '; path=/; max-age=' + (30 * 24 * 60 * 60) + '; SameSite=Lax'; } catch (e) {}
  }

  try {
    var params = new URLSearchParams(location.search);
    if (params.get('ref')) save(params.get('ref'));
  } catch (e) {}

  function fill() {
    var code = read();
    if (!code) return;
    document.querySelectorAll('[data-affiliate-code]').forEach(function (input) {
      if (!input.value) input.value = code;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fill);
  else fill();

  window.BonsaiAffiliateRef = { read: read, save: save };
})();

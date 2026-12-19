// Saves marketing-site enquiry forms to the same Supabase table as quote requests
// (quote_leads, type "request") so they appear in the portal Applications / Inbox.
// Usage: add data-lead-form="<request type>" (and optional data-lead-response="24 hours")
// to the element wrapping the fields and its submit button.
(function () {
  var SB_URL = 'https://zmbhpebiiyqdfqznruwz.supabase.co';
  var SB_KEY = 'sb_publishable_tfSbR6IES8P_NcseHImJ7w_NzeQRLUA';
  var client = null;

  function getClient() {
    if (!client && window.supabase) client = window.supabase.createClient(SB_URL, SB_KEY);
    return client;
  }

  function labelOf(group) {
    var l = group.querySelector('label');
    return l ? l.textContent.replace(/\(optional\)/i, '').replace(/\s+/g, ' ').trim() : '';
  }

  function readFields(card) {
    var out = [];
    card.querySelectorAll('.form-group').forEach(function (g) {
      var ctl = g.querySelector('input, select, textarea');
      var value = '';
      if (ctl) value = (ctl.value || '').trim();
      else {
        var sel = g.querySelector('.inquiry-type.selected .inquiry-type-label');
        if (sel) value = sel.textContent.trim();
      }
      out.push({ label: labelOf(g), value: value, ctl: ctl });
    });
    return out;
  }

  function showMessage(card, text) {
    var box = card.querySelector('.lead-msg');
    if (!box) {
      box = document.createElement('p');
      box.className = 'lead-msg';
      box.setAttribute('role', 'alert');
      box.style.cssText = 'text-align:center;margin-top:12px;font-size:0.85rem;color:#B42318;line-height:1.5;';
      var btn = card.querySelector('button.btn');
      btn.parentNode.insertBefore(box, btn.nextSibling);
    }
    box.textContent = text;
  }

  function showThanks(card, firstName) {
    var response = card.getAttribute('data-lead-response') || '24 hours';
    var wrap = document.createElement('div');
    wrap.style.cssText = 'text-align:center;padding:48px 16px;';
    var icon = document.createElement('div');
    icon.style.cssText = 'font-size:2.4rem;margin-bottom:12px;';
    icon.textContent = '✅';
    var h = document.createElement('h3');
    h.style.marginBottom = '8px';
    h.textContent = firstName ? 'Thank you, ' + firstName + '!' : 'Thank you!';
    var p = document.createElement('p');
    p.textContent = "We've received your message and will be in touch within " + response + '.';
    wrap.appendChild(icon);
    wrap.appendChild(h);
    wrap.appendChild(p);
    card.innerHTML = '';
    card.appendChild(wrap);
  }

  async function submit(card, btn) {
    var fields = readFields(card);
    var first = '', last = '', email = '', phone = '', company = '', notes = '', details = [];
    var emailCtl = null, firstCtl = null;

    fields.forEach(function (f) {
      var l = f.label.toLowerCase();
      if (/^first name/.test(l)) { first = f.value; firstCtl = f.ctl; }
      else if (/^last name/.test(l)) last = f.value;
      else if (/email/.test(l)) { email = f.value; emailCtl = f.ctl; }
      else if (/phone/.test(l)) phone = f.value;
      else if (/company|organi[sz]ation|property name/.test(l)) company = f.value;
      else if (/^message$|anything else|special requests/.test(l)) notes = f.value;
      else if (f.value) details.push(f.label.replace(/\?$/, '') + ': ' + f.value);
    });

    if (!first) { showMessage(card, 'Please enter your first name.'); if (firstCtl) firstCtl.focus(); return; }
    if (!email || email.indexOf('@') < 1) { showMessage(card, 'Please enter a valid email address.'); if (emailCtl) emailCtl.focus(); return; }

    var trap = card.querySelector('input[name="website"]');
    if (trap && trap.value) { showThanks(card, first); return; }

    var sb = getClient();
    if (!sb) { showMessage(card, 'Something went wrong. Please email us at info@bonsaistays.com.'); return; }

    var original = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Sending…';

    var payload = {
      type: 'request',
      request_type: card.getAttribute('data-lead-form'),
      name: (first + ' ' + last).trim(),
      email: email,
      phone: phone || null,
      property_name: company || null,
      property_details: details.join('\n') || null,
      notes: notes || null
    };

    // Portal copy (quote_leads) and email copy (Netlify Forms notification) are sent
    // independently; the lead counts as received if either one works.
    var saveToPortal = sb.from('quote_leads').insert(payload).then(function (res) { return !res.error; });
    var emailBody = new URLSearchParams({
      'form-name': 'bonsai-lead',
      subject: 'New website enquiry: ' + payload.request_type + ' — ' + payload.name,
      request_type: payload.request_type,
      name: payload.name,
      email: payload.email,
      phone: payload.phone || '',
      company: payload.property_name || '',
      details: payload.property_details || '',
      notes: payload.notes || ''
    });
    var sendEmail = fetch('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: emailBody.toString()
    }).then(function (r) { return r.ok; });

    var results = await Promise.allSettled([saveToPortal, sendEmail]);
    var ok = results.some(function (r) { return r.status === 'fulfilled' && r.value === true; });

    if (ok) {
      showThanks(card, first);
    } else {
      btn.disabled = false;
      btn.textContent = original;
      showMessage(card, "Sorry, that didn't send. Please try again or email info@bonsaistays.com.");
    }
  }

  document.querySelectorAll('[data-lead-form]').forEach(function (card) {
    var btn = card.querySelector('button.btn');
    if (!btn) return;
    var trap = document.createElement('input');
    trap.type = 'text';
    trap.name = 'website';
    trap.tabIndex = -1;
    trap.autocomplete = 'off';
    trap.setAttribute('aria-hidden', 'true');
    trap.style.cssText = 'position:absolute;left:-9999px;width:1px;height:1px;opacity:0;';
    card.appendChild(trap);
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      submit(card, btn);
    });
  });
})();

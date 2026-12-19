// Shared cart shipping UI for the guest shop AND the partner shop (so they always match).
// Adds a "Ship to" selector, a live shipping line, the free-shipping hint and the US taxes/duties
// notice to the cart footer, using the server's rules (/.netlify/functions/shipping-quote).
//
// Each shop calls, at the end of its renderCart():
//   ShopShipping.update({ cart: _cart, discountPercent: _discountPct || 0, merchandise: totalInDollars })
// and sends  country: ShopShipping.country()  when creating the checkout session.
(function () {
  var KEY = 'bonsai_ship_country';
  var NOTICE = "We don't charge US taxes or duties on orders shipped to the United States. You are responsible for any US taxes, duties and fees due when your order enters the country.";
  var state = { country: read(), args: null, timer: null, seq: 0 };

  function read() { try { return localStorage.getItem(KEY) === 'US' ? 'US' : 'CA'; } catch (e) { return 'CA'; } }
  function save(c) { try { localStorage.setItem(KEY, c); } catch (e) {} }
  var money = function (cents) { return '$' + (cents / 100).toFixed(2); };
  var $ = function (id) { return document.getElementById(id); };

  function mount() {
    if ($('shipBlock')) return true;
    var total = document.querySelector('#cartFooter .cart-total');
    if (!total) return false;

    var style = document.createElement('style');
    style.textContent =
      '.ship-block{margin:10px 0 14px;font-size:.86rem;color:#444}' +
      '.ship-pick{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px}' +
      '.ship-pick label{font-weight:600}' +
      '.ship-pick select{font:inherit;padding:7px 10px;border:1.5px solid #D9D3C7;border-radius:8px;background:#fff;color:#1C1C1A;cursor:pointer}' +
      '.ship-row{display:flex;justify-content:space-between;margin-bottom:6px}' +
      '.ship-row .ship-free{color:#16A34A;font-weight:700}' +
      '.ship-hint{font-size:.74rem;color:#2C4A1E;background:#EBF5EE;border-radius:8px;padding:7px 10px;margin-top:6px;text-align:center;line-height:1.45}' +
      '.ship-notice{font-size:.74rem;line-height:1.5;color:#8A5C0E;background:#FEF3E2;border:1px solid #E8CC8A;border-radius:8px;padding:9px 11px;margin-top:8px}';
    document.head.appendChild(style);

    var block = document.createElement('div');
    block.id = 'shipBlock';
    block.className = 'ship-block';
    block.innerHTML =
      '<div class="ship-pick"><label for="shipCountry">Ship to</label>' +
      '<select id="shipCountry"><option value="CA">Canada</option><option value="US">United States</option></select></div>' +
      '<div class="ship-row"><span>Shipping</span><span id="shipAmt">—</span></div>' +
      '<div class="ship-hint" id="shipHint" hidden></div>' +
      '<div class="ship-notice" id="shipNotice" hidden></div>';
    total.parentNode.insertBefore(block, total);

    var sel = $('shipCountry');
    sel.value = state.country;
    sel.addEventListener('change', function () {
      state.country = sel.value === 'US' ? 'US' : 'CA';
      save(state.country);
      if (state.args) refresh();
    });
    return true;
  }

  function setTotal(dollarsOrCents, isCents) {
    var el = $('cartTotal');
    if (el) el.textContent = '$' + (isCents ? dollarsOrCents / 100 : dollarsOrCents).toFixed(2);
  }

  function refresh() {
    var a = state.args;
    if (!a || !mount()) return;
    var seq = ++state.seq;
    $('shipCountry').value = state.country;
    $('shipAmt').textContent = 'Calculating…';
    $('shipAmt').className = '';
    $('shipHint').hidden = true;
    setTotal(a.merchandise, false);
    $('shipNotice').hidden = state.country !== 'US';
    if (state.country === 'US') $('shipNotice').textContent = NOTICE;

    clearTimeout(state.timer);
    state.timer = setTimeout(function () {
      fetch('/.netlify/functions/shipping-quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          country: state.country,
          discount_percent: a.discountPercent || 0,
          items: a.cart.map(function (i) { return { id: i.id, price: i.price, qty: i.qty }; })
        })
      })
        .then(function (r) { if (!r.ok) throw new Error('quote failed'); return r.json(); })
        .then(function (q) {
          if (seq !== state.seq) return; // a newer cart/country change superseded this one
          var amt = $('shipAmt'), hint = $('shipHint');
          if (q.free) { amt.textContent = 'Free'; amt.className = 'ship-free'; }
          else { amt.textContent = money(q.shipping_cents); amt.className = ''; }
          setTotal(q.merchandise_cents + q.shipping_cents, true);
          var where = q.country === 'US' ? 'the USA' : 'Canada';
          if (q.free && q.merchandise_cents >= q.free_over_cents) {
            hint.textContent = '🎉 You qualify for free shipping to ' + where + '!';
          } else if (!q.free) {
            hint.textContent = '🚚 Add ' + money(q.remaining_to_free_cents) + ' more for free shipping to ' + where + ' (orders over ' + money(q.free_over_cents) + ')';
          } else { hint.textContent = ''; }
          hint.hidden = !hint.textContent;
          if (q.notice) { $('shipNotice').textContent = q.notice; $('shipNotice').hidden = false; }
        })
        .catch(function () {
          if (seq !== state.seq) return;
          $('shipAmt').textContent = 'Calculated at checkout';
          $('shipHint').hidden = true;
        });
    }, 150);
  }

  window.ShopShipping = {
    update: function (args) { state.args = args; refresh(); },
    country: function () { return state.country; }
  };
})();

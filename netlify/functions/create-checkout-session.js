// Netlify Function — create-checkout-session.js
// Creates a Stripe Checkout Session for the guest and partner shops and returns the redirect URL.
// Shipping is calculated here (lib/shipping.js) from the weight of the cart, never trusted from the browser.
//
// Required environment variables in Netlify:
//   STRIPE_SECRET_KEY    →  your Stripe secret key (sk_live_... or sk_test_...)
//   SUPABASE_SERVICE_KEY →  to read product weights (falls back to a default weight if unavailable)

const ship = require('./lib/shipping');
const lib = require('./lib/orders');
const affiliateRules = require('./lib/affiliate');
const affiliateStore = require('./lib/affiliate-store');

const deps = {
  getStripe: () => require('stripe')(process.env.STRIPE_SECRET_KEY),
  getSupabase: () => lib.supabase(),
};

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  body: JSON.stringify(body),
});

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });

  let body;
  try { body = JSON.parse(event.body); } catch { return json(400, { error: 'Invalid JSON' }); }

  const { items, success_url, cancel_url } = body;
  const shop = body.shop === 'partner' ? 'partner' : 'guest';
  const country = ship.normCountry(body.country);
  // Partner shop discounts stay on the existing partner code path.
  // Guest shop ignores any client discount_percent and only applies a checked affiliate code.
  let discount_percent = shop === 'partner' ? Number(body.discount_percent) || 0 : 0;
  let affiliateRow = null;
  if (shop === 'guest' && body.affiliate_code) {
    try {
      affiliateRow = await affiliateStore.findActiveAffiliate(deps.getSupabase(), body.affiliate_code);
    } catch (e) {
      console.warn('affiliate lookup skipped:', e.message);
    }
    const choice = affiliateRules.chooseDiscount({
      baseCents: 10000,
      affiliatePercent: affiliateRow ? affiliateRules.AFFILIATE_PERCENT : 0,
      pointsCents: 0,
      couponPercent: 0,
    });
    if (choice.affiliateApplied) discount_percent = affiliateRules.AFFILIATE_PERCENT;
    else affiliateRow = null;
  }

  if (!items || items.length === 0) return json(400, { error: 'No items provided' });

  // Build line items — always use price_data so we can apply discounts
  const line_items = items.map((item) => {
    const nameSuffix = discount_percent > 0
      ? (affiliateRow ? ` (${discount_percent}% affiliate discount)` : ` (${discount_percent}% partner discount)`)
      : '';
    return {
      quantity: item.qty,
      price_data: {
        currency: 'cad',
        unit_amount: ship.unitCents(item.price, discount_percent),
        product_data: {
          name: item.name + nameSuffix,
          metadata: { product_id: String(item.product_id || '').slice(0, 200) },
        },
      },
    };
  });

  // Shipping from the cart's weight (same rules as the cart estimate)
  let weights = {};
  try {
    weights = await ship.loadWeights(deps.getSupabase(), items.map((i) => ({ id: i.product_id })));
  } catch (e) { console.warn('checkout weights:', e.message); }
  const shipQuote = ship.quote({
    country,
    items: items.map((i) => ({ id: i.product_id, price: i.price, qty: i.qty })),
    discountPercent: discount_percent,
    weights,
  });

  // Stripe swaps {CHECKOUT_SESSION_ID} for the real id, so the success page can look up the order.
  const successBase = success_url || 'https://bonsaistays.com/guests/shop.html?order=success';
  const successWithId = successBase + (successBase.includes('?') ? '&' : '?') + 'session_id={CHECKOUT_SESSION_ID}';

  const params = {
    mode: 'payment',
    line_items,
    success_url: successWithId,
    cancel_url: cancel_url || 'https://bonsaistays.com/guests/shop.html?order=cancelled',
    shipping_address_collection: { allowed_countries: [country] },
    shipping_options: [{
      shipping_rate_data: {
        type: 'fixed_amount',
        fixed_amount: { amount: shipQuote.shipping_cents, currency: 'cad' },
        display_name: shipQuote.shipping_cents
          ? `Shipping to ${shipQuote.country_name} (${shipQuote.tier})`
          : 'Free shipping',
      },
    }],
    phone_number_collection: { enabled: true },
    billing_address_collection: 'auto',
    payment_method_types: ['card'],
    metadata: {
      source: 'bonsai_shop',
      shop,
      discount_percent: String(discount_percent > 0 ? discount_percent : 0),
      affiliate_applied: affiliateRow ? '1' : '0',
      affiliate_id: affiliateRow ? affiliateRow.id : '',
      affiliate_code: affiliateRow ? affiliateRow.code : '',
      affiliate_net_cents: affiliateRow
        ? String(line_items.reduce((sum, item) => sum + item.price_data.unit_amount * item.quantity, 0))
        : '',
      ship_country: country,
      weight_kg: String(shipQuote.total_weight_kg),
    },
  };
  if (shipQuote.notice) {
    params.custom_text = { shipping_address: { message: shipQuote.notice }, submit: { message: shipQuote.notice } };
  }

  try {
    const session = await deps.getStripe().checkout.sessions.create(params);
    return json(200, { url: session.url });
  } catch (err) {
    console.error('Stripe error:', err.message);
    return json(500, { error: err.message });
  }
};

exports._deps = deps;

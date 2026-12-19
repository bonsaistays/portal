/**
 * Bonsai Stays — shipping estimate for the cart (guest + partner shops)
 * POST { country: 'CA'|'US', items: [{ id, price, qty }], discount_percent? }
 * → { shipping_cents, free, total_weight_kg, tier, remaining_to_free_cents, notice, ... }
 *
 * Uses the same rules (lib/shipping.js) as the real charge in create-checkout-session.
 */

const ship = require('./lib/shipping');
const lib = require('./lib/orders');

const H = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
};
const reply = (statusCode, body) => ({ statusCode, headers: H, body: JSON.stringify(body) });

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: H, body: '' };
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return reply(400, { error: 'Invalid JSON' }); }

  const items = Array.isArray(body.items) ? body.items.slice(0, 100) : [];
  if (!items.length) return reply(400, { error: 'No items' });

  let weights = {};
  try { weights = await ship.loadWeights(lib.supabase(), items); } catch (e) { console.warn('shipping-quote weights:', e.message); }

  return reply(200, ship.quote({
    country: body.country, items, discountPercent: Number(body.discount_percent) || 0, weights,
  }));
};

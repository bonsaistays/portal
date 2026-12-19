/**
 * Bonsai Stays — public order lookup (customer tracking page + checkout success page)
 *
 * GET ?token=<order public_token>   → safe order details for guests/order.html
 * GET ?session_id=<Stripe session>  → { token } once the webhook has saved the order
 *                                     (404 { pending:true } until then)
 *
 * Never returns the customer's email, phone or full street address.
 */

const lib = require('./lib/orders');

const H = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Cache-Control': 'no-store',
};
const reply = (statusCode, body) => ({ statusCode, headers: H, body: JSON.stringify(body) });

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: H, body: '' };
  if (event.httpMethod !== 'GET') return reply(405, { error: 'Method not allowed' });

  const { token, session_id } = event.queryStringParameters || {};
  if (!token && !session_id) return reply(400, { error: 'token or session_id required' });

  try {
    const sb = lib.supabase();
    let q = sb.from('orders').select('*, order_items(*)');
    q = token ? q.eq('public_token', String(token)) : q.eq('stripe_session_id', String(session_id));
    const { data, error } = await q.maybeSingle();
    if (error) throw error;
    if (!data) return reply(404, { pending: !token, error: 'Order not found' });

    if (!token) return reply(200, { token: data.public_token, order_number: data.order_number });
    return reply(200, { order: lib.publicOrder(data, data.order_items) });
  } catch (e) {
    console.error('order-status error:', e.message);
    return reply(500, { error: 'Could not load order' });
  }
};

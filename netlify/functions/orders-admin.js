/**
 * Bonsai Stays — orders admin API (used by portal/orders.html)
 *
 * GET  ?action=list
 * POST { action:'update', id, status?, carrier?, tracking_number?, tracking_url?, internal_notes? }
 * POST { action:'ship',   id, carrier, tracking_number, tracking_url?, notify? }   → marks shipped (+ emails customer)
 * POST { action:'resend_confirmation', id }
 *
 * Auth: Authorization: Bearer <supabase access token>; the user must be an admin
 * (app_metadata.role === 'admin' or listed in the ADMIN_EMAILS env var) — same rule as calendar-api.
 */

const lib = require('./lib/orders');

const H = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};
const reply = (statusCode, body) => ({ statusCode, headers: H, body: JSON.stringify(body) });

const STATUSES = ['paid', 'packed', 'shipped', 'delivered', 'cancelled', 'refunded'];

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: H, body: '' };
  if (!['GET', 'POST'].includes(event.httpMethod)) return reply(405, { error: 'Method not allowed' });

  const auth = event.headers.authorization || event.headers.Authorization || '';
  const jwt = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!jwt) return reply(401, { error: 'Missing auth token' });

  let sb;
  try { sb = lib.supabase(); } catch (e) { return reply(500, { error: 'Server not configured' }); }

  const { data: { user } = {}, error: authErr } = await sb.auth.getUser(jwt);
  if (authErr || !user) return reply(401, { error: 'Invalid token' });
  const adminEmails = (process.env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  const isAdmin = user.app_metadata?.role === 'admin' || adminEmails.includes((user.email || '').toLowerCase());
  if (!isAdmin) return reply(403, { error: 'Admins only' });

  let params;
  if (event.httpMethod === 'GET') params = event.queryStringParameters || {};
  else {
    try { params = JSON.parse(event.body || '{}'); } catch { return reply(400, { error: 'Invalid JSON' }); }
  }

  const load = async (id) => {
    const { data, error } = await sb.from('orders').select('*, order_items(*)').eq('id', id).maybeSingle();
    if (error) throw error;
    return data;
  };

  try {
    if (params.action === 'list') {
      const { data, error } = await sb.from('orders').select('*, order_items(*)')
        .order('created_at', { ascending: false }).limit(500);
      if (error) throw error;
      return reply(200, { orders: data });
    }

    if (!params.id) return reply(400, { error: 'id required' });
    const existing = await load(params.id);
    if (!existing) return reply(404, { error: 'Order not found' });

    if (params.action === 'update') {
      const patch = { updated_at: new Date().toISOString() };
      if (params.status !== undefined) {
        if (!STATUSES.includes(params.status)) return reply(400, { error: 'Invalid status' });
        patch.status = params.status;
        if (params.status === 'shipped' && !existing.shipped_at) patch.shipped_at = patch.updated_at;
        if (params.status === 'delivered' && !existing.delivered_at) patch.delivered_at = patch.updated_at;
      }
      for (const k of ['carrier', 'tracking_number', 'tracking_url', 'internal_notes']) {
        if (params[k] !== undefined) patch[k] = String(params[k] || '').trim() || null;
      }
      const { error } = await sb.from('orders').update(patch).eq('id', params.id);
      if (error) throw error;
      return reply(200, { order: await load(params.id) });
    }

    if (params.action === 'ship') {
      const carrier = String(params.carrier || '').trim();
      const number  = String(params.tracking_number || '').trim();
      if (!carrier || !number) return reply(400, { error: 'Carrier and tracking number are required' });
      const url = String(params.tracking_url || '').trim() || lib.buildTrackingUrl(carrier, number);
      const now = new Date().toISOString();
      const { error } = await sb.from('orders').update({
        status: 'shipped', carrier, tracking_number: number, tracking_url: url,
        shipped_at: existing.shipped_at || now, updated_at: now,
      }).eq('id', params.id);
      if (error) throw error;
      const order = await load(params.id);

      let emailed = false, emailError = null;
      if (params.notify !== false && order.customer_email) {
        try {
          const m = lib.shippedEmail(order, order.order_items);
          const r = await lib.sendEmail({ to: order.customer_email, ...m });
          emailed = !r.skipped;
          if (r.skipped) emailError = 'Email service is not configured yet';
        } catch (e) { emailError = e.message; }
      }
      return reply(200, { order, emailed, emailError });
    }

    if (params.action === 'resend_confirmation') {
      if (!existing.customer_email) return reply(400, { error: 'Order has no customer email' });
      const m = lib.customerConfirmationEmail(existing, existing.order_items);
      const r = await lib.sendEmail({ to: existing.customer_email, ...m });
      if (r.skipped) return reply(500, { error: 'Email service is not configured yet' });
      return reply(200, { ok: true });
    }

    return reply(400, { error: 'Unknown action' });
  } catch (e) {
    console.error('orders-admin error:', e.message);
    return reply(500, { error: e.message });
  }
};

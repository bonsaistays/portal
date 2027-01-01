/**
 * GET with Authorization: Bearer <guest access token>
 * Binds the signed-in email to an approved affiliate row, then returns that affiliate's own stats.
 */

const orders = require('./lib/orders');
const store = require('./lib/affiliate-store');

const H = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};
const reply = (statusCode, body) => ({ statusCode, headers: H, body: JSON.stringify(body) });

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: H, body: '' };
  if (event.httpMethod !== 'GET') return reply(405, { error: 'Method not allowed' });

  const auth = event.headers.authorization || event.headers.Authorization || '';
  const jwt = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!jwt) return reply(401, { error: 'Sign in required' });

  let sb;
  try { sb = orders.supabase(); }
  catch { return reply(503, { error: 'Dashboard is not available on this preview yet.' }); }

  const { data: { user } = {}, error } = await sb.auth.getUser(jwt);
  if (error || !user || !user.email) return reply(401, { error: 'Sign in required' });

  const email = user.email.toLowerCase();
  const found = await sb.from('affiliates').select('*').eq('email', email).maybeSingle();
  if (found.error) {
    if (store.missingTable(found.error)) return reply(503, { error: 'Dashboard is not available on this preview yet.' });
    return reply(500, { error: 'Could not load the affiliate account.' });
  }
  if (!found.data || found.data.status !== 'approved') {
    return reply(403, { error: 'No approved affiliate account for this email.' });
  }

  if (found.data.user_id !== user.id) {
    await sb.from('affiliates').update({ user_id: user.id }).eq('id', found.data.id);
  }

  await store.refreshEligibility(sb);

  const redemptions = await sb
    .from('affiliate_redemptions')
    .select('id, kind, status, reward_cents, net_cents, created_at, eligible_at')
    .eq('affiliate_id', found.data.id)
    .order('created_at', { ascending: false });
  if (redemptions.error) return reply(500, { error: 'Could not load rewards.' });

  const rows = redemptions.data || [];
  const sum = (status) => rows.filter((r) => r.status === status).reduce((n, r) => n + (r.reward_cents || 0), 0);

  return reply(200, {
    code: found.data.code,
    share_path: '/guests/properties.html?ref=' + encodeURIComponent(found.data.code),
    redemptions: rows.length,
    pending_cents: sum('pending'),
    approved_cents: sum('approved'),
    paid_cents: sum('paid'),
    rows,
  });
};

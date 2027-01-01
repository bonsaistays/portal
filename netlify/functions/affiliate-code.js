/**
 * POST { code } → { valid, code, percent }
 * Public check used by booking and the guest shop. Does not reveal affiliate details.
 */

const store = require('./lib/affiliate-store');
const orders = require('./lib/orders');
const affiliate = require('./lib/affiliate');

const H = { 'Content-Type': 'application/json' };
const reply = (statusCode, body) => ({ statusCode, headers: H, body: JSON.stringify(body) });

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });
  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch { return reply(400, { error: 'Invalid JSON' }); }

  const code = affiliate.normalizeCode(body.code);
  if (!code || affiliate.isReferralCode(body.code)) return reply(200, { valid: false });

  try {
    const sb = orders.supabase();
    const found = await store.findActiveAffiliate(sb, code);
    if (!found) return reply(200, { valid: false });
    return reply(200, { valid: true, code: found.code, percent: affiliate.AFFILIATE_PERCENT });
  } catch (e) {
    console.error('affiliate-code:', e.message);
    return reply(200, { valid: false });
  }
};

/**
 * Admin affiliate review.
 * GET  ?action=list
 * POST { action:'approve'|'deny', id }
 * POST { action:'approve-reward'|'mark-paid'|'void-reward', id }
 *
 * Auth matches orders-admin: Bearer token, app_metadata.role admin or ADMIN_EMAILS.
 */

const affiliate = require('./lib/affiliate');
const store = require('./lib/affiliate-store');
const orders = require('./lib/orders');


const H = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};
const reply = (statusCode, body) => ({ statusCode, headers: H, body: JSON.stringify(body) });

async function requireAdmin(event, sb) {
  const auth = event.headers.authorization || event.headers.Authorization || '';
  const jwt = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!jwt) return { error: reply(401, { error: 'Missing auth token' }) };
  const { data: { user } = {}, error } = await sb.auth.getUser(jwt);
  if (error || !user) return { error: reply(401, { error: 'Invalid token' }) };
  const adminEmails = (process.env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  const isAdmin = user.app_metadata?.role === 'admin' || adminEmails.includes((user.email || '').toLowerCase());
  if (!isAdmin) return { error: reply(403, { error: 'Admins only' }) };
  return { user };
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: H, body: '' };
  if (!['GET', 'POST'].includes(event.httpMethod)) return reply(405, { error: 'Method not allowed' });

  let sb;
  try { sb = orders.supabase(); }
  catch { return reply(503, { error: 'Server not configured' }); }

  const gate = await requireAdmin(event, sb);
  if (gate.error) return gate.error;

  let params = {};
  if (event.httpMethod === 'GET') params = event.queryStringParameters || {};
  else {
    try { params = JSON.parse(event.body || '{}'); }
    catch { return reply(400, { error: 'Invalid JSON' }); }
  }

  try {
    await store.refreshEligibility(sb);

    if ((params.action || 'list') === 'list') {
      const affiliates = await sb.from('affiliates').select('*').order('created_at', { ascending: false }).limit(300);
      if (affiliates.error) {
        if (store.missingTable(affiliates.error)) return reply(503, { error: 'Affiliate tables are not applied yet.' });
        throw affiliates.error;
      }
      const rewards = await sb.from('affiliate_redemptions').select('*, affiliates(first_name, last_name, email, code)').order('created_at', { ascending: false }).limit(500);
      if (rewards.error) throw rewards.error;
      return reply(200, { affiliates: affiliates.data || [], rewards: rewards.data || [] });
    }

    if (!params.id) return reply(400, { error: 'id required' });

    if (params.action === 'approve' || params.action === 'deny') {
      const current = await sb.from('affiliates').select('*').eq('id', params.id).maybeSingle();
      if (!current.data) return reply(404, { error: 'Application not found' });
      if (params.action === 'deny') {
        const updated = await sb.from('affiliates').update({ status: 'denied', reviewed_at: new Date().toISOString() }).eq('id', params.id).select().single();
        if (updated.error) throw updated.error;
        return reply(200, { affiliate: updated.data });
      }
      const code = current.data.code || await store.uniqueCode(sb, current.data.first_name, current.data.preferred_code);
      let userId = current.data.user_id;
      if (!userId) {
        const listed = await sb.auth.admin.listUsers({ page: 1, perPage: 200 });
        const match = ((listed.data && listed.data.users) || []).find((u) => (u.email || '').toLowerCase() === current.data.email);
        if (match) userId = match.id;
      }
      const updated = await sb.from('affiliates').update({
        status: 'approved',
        code,
        user_id: userId || null,
        reviewed_at: new Date().toISOString(),
      }).eq('id', params.id).select().single();
      if (updated.error) throw updated.error;
      // Approval emails stay off until AFFILIATE_APPROVAL_EMAILS=1.
      // When enabled, the message includes the reward-disclosure reminder.
      if (process.env.AFFILIATE_APPROVAL_EMAILS === '1' && updated.data.email) {
        try {
          const mail = store.approvalEmail(updated.data);
          await orders.sendEmail({ to: updated.data.email, ...mail });
        } catch (e) {
          console.error('affiliate approval email failed:', e.message);
        }
      }
      return reply(200, { affiliate: updated.data });
    }

    if (params.action === 'approve-reward' || params.action === 'mark-paid' || params.action === 'void-reward') {
      const current = await sb.from('affiliate_redemptions').select('*').eq('id', params.id).maybeSingle();
      if (!current.data) return reply(404, { error: 'Reward not found' });
      if (params.action === 'void-reward') {
        if (current.data.status === 'paid') return reply(400, { error: 'A paid reward cannot be voided here.' });
        const updated = await sb.from('affiliate_redemptions').update({ status: 'void' }).eq('id', params.id).select().single();
        if (updated.error) throw updated.error;
        return reply(200, { reward: updated.data });
      }
      if (params.action === 'approve-reward') {
        if (current.data.status !== 'pending') return reply(400, { error: 'Only a pending reward can be approved.' });
        if (!current.data.eligible_at) return reply(400, { error: 'This reward is not approvable until the stay completes or the order ships.' });
        const updated = await sb.from('affiliate_redemptions').update({ status: 'approved' }).eq('id', params.id).select().single();
        if (updated.error) throw updated.error;
        return reply(200, { reward: updated.data });
      }
      if (current.data.status !== 'approved') return reply(400, { error: 'Approve the reward before marking it paid.' });
      const updated = await sb.from('affiliate_redemptions').update({ status: 'paid' }).eq('id', params.id).select().single();
      if (updated.error) throw updated.error;
      return reply(200, { reward: updated.data });
    }

    return reply(400, { error: 'Unknown action' });
  } catch (e) {
    console.error('affiliate-admin:', e.message);
    return reply(500, { error: e.message });
  }
};

exports._affiliate = affiliate;

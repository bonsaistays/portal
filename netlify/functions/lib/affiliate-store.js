const affiliate = require('./affiliate');
const orders = require('./orders');

function missingTable(error) {
  const msg = String((error && error.message) || error || '');
  return /affiliates|affiliate_redemptions|schema cache|does not exist/i.test(msg);
}

async function findActiveAffiliate(sb, code) {
  const clean = affiliate.normalizeCode(code);
  if (!clean || affiliate.isReferralCode(code)) return null;
  const { data, error } = await sb
    .from('affiliates')
    .select('id, code, email, status')
    .eq('code', clean)
    .eq('status', 'approved')
    .maybeSingle();
  if (error) {
    if (missingTable(error)) return null;
    throw error;
  }
  return data || null;
}

async function uniqueCode(sb, firstName, preferred) {
  const wanted = affiliate.validPreferredCode(preferred);
  const base = wanted || affiliate.codeFromFirstName(firstName);
  for (let i = 0; i < 30; i++) {
    const code = i === 0 ? base : base + String(i + 1);
    const { data, error } = await sb.from('affiliates').select('id').eq('code', code).maybeSingle();
    if (error) throw error;
    if (!data) return code;
  }
  throw new Error('Could not allocate an affiliate code');
}

async function recordRedemption(sb, row) {
  const { error } = await sb.from('affiliate_redemptions').insert(row);
  if (error && error.code !== '23505') throw error;
}

async function recordPaidCheckout(sb, session) {
  const md = session.metadata || {};
  if (md.affiliate_applied !== '1' || !md.affiliate_id) return;
  const net = Number(md.affiliate_net_cents);
  if (!Number.isFinite(net) || net < 0) return;
  const kind = md.source === 'bonsai_booking' ? 'booking' : 'order';
  let orderId = null;
  if (kind === 'order') {
    const found = await sb.from('orders').select('id').eq('stripe_session_id', session.id).maybeSingle();
    if (found.error) throw found.error;
    orderId = found.data && found.data.id;
    if (!orderId) return;
  }
  await recordRedemption(sb, {
    affiliate_id: md.affiliate_id,
    kind,
    booking_id: kind === 'booking' ? md.booking_id : null,
    order_id: orderId,
    code: md.affiliate_code,
    net_cents: Math.round(net),
    reward_cents: affiliate.rewardCents(net),
    status: 'pending',
  });
}

async function refreshEligibility(sb) {
  const now = new Date().toISOString();
  const pending = await sb
    .from('affiliate_redemptions')
    .select('id, kind, booking_id, order_id, status, eligible_at')
    .eq('status', 'pending')
    .is('eligible_at', null);
  if (pending.error) throw pending.error;
  for (const row of pending.data || []) {
    if (row.kind === 'booking' && row.booking_id) {
      const booking = await sb.from('bookings').select('status, check_out').eq('id', row.booking_id).maybeSingle();
      const b = booking.data;
      if (!b) continue;
      const bookingStatus = String(b.status || '').toLowerCase();
      if (bookingStatus === 'cancelled' || bookingStatus === 'canceled') {
        await sb.from('affiliate_redemptions').update({ status: 'void' }).eq('id', row.id);
      } else if (
        bookingStatus === 'completed'
        || (b.check_out && b.check_out <= now && bookingStatus !== 'pending_payment' && bookingStatus !== 'inquiry')
      ) {
        await sb.from('affiliate_redemptions').update({ eligible_at: now }).eq('id', row.id);
      }
    }
    if (row.kind === 'order' && row.order_id) {
      // Shop checkouts are stored in public.orders by stripe-webhook.js.
      // public.purchases is booking add-ons and has no shipped or refunded status.
      const order = await sb.from('orders').select('status, shipped_at').eq('id', row.order_id).maybeSingle();
      const status = order.data && order.data.status;
      if (status === 'cancelled' || status === 'refunded') {
        await sb.from('affiliate_redemptions').update({ status: 'void' }).eq('id', row.id);
      } else if (status === 'shipped' || status === 'delivered' || (order.data && order.data.shipped_at)) {
        await sb.from('affiliate_redemptions').update({ eligible_at: now }).eq('id', row.id);
      }
    }
  }
}

function approvalEmail(affiliateRow) {
  const reminder = affiliate.DISCLOSURE_REMINDER;
  const text = [
    'Your Bonsai Stays affiliate application is approved.',
    'Your code is ' + affiliateRow.code + '.',
    '',
    reminder,
    '',
    'Affiliate Program Terms (DRAFT): https://bonsaistays.com/affiliate-terms.html',
  ].join('\n');
  return {
    subject: 'Your Bonsai Stays affiliate code',
    text,
    html: '<p>Your Bonsai Stays affiliate application is approved.</p><p>Your code is <strong>' + orders.esc(affiliateRow.code) + '</strong>.</p><p>' + orders.esc(reminder) + '</p><p><a href="https://bonsaistays.com/affiliate-terms.html">Affiliate Program Terms (DRAFT)</a></p>',
  };
}

async function notifyStaff(application) {
  const subject = 'New affiliate application: ' + application.first_name + ' ' + application.last_name;
  const text = [
    'A new affiliate application is waiting for review.',
    '',
    'Name: ' + application.first_name + ' ' + application.last_name,
    'Email: ' + application.email,
    'Phone: ' + (application.phone || '—'),
    'Website or handle: ' + (application.website || '—'),
    'Audience: ' + application.audience,
    'Preferred code: ' + (application.preferred_code || '—'),
    '',
    'Review it in the portal Affiliates page.',
  ].join('\n');
  return orders.sendEmail({
    to: orders.notifyAddress ? orders.notifyAddress() : 'info@bonsaistays.com',
    subject,
    text,
    html: '<pre style="font-family:Arial,sans-serif;white-space:pre-wrap;">' + orders.esc(text) + '</pre>',
    replyTo: application.email,
  });
}

module.exports = {
  missingTable,
  findActiveAffiliate,
  uniqueCode,
  recordPaidCheckout,
  refreshEligibility,
  notifyStaff,
  approvalEmail,
};

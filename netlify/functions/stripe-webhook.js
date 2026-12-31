/**
 * Bonsai Stays — Stripe webhook for shop orders and direct stay bookings
 * Endpoint: https://bonsaistays.com/.netlify/functions/stripe-webhook
 *
 * Stripe event to send: checkout.session.completed
 * (and checkout.session.async_payment_succeeded, if you ever enable delayed payment methods)
 *
 * On a paid shop checkout this saves the order + items, emails the customer a
 * confirmation, and emails the team an itemised alert.
 *
 * Required env vars:
 *   STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET (signing secret from the Stripe webhook page)
 *   SUPABASE_SERVICE_KEY, RESEND_API_KEY
 */

const lib = require('./lib/orders');
const { confirmPaidBooking } = require('./lib/booking-confirm');
const { enqueueGuestyPush, triggerGuestyPushBackground } = require('./lib/guesty-push');
const { createClient } = require('@supabase/supabase-js');
const affiliateStore = require('./lib/affiliate-store');

const deps = {
  stripe: null,
  getStripe() {
    if (!this.stripe) this.stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
    return this.stripe;
  },
  supabase: lib.supabase,
  sendEmail: lib.sendEmail,
};

const reply = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });

  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return reply(500, { error: 'STRIPE_WEBHOOK_SECRET is not set' });

  const sig = event.headers['stripe-signature'] || event.headers['Stripe-Signature'];
  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '');

  let evt;
  try {
    evt = deps.getStripe().webhooks.constructEvent(raw, sig, secret);
  } catch (e) {
    console.error('Webhook signature check failed:', e.message);
    return reply(400, { error: 'Invalid signature' });
  }

  if (evt.type !== 'checkout.session.completed' && evt.type !== 'checkout.session.async_payment_succeeded') {
    return reply(200, { ignored: evt.type });
  }

  const s = evt.data.object;

  // Direct stay bookings: confirm + queue Guesty push. Never fail the guest confirmation path.
  if (s.metadata && s.metadata.source === 'bonsai_booking') {
    if (s.payment_status !== 'paid') return reply(200, { ignored: 'not paid yet' });
    const bookingId = s.metadata.booking_id;
    if (!bookingId) return reply(200, { ignored: 'missing booking_id' });
    try {
      const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';
      const SB_KEY = process.env.SUPABASE_SERVICE_KEY;
      if (!SB_KEY) throw new Error('SUPABASE_SERVICE_KEY is not set');
      const sbHeaders = {
        apikey: SB_KEY,
        Authorization: `Bearer ${SB_KEY}`,
        'Content-Type': 'application/json',
      };
      const session = await deps.getStripe().checkout.sessions.retrieve(s.id);
      const { booking } = await confirmPaidBooking({
        sbUrl: SB_URL,
        sbHeaders,
        bookingId,
        session,
      });
      const propRes = await fetch(
        `${SB_URL}/rest/v1/properties?id=eq.${encodeURIComponent(booking.property_id)}&select=name,guesty_listing_id&limit=1`,
        { headers: sbHeaders },
      );
      const props = await propRes.json();
      const property = Array.isArray(props) ? props[0] : null;
      const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });
      await enqueueGuestyPush(sb, booking, property || {});
      await triggerGuestyPushBackground(bookingId);
      try { await affiliateStore.recordPaidCheckout(sb, session); }
      catch (e) { console.error('affiliate booking reward:', e.message); }
      return reply(200, { ok: true, booking: true });
    } catch (e) {
      console.error('stripe-webhook booking confirm error:', e.message);
      return reply(500, { error: e.message });
    }
  }

  // The same Stripe account also takes booking / add-on payments — only handle shop checkouts.
  if (!s.metadata || s.metadata.source !== 'bonsai_shop') return reply(200, { ignored: 'not a shop order' });
  if (s.payment_status !== 'paid') return reply(200, { ignored: 'not paid yet' });

  try {
    const session = await deps.getStripe().checkout.sessions.retrieve(s.id, {
      expand: ['line_items', 'line_items.data.price.product'],
    });
    const { order: orderRow, items } = lib.orderFromSession(session);
    const sb = deps.supabase();

    const ins = await sb.from('orders').insert(orderRow).select().single();
    if (ins.error) {
      if (ins.error.code === '23505') return reply(200, { duplicate: true }); // Stripe retried; already saved
      throw new Error('Saving order failed: ' + ins.error.message);
    }
    const order = ins.data;
    try { await affiliateStore.recordPaidCheckout(sb, session); }
    catch (e) { console.error('affiliate order reward:', e.message); }

    if (items.length) {
      const itemsIns = await sb.from('order_items').insert(items.map((i) => ({ ...i, order_id: order.id })));
      if (itemsIns.error) {
        await sb.from('orders').delete().eq('id', order.id); // let Stripe retry cleanly
        throw new Error('Saving order items failed: ' + itemsIns.error.message);
      }
    }

    // Emails never block or fail the order — it is already saved.
    const jobs = [];
    if (order.customer_email) {
      const c = lib.customerConfirmationEmail(order, items);
      jobs.push(deps.sendEmail({ to: order.customer_email, ...c }));
    }
    const o = lib.ownerNotificationEmail(order, items);
    jobs.push(deps.sendEmail({ to: lib.notifyAddress(), replyTo: order.customer_email || undefined, ...o }));
    const results = await Promise.allSettled(jobs);
    results.forEach((r) => { if (r.status === 'rejected') console.error('Order email failed:', r.reason && r.reason.message); });

    return reply(200, { ok: true, order_number: order.order_number });
  } catch (e) {
    console.error('stripe-webhook error:', e.message);
    return reply(500, { error: e.message });
  }
};

exports._deps = deps;

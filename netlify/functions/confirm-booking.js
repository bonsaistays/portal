/**
 * Bonsai Stays — Confirm Booking
 * POST { booking_id, session_id }
 *
 * Verifies the Stripe Checkout Session was paid, marks the booking as confirmed,
 * deducts any redeemed loyalty points, and sends the host an SMS notification.
 * Guesty reservation push is queued and never blocks this response.
 *
 * Required env vars:
 *   STRIPE_SECRET_KEY     — Stripe secret key
 *   SUPABASE_URL          — Supabase project URL
 *   SUPABASE_SERVICE_KEY  — Supabase service role key
 *   TWILIO_ACCOUNT_SID    — (optional) for host SMS notification
 *   TWILIO_AUTH_TOKEN     — (optional)
 *   TWILIO_FROM_NUMBER    — (optional)
 *   NOTIFY_PHONE_TO       — (optional) host's phone number
 */

const { confirmPaidBooking } = require('./lib/booking-confirm');
const { enqueueGuestyPush, triggerGuestyPushBackground } = require('./lib/guesty-push');
const { createClient } = require('@supabase/supabase-js');

function getStripe() {
  return require('stripe')(process.env.STRIPE_SECRET_KEY);
}

function adminClient(sbUrl, sbKey) {
  return createClient(sbUrl, sbKey, { auth: { persistSession: false } });
}

exports.handler = async (event) => {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
  };

  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  if (event.httpMethod !== 'POST')
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };

  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch { return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON' }) }; }

  const { booking_id, session_id } = body;

  if (!booking_id || !session_id)
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'booking_id and session_id are required' }) };

  const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';
  const SB_KEY = process.env.SUPABASE_SERVICE_KEY;

  if (!SB_KEY) return { statusCode: 500, headers, body: JSON.stringify({ error: 'Server configuration error' }) };

  const sbHeaders = {
    apikey:         SB_KEY,
    Authorization:  `Bearer ${SB_KEY}`,
    'Content-Type': 'application/json',
  };

  try {
    const session = await getStripe().checkout.sessions.retrieve(session_id);

    if (session.payment_status !== 'paid') {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Payment not completed', payment_status: session.payment_status }),
      };
    }

    if (session.metadata?.booking_id !== booking_id) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Session does not match booking' }) };
    }

    const { booking, alreadyConfirmed } = await confirmPaidBooking({
      sbUrl: SB_URL,
      sbHeaders,
      bookingId: booking_id,
      session,
    });

    const propRes = await fetch(
      `${SB_URL}/rest/v1/properties?id=eq.${encodeURIComponent(booking.property_id)}&select=name,guesty_listing_id&limit=1`,
      { headers: sbHeaders }
    );
    const props    = await propRes.json();
    const property = props[0] || {};
    const propName = property.name || booking.property_id;

    try {
      const sb = adminClient(SB_URL, SB_KEY);
      await enqueueGuestyPush(sb, booking, property);
      await triggerGuestyPushBackground(booking_id);
    } catch (pushErr) {
      console.warn('Guesty push queue skipped:', pushErr.message);
    }

    if (alreadyConfirmed) {
      return { statusCode: 200, headers, body: JSON.stringify({ confirmed: true, already_confirmed: true }) };
    }

    const TWILIO_SID   = process.env.TWILIO_ACCOUNT_SID;
    const TWILIO_TOKEN = process.env.TWILIO_AUTH_TOKEN;
    const TWILIO_FROM  = process.env.TWILIO_FROM_NUMBER;
    const NOTIFY_TO    = process.env.NOTIFY_PHONE_TO;

    if (TWILIO_SID && TWILIO_TOKEN && TWILIO_FROM && NOTIFY_TO && TWILIO_FROM !== 'PENDING') {
      const msgLines = [
        `✅ NEW CONFIRMED BOOKING — ${propName}`,
        `Guest: ${booking.guest_name}`,
        `Dates: ${booking.check_in?.split('T')[0]} → ${booking.check_out?.split('T')[0]}`,
        `Guests: ${booking.num_guests}`,
        `Contact: ${booking.guest_email}${booking.guest_phone ? ' · ' + booking.guest_phone : ''}`,
        booking.points_redeemed > 0 ? `Points redeemed: ${booking.points_redeemed}` : null,
        `Portal: https://bonsaistays.com/app/`,
      ].filter(Boolean).join('\n');

      await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_SID}/Messages.json`,
        {
          method:  'POST',
          headers: {
            Authorization:  'Basic ' + Buffer.from(`${TWILIO_SID}:${TWILIO_TOKEN}`).toString('base64'),
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({ To: NOTIFY_TO, From: TWILIO_FROM, Body: msgLines }).toString(),
        }
      ).catch(e => console.warn('SMS notification skipped:', e.message));
    }

    return { statusCode: 200, headers, body: JSON.stringify({ confirmed: true }) };

  } catch (e) {
    console.error('confirm-booking error:', e.message);
    const status = e.status === 404 ? 404 : 500;
    return { statusCode: status, headers, body: JSON.stringify({ error: e.message }) };
  }
};

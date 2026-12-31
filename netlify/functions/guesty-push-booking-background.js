/**
 * Background Guesty push for a paid portal booking.
 * Invoked after payment confirmation. Failures are persisted for retry.
 */

const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const { pushPaidBookingToGuesty } = require('./lib/guesty-push');
const { alertGuestyPushFailure } = require('./lib/guesty-push-alert');

const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';

function adminClient() {
  const key = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!key) return null;
  return createClient(SB_URL, key, { auth: { persistSession: false } });
}

function secretsEqual(provided, secret) {
  const a = Buffer.from(String(provided), 'utf8');
  const b = Buffer.from(String(secret), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

exports.handler = async (event) => {
  if (event.httpMethod && event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const secret = process.env.WEBHOOK_SECRET || process.env.GUESTY_PUSH_SECRET || '';
  const provided = event.headers?.['x-webhook-secret'] || event.headers?.['X-Webhook-Secret'] || '';
  if (!secret || !secretsEqual(provided, secret)) {
    return { statusCode: 401, body: JSON.stringify({ error: 'Unauthorized' }) };
  }

  let body = {};
  try { body = JSON.parse(event.body || '{}'); } catch { body = {}; }
  const bookingId = body.booking_id;
  if (!bookingId) return { statusCode: 400, body: JSON.stringify({ error: 'booking_id required' }) };

  const sb = adminClient();
  if (!sb) return { statusCode: 500, body: JSON.stringify({ error: 'Server configuration error' }) };

  try {
    const result = await pushPaidBookingToGuesty({
      sb,
      bookingId,
      alert: alertGuestyPushFailure,
    });
    console.log('guesty push', {
      booking_id: bookingId,
      skipped: Boolean(result.skipped),
      already: Boolean(result.already),
      pushed: Boolean(result.ok),
    });
    return { statusCode: 200, body: JSON.stringify({ ok: true, ...result, reservationId: result.reservationId || null }) };
  } catch (err) {
    console.error('guesty push failed', { booking_id: bookingId, error: err.message });
    return { statusCode: 200, body: JSON.stringify({ ok: false, error: 'push_failed' }) };
  }
};

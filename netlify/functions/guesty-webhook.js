/**
 * Bonsai Stays — Guesty Reservation Webhook (v2 / Svix)
 * Netlify function: /.netlify/functions/guesty-webhook
 *
 * Events: reservation.created.v2, reservation.updated.v2
 * Fail-closed when neither GUESTY_WEBHOOK_SECRET nor the DB secret exists.
 * Dedupes by svix-id, then fetches the full reservation and upserts
 * with the shared mapper. Does not log guest personal data.
 */

const { createClient } = require('@supabase/supabase-js');
const { verifySvixSignature, rawBodyFromEvent } = require('./lib/svix-verify');
const { fetchReservationForWebhook } = require('./lib/guesty-openapi');
const { upsertMappedReservation } = require('./lib/guesty-sync-run');
const { loadGuestyWebhookSecret } = require('./lib/guesty-webhook-secret');

const HANDLED = new Set(['reservation.created.v2', 'reservation.updated.v2']);

exports.handler = async (event) => {
  const headers = { 'Content-Type': 'application/json' };

  if (event.httpMethod === 'GET' || event.httpMethod === 'HEAD') {
    return { statusCode: 200, headers, body: JSON.stringify({ ok: true, service: 'bonsai-guesty-webhook' }) };
  }
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const webhookSecret = await loadGuestyWebhookSecret();
  if (!webhookSecret) {
    return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) };
  }

  const rawBody = rawBodyFromEvent(event);
  const verified = verifySvixSignature({
    secret: webhookSecret,
    rawBody,
    headers: event.headers || {},
  });
  if (!verified.ok) {
    return { statusCode: 401, headers, body: JSON.stringify({ error: 'Invalid signature' }) };
  }

  let payload;
  try {
    payload = JSON.parse(rawBody || '{}');
  } catch {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON' }) };
  }

  const eventType = payload.event || '';
  if (!HANDLED.has(eventType)) {
    return { statusCode: 200, headers, body: JSON.stringify({ skipped: 'unhandled event' }) };
  }

  const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';
  const SB_KEY = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!SB_KEY) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Missing SUPABASE_SERVICE_KEY' }) };
  }

  const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });

  const { error: dedupeErr } = await sb.from('guesty_webhook_events').insert({
    svix_id: verified.svixId,
    event_type: eventType,
  });
  if (dedupeErr) {
    const duplicate = dedupeErr.code === '23505' || /duplicate|unique/i.test(dedupeErr.message || '');
    if (duplicate) {
      return { statusCode: 200, headers, body: JSON.stringify({ ok: true, duplicate: true }) };
    }
    // Table may be missing until migration; still process the event.
    if (!/does not exist|schema cache|Could not find/i.test(dedupeErr.message || '')) {
      console.error('Webhook dedupe insert failed');
      return { statusCode: 500, headers, body: JSON.stringify({ error: 'Dedupe failed' }) };
    }
  }

  try {
    const reservation = await fetchReservationForWebhook(payload, { persistToken: true });
    if (!reservation) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Reservation not found' }) };
    }
    const result = await upsertMappedReservation(sb, reservation);
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        ok: true,
        action: result.action,
        matched: result.matched,
        cancellation: result.cancellation,
      }),
    };
  } catch (e) {
    console.error('Guesty webhook processing failed:', e.status || '');
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Webhook processing failed' }) };
  }
};

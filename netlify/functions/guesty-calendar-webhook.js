/**
 * Guesty calendar webhook — nightly price sync
 * Netlify function: /.netlify/functions/guesty-calendar-webhook
 *
 * Events: calendar.updated.v2, listing.calendar.updated
 * Re-fetches Guesty's listing calendar for the changed range and upserts
 * portal nightly prices. Does not register the Guesty subscription.
 *
 * Auth (fail closed):
 *   1. Svix signature when Guesty sends svix-* / webhook-* headers
 *      Secret: GUESTY_CALENDAR_WEBHOOK_SECRET, then GUESTY_WEBHOOK_SECRET
 *   2. Otherwise URL token: ?token=  matching GUESTY_CALENDAR_WEBHOOK_TOKEN
 */

const { rawBodyFromEvent } = require('./lib/svix-verify');
const { authorizeCalendarWebhook } = require('./lib/guesty-calendar-webhook-auth');
const { parseCalendarWebhook } = require('./lib/guesty-price');
const { runGuestyPriceSync } = require('./lib/guesty-price-sync');

const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';

function json(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

async function processCalendarWebhook(event, deps) {
  const authorize = deps?.authorize || authorizeCalendarWebhook;
  const sync = deps?.sync || runGuestyPriceSync;
  const createSb = deps?.createSb;

  if (event.httpMethod === 'GET' || event.httpMethod === 'HEAD') {
    return json(200, { ok: true, service: 'bonsai-guesty-calendar-webhook' });
  }
  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method not allowed' });
  }

  const rawBody = rawBodyFromEvent(event);
  const auth = await authorize(event, rawBody);
  if (!auth.ok) return json(401, { error: 'Unauthorized' });

  let payload;
  try {
    payload = JSON.parse(rawBody || '{}');
  } catch {
    return json(400, { error: 'Invalid JSON' });
  }

  const parsed = parseCalendarWebhook(payload);
  if (!parsed.handled) {
    return json(200, { skipped: 'unhandled event' });
  }
  if (!parsed.listingId) {
    return json(400, { error: 'listingId required' });
  }

  const SB_KEY = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!createSb && !SB_KEY) {
    return json(500, { error: 'Missing SUPABASE_SERVICE_KEY' });
  }

  const sb = createSb
    ? createSb()
    : require('@supabase/supabase-js').createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });

  if (auth.svixId) {
    const { error: dedupeErr } = await sb.from('guesty_webhook_events').insert({
      svix_id: auth.svixId,
      event_type: parsed.eventType,
    });
    if (dedupeErr) {
      const duplicate = dedupeErr.code === '23505' || /duplicate|unique/i.test(dedupeErr.message || '');
      if (duplicate) return json(200, { ok: true, duplicate: true });
      if (!/does not exist|schema cache|Could not find/i.test(dedupeErr.message || '')) {
        console.error('Calendar webhook dedupe insert failed');
        return json(500, { error: 'Dedupe failed' });
      }
    }
  }

  try {
    const result = await sync({
      listingId: parsed.listingId,
      startDate: parsed.startDate,
      endDate: parsed.endDate,
      autoMatch: false,
      persistToken: true,
      sb,
    });
    return json(200, {
      ok: true,
      listing_id: parsed.listingId,
      upserted: result.upserted,
      linked: result.linked,
    });
  } catch (e) {
    console.error('Guesty calendar webhook processing failed:', e.status || '');
    return json(500, { error: 'Webhook processing failed' });
  }
}

exports.handler = async (event) => processCalendarWebhook(event);
exports.processCalendarWebhook = processCalendarWebhook;

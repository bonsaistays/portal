/**
 * Admin-only Guesty price sync + calendar webhook registration.
 * Separate from the scheduled guesty-price-sync function, which has no public URL.
 *
 * Auth: Supabase JWT with admin role, or the service role key.
 * Never logs secrets.
 */

const { requireAdminOrService } = require('./lib/admin-auth');
const { runGuestyPriceSync } = require('./lib/guesty-price-sync');
const {
  ensureGuestyCalendarWebhook,
  publicWebhookStatus,
} = require('./lib/guesty-calendar-webhook-setup');

function corsHeaders() {
  return {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

async function runGoLiveSync() {
  let webhook;
  try {
    webhook = await ensureGuestyCalendarWebhook();
  } catch (e) {
    webhook = {
      created: false,
      existed: false,
      updated: false,
      stored_secret: false,
      webhook_id: null,
      error: 'webhook_ensure_failed',
      status: e.status || null,
    };
  }

  const sync = await runGuestyPriceSync({
    dryRun: false,
    persistToken: true,
    autoMatch: true,
  });

  return { webhook, sync };
}

exports.handler = async (event) => {
  const headers = corsHeaders();
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const auth = await requireAdminOrService(event);
  if (!auth.ok) return { ...auth.response, headers: { ...headers, ...(auth.response.headers || {}) } };

  try {
    const { webhook, sync } = await runGoLiveSync();
    console.log('guesty price sync now', {
      linked: sync.linked,
      listings_synced: sync.listings_synced,
      upserted: sync.upserted,
      skipped: (sync.skipped || []).length,
      failures: (sync.failures || []).length,
      unmatched: sync.unmatched.length,
      webhook_created: Boolean(webhook.created),
      webhook_existed: Boolean(webhook.existed),
      webhook_updated: Boolean(webhook.updated),
      webhook_skipped: Boolean(webhook.skipped),
      webhook_error: webhook.error || null,
    });
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        ok: true,
        partial: Boolean(sync.partial),
        linked: sync.linked,
        listings_synced: sync.listings_synced,
        dates_updated: sync.dates_updated,
        upserted: sync.upserted,
        skipped: sync.skipped,
        failures: sync.failures,
        listings: sync.listings,
        summary: sync.summary,
        unmatched: sync.unmatched,
        auto_matched: sync.auto_matched,
        webhook: publicWebhookStatus(webhook),
      }),
    };
  } catch (e) {
    console.error('Guesty price sync now failed:', e.status || '');
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Guesty price sync failed' }) };
  }
};

exports.runGoLiveSync = runGoLiveSync;

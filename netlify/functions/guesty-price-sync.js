/**
 * Guesty nightly price sync.
 * Scheduled daily in netlify.toml. Admin/service POST runs the same job now.
 * Also ensures the calendar webhook is registered and the signing secret is
 * stored in Supabase so the handler can verify deliveries without a redeploy.
 *
 * Reuses GUESTY_OPENAPI_CLIENT_ID / GUESTY_OPENAPI_CLIENT_SECRET.
 * Never logs secrets.
 */

const { requireAdminOrService } = require('./lib/admin-auth');
const { runGuestyPriceSync } = require('./lib/guesty-price-sync');
const {
  ensureGuestyCalendarWebhook,
  publicWebhookStatus,
} = require('./lib/guesty-calendar-webhook-setup');

function isScheduled(event) {
  if (!event) return true;
  if (event.httpMethod === 'POST' || event.httpMethod === 'GET') {
    const headers = event.headers || {};
    const scheduled = headers['x-netlify-scheduled']
      || headers['X-Netlify-Scheduled']
      || event.body?.includes?.('next_run');
    if (scheduled) return true;
  }
  if (!event.httpMethod) return true;
  return false;
}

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
  const scheduled = isScheduled(event || {});

  if (!scheduled) {
    if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };
    if (event.httpMethod !== 'POST') {
      return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
    }
    const auth = await requireAdminOrService(event);
    if (!auth.ok) return { ...auth.response, headers: { ...headers, ...(auth.response.headers || {}) } };
  }

  try {
    const { webhook, sync } = await runGoLiveSync();
    console.log('guesty price sync', {
      linked: sync.linked,
      upserted: sync.upserted,
      unmatched: sync.unmatched.length,
      auto_matched: sync.auto_matched.length,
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
        linked: sync.linked,
        listings_synced: sync.linked,
        dates_updated: sync.upserted,
        upserted: sync.upserted,
        unmatched: sync.unmatched,
        auto_matched: sync.auto_matched,
        webhook: publicWebhookStatus(webhook),
      }),
    };
  } catch (e) {
    console.error('Guesty price sync failed:', e.status || '');
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Guesty price sync failed' }) };
  }
};

exports.isScheduled = isScheduled;
exports.runGoLiveSync = runGoLiveSync;
exports.publicWebhookStatus = publicWebhookStatus;

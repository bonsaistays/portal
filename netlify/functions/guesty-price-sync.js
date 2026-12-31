/**
 * Daily Guesty -> portal nightly price safety re-sync.
 * Scheduled in netlify.toml. Also ensures the calendar webhook registration
 * so go-live can self-heal. Never logs secrets.
 */

const { runGuestyPriceSync } = require('./lib/guesty-price-sync');
const { ensureGuestyCalendarWebhook } = require('./lib/guesty-calendar-webhook-setup');

exports.handler = async () => {
  let webhook;
  try {
    webhook = await ensureGuestyCalendarWebhook();
  } catch (e) {
    webhook = { error: 'webhook_ensure_failed', status: e.status || null };
  }

  try {
    const result = await runGuestyPriceSync({
      dryRun: false,
      persistToken: true,
      autoMatch: true,
    });
    console.log('guesty price sync', {
      linked: result.linked,
      listings_synced: result.listings_synced,
      upserted: result.upserted,
      skipped: (result.skipped || []).length,
      failures: (result.failures || []).length,
      unmatched: result.unmatched.length,
      auto_matched: result.auto_matched.length,
      webhook_created: Boolean(webhook.created),
      webhook_existed: Boolean(webhook.existed),
      webhook_updated: Boolean(webhook.updated),
      webhook_skipped: Boolean(webhook.skipped),
      webhook_error: webhook.error || null,
    });
    return {
      statusCode: 200,
      body: JSON.stringify({
        ok: true,
        partial: Boolean(result.partial),
        linked: result.linked,
        listings_synced: result.listings_synced,
        upserted: result.upserted,
        skipped: result.skipped,
        failures: result.failures,
        summary: result.summary,
        unmatched: result.unmatched,
        auto_matched: result.auto_matched,
      }),
    };
  } catch (e) {
    console.error('Guesty price sync failed:', e.status || '');
    return { statusCode: 500, body: JSON.stringify({ error: 'Guesty price sync failed' }) };
  }
};

/**
 * Daily Guesty -> portal nightly price safety re-sync.
 * Scheduled in netlify.toml. Also accepts an admin/service POST for a manual run.
 *
 * Reuses GUESTY_OPENAPI_CLIENT_ID / GUESTY_OPENAPI_CLIENT_SECRET via the
 * shared Open API client. Never logs secrets.
 */

const { requireAdminOrService } = require('./lib/admin-auth');
const { runGuestyPriceSync } = require('./lib/guesty-price-sync');

function isScheduled(event) {
  if (!event) return true;
  if (event.httpMethod === 'POST' || event.httpMethod === 'GET') {
    const headers = event.headers || {};
    const scheduled = headers['x-netlify-scheduled']
      || headers['X-Netlify-Scheduled']
      || event.body?.includes?.('next_run');
    if (scheduled) return true;
  }
  // Netlify scheduled invocations may omit a normal HTTP method.
  if (!event.httpMethod) return true;
  return false;
}

exports.handler = async (event) => {
  const headers = { 'Content-Type': 'application/json' };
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
    const result = await runGuestyPriceSync({
      dryRun: false,
      persistToken: true,
      autoMatch: true,
    });
    console.log('guesty price sync', {
      linked: result.linked,
      upserted: result.upserted,
      unmatched: result.unmatched.length,
      auto_matched: result.auto_matched.length,
    });
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        ok: true,
        linked: result.linked,
        upserted: result.upserted,
        unmatched: result.unmatched,
        auto_matched: result.auto_matched,
      }),
    };
  } catch (e) {
    console.error('Guesty price sync failed:', e.status || '');
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Guesty price sync failed' }) };
  }
};

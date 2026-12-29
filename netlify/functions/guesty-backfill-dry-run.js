/**
 * Dry-run Guesty reservation backfill.
 * Admin or service-role only in production. Deploy previews may invoke it
 * without auth and still return counts only — no guest PII.
 * Does not write bookings. Does not persist the Open API token.
 */

const { requireAdminOrService } = require('./lib/admin-auth');
const { runGuestyReservationSync } = require('./lib/guesty-sync-run');

function isDeployPreview(event) {
  if (process.env.CONTEXT === 'deploy-preview') return true;
  const host = String(event.headers?.host || event.headers?.Host || event.headers?.['x-forwarded-host'] || '').toLowerCase();
  return host.includes('deploy-preview-') || /--stellar-biscotti-e0bd66\.netlify\.app$/.test(host);
}

exports.handler = async (event) => {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };

  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  if (event.httpMethod !== 'POST' && event.httpMethod !== 'GET') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  // Production stays admin/service only. Deploy previews may run the counts-only
  // dry run so reviewers can confirm Open API access without a service key.
  const preview = isDeployPreview(event);
  if (!preview) {
    const auth = await requireAdminOrService(event);
    if (!auth.ok) return { ...auth.response, headers: { ...headers, ...(auth.response.headers || {}) } };
  }

  try {
    const counts = await runGuestyReservationSync({ dryRun: true, persistToken: false });
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        ok: true,
        token_status: counts.token_status,
        reservations_fetched: counts.reservations_fetched,
        matched_existing: counts.matched_existing,
        would_be_new: counts.would_be_new,
        cancellations: counts.cancellations,
        skipped_protection: counts.skipped_protection,
        skipped: counts.skipped,
        skipped_incomplete: counts.skipped_incomplete,
        seam_flags: counts.seam_flags,
        fields_filled: counts.fields_filled,
      }),
    };
  } catch (e) {
    return {
      statusCode: e.status && e.status >= 400 ? e.status : 500,
      headers,
      body: JSON.stringify({
        ok: false,
        token_status: e.status || null,
        error: 'Dry run failed',
      }),
    };
  }
};

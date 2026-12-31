/**
 * Retry failed Guesty reservation pushes with backoff.
 * Scheduled in netlify.toml. Alerts admins after repeated failures.
 */

const { createClient } = require('@supabase/supabase-js');
const { pushPaidBookingToGuesty } = require('./lib/guesty-push');
const { alertGuestyPushFailure } = require('./lib/guesty-push-alert');

const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';

function adminClient() {
  const key = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!key) return null;
  return createClient(SB_URL, key, { auth: { persistSession: false } });
}

exports.handler = async () => {
  const sb = adminClient();
  if (!sb) return { statusCode: 500, body: JSON.stringify({ error: 'Server configuration error' }) };

  const nowIso = new Date().toISOString();
  const { data, error } = await sb
    .from('bookings')
    .select('id, guesty_push_status, guesty_push_next_retry_at, status')
    .eq('status', 'confirmed')
    .in('guesty_push_status', ['pending', 'failed', 'alerted', 'in_progress'])
    .limit(20);

  if (error) {
    console.error('guesty push retry load failed');
    return { statusCode: 500, body: JSON.stringify({ error: 'Could not load bookings' }) };
  }

  const due = (data || []).filter((row) => {
    if (!row.guesty_push_next_retry_at) return true;
    return row.guesty_push_next_retry_at <= nowIso;
  });

  const summary = { attempted: 0, pushed: 0, failed: 0, skipped: 0 };
  for (const row of due) {
    summary.attempted += 1;
    try {
      const result = await pushPaidBookingToGuesty({
        sb,
        bookingId: row.id,
        alert: alertGuestyPushFailure,
      });
      if (result.ok || result.already) summary.pushed += 1;
      else summary.skipped += 1;
    } catch {
      summary.failed += 1;
    }
  }

  console.log('guesty push retry', summary);
  return { statusCode: 200, body: JSON.stringify({ ok: true, ...summary }) };
};

/**
 * Load the Guesty webhook signing secret.
 * Prefers GUESTY_WEBHOOK_SECRET, then the service-role-only DB row.
 * Never logs the secret.
 */

const SECRET_PROVIDER = 'guesty_webhook_secret';
const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';

function serviceKey() {
  return process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
}

async function readDbSecret() {
  const key = serviceKey();
  if (!key) return null;
  try {
    const res = await fetch(
      `${SB_URL}/rest/v1/integration_tokens?provider=eq.${SECRET_PROVIDER}&select=access_token&limit=1`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` } },
    );
    if (!res.ok) return null;
    const rows = await res.json();
    const value = Array.isArray(rows) ? rows[0]?.access_token : null;
    return value ? String(value) : null;
  } catch {
    return null;
  }
}

async function loadGuestyWebhookSecret() {
  const envSecret = process.env.GUESTY_WEBHOOK_SECRET;
  if (envSecret) return envSecret;
  return readDbSecret();
}

module.exports = {
  SECRET_PROVIDER,
  loadGuestyWebhookSecret,
  readDbSecret,
};

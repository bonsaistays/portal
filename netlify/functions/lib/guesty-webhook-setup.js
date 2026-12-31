/**
 * Idempotent Guesty webhook subscription for the production guest portal.
 * Never logs the signing secret.
 */

const { guestyOpenApiRequest } = require('./guesty-openapi');
const { SECRET_PROVIDER } = require('./guesty-webhook-secret');

const WEBHOOK_URL = 'https://bonsaistays.com/.netlify/functions/guesty-webhook';
const WEBHOOK_EVENTS = ['reservation.created.v2', 'reservation.updated.v2'];
const ID_PROVIDER = 'guesty_webhook_id';
const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';

function serviceKey() {
  return process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
}

function sbHeaders(extra) {
  const key = serviceKey();
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    ...(extra || {}),
  };
}

function webhookList(data) {
  if (Array.isArray(data)) return data;
  return data?.results || data?.data || data?.webhooks || [];
}

function webhookIdOf(row) {
  return row?._id || row?.id || null;
}

function extractSecret(data) {
  if (!data) return null;
  if (typeof data === 'string') return data;
  return data.secret || data.key || data.signingSecret || data.whsec || null;
}

async function readProvider(provider) {
  const key = serviceKey();
  if (!key) return null;
  const res = await fetch(
    `${SB_URL}/rest/v1/integration_tokens?provider=eq.${encodeURIComponent(provider)}&select=access_token&limit=1`,
    { headers: sbHeaders() },
  );
  if (!res.ok) return null;
  const rows = await res.json();
  return Array.isArray(rows) ? rows[0]?.access_token || null : null;
}

async function writeProvider(provider, value) {
  const key = serviceKey();
  if (!key) throw new Error('Missing SUPABASE_SERVICE_KEY');
  const res = await fetch(`${SB_URL}/rest/v1/integration_tokens`, {
    method: 'POST',
    headers: sbHeaders({
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates',
    }),
    body: JSON.stringify({
      provider,
      access_token: value,
      expires_at: '2099-01-01T00:00:00.000Z',
      updated_at: new Date().toISOString(),
    }),
  });
  if (!res.ok) throw new Error('Could not store webhook credential');
}

async function findExistingWebhook() {
  const { data } = await guestyOpenApiRequest('/webhooks', { persistToken: true });
  return webhookList(data).find((row) => row && row.url === WEBHOOK_URL) || null;
}

async function fetchAndStoreSecret() {
  const query = new URLSearchParams({ url: WEBHOOK_URL });
  const { data } = await guestyOpenApiRequest('/webhooks-v2/secret', {
    query,
    persistToken: true,
  });
  const secret = extractSecret(data);
  if (!secret) throw new Error('Webhook secret missing from Guesty response');
  await writeProvider(SECRET_PROVIDER, secret);
}

/**
 * @returns {Promise<{ created: boolean, existed: boolean, webhook_id: string|null, stored_secret: boolean }>}
 */
async function ensureGuestyWebhook() {
  const existing = await findExistingWebhook();
  if (existing) {
    const webhookId = webhookIdOf(existing);
    const storedSecret = await readProvider(SECRET_PROVIDER);
    if (!storedSecret) await fetchAndStoreSecret();
    if (webhookId) await writeProvider(ID_PROVIDER, webhookId);
    return {
      created: false,
      existed: true,
      webhook_id: webhookId,
      stored_secret: true,
    };
  }

  const created = await guestyOpenApiRequest('/webhooks', {
    method: 'POST',
    persistToken: true,
    body: { url: WEBHOOK_URL, events: WEBHOOK_EVENTS },
  });
  const webhookId = webhookIdOf(created.data) || webhookIdOf(await findExistingWebhook());
  await fetchAndStoreSecret();
  if (webhookId) await writeProvider(ID_PROVIDER, webhookId);
  return {
    created: true,
    existed: false,
    webhook_id: webhookId,
    stored_secret: true,
  };
}

module.exports = {
  WEBHOOK_URL,
  WEBHOOK_EVENTS,
  ID_PROVIDER,
  ensureGuestyWebhook,
  extractSecret,
  webhookList,
  webhookIdOf,
};

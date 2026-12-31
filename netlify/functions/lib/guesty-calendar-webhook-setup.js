/**
 * Idempotent Guesty calendar webhook subscription.
 * Stores the signing secret in integration_tokens (service role only).
 * Never logs the secret.
 */

const { guestyOpenApiRequest } = require('./guesty-openapi');
const { extractSecret, webhookList, webhookIdOf } = require('./guesty-webhook-setup');

const WEBHOOK_URL = process.env.GUESTY_CALENDAR_WEBHOOK_URL
  || 'https://bonsaistays.com/.netlify/functions/guesty-calendar-webhook';
const WEBHOOK_EVENTS = ['calendar.updated.v2', 'listing.calendar.updated'];
const SECRET_PROVIDER = 'guesty_calendar_webhook_secret';
const ID_PROVIDER = 'guesty_calendar_webhook_id';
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

function isPreviewContext() {
  const context = String(process.env.CONTEXT || '').toLowerCase();
  return context === 'deploy-preview' || context === 'branch-deploy';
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
  if (!res.ok) throw new Error('Could not store calendar webhook credential');
}

async function findExistingWebhook() {
  const { data } = await guestyOpenApiRequest('/webhooks', { persistToken: true });
  return webhookList(data).find((row) => row && row.url === WEBHOOK_URL) || null;
}

function eventsOf(row) {
  return Array.isArray(row?.events) ? row.events.filter(Boolean) : [];
}

function missingEvents(row) {
  const have = new Set(eventsOf(row));
  return WEBHOOK_EVENTS.filter((event) => !have.has(event));
}

async function fetchAndStoreSecret() {
  const query = new URLSearchParams({ url: WEBHOOK_URL });
  const { data } = await guestyOpenApiRequest('/webhooks-v2/secret', {
    query,
    persistToken: true,
  });
  const secret = extractSecret(data);
  if (!secret) throw new Error('Calendar webhook secret missing from Guesty response');
  await writeProvider(SECRET_PROVIDER, secret);
}

async function ensureEvents(existing) {
  const webhookId = webhookIdOf(existing);
  const missing = missingEvents(existing);
  if (!webhookId || !missing.length) return { updated: false, webhook_id: webhookId };
  const nextEvents = [...new Set([...eventsOf(existing), ...WEBHOOK_EVENTS])];
  await guestyOpenApiRequest(`/webhooks/${encodeURIComponent(webhookId)}`, {
    method: 'PUT',
    persistToken: true,
    body: { events: nextEvents },
  });
  return { updated: true, webhook_id: webhookId };
}

/**
 * @returns {Promise<{
 *   skipped?: boolean,
 *   reason?: string,
 *   created: boolean,
 *   existed: boolean,
 *   updated: boolean,
 *   webhook_id: string|null,
 *   stored_secret: boolean,
 * }>}
 */
async function ensureGuestyCalendarWebhook() {
  if (isPreviewContext()) {
    return {
      skipped: true,
      reason: 'preview',
      created: false,
      existed: false,
      updated: false,
      webhook_id: null,
      stored_secret: false,
    };
  }

  const existing = await findExistingWebhook();
  if (existing) {
    const eventUpdate = await ensureEvents(existing);
    const storedSecret = await readProvider(SECRET_PROVIDER);
    if (!storedSecret) await fetchAndStoreSecret();
    if (eventUpdate.webhook_id) await writeProvider(ID_PROVIDER, eventUpdate.webhook_id);
    return {
      created: false,
      existed: true,
      updated: eventUpdate.updated,
      webhook_id: eventUpdate.webhook_id,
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
    updated: false,
    webhook_id: webhookId,
    stored_secret: true,
  };
}

async function readCalendarWebhookSecretFromDb() {
  return readProvider(SECRET_PROVIDER);
}

function publicWebhookStatus(result) {
  if (!result) return { ok: false };
  return {
    ok: !result.error,
    skipped: Boolean(result.skipped),
    reason: result.reason || null,
    created: Boolean(result.created),
    existed: Boolean(result.existed),
    updated: Boolean(result.updated),
    stored_secret: Boolean(result.stored_secret),
    webhook_id: result.webhook_id || null,
    error: result.error || null,
  };
}

module.exports = {
  WEBHOOK_URL,
  WEBHOOK_EVENTS,
  SECRET_PROVIDER,
  ID_PROVIDER,
  isPreviewContext,
  missingEvents,
  ensureGuestyCalendarWebhook,
  readCalendarWebhookSecretFromDb,
  publicWebhookStatus,
};

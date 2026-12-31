/**
 * Authorize Guesty calendar webhooks.
 * Prefer Svix signatures when Guesty sends them. Otherwise require the
 * URL token from GUESTY_CALENDAR_WEBHOOK_TOKEN. Fail closed.
 * Never logs secrets.
 */

const crypto = require('crypto');
const { verifySvixSignature, header } = require('./svix-verify');
const { loadGuestyWebhookSecret } = require('./guesty-webhook-secret');
const { readCalendarWebhookSecretFromDb } = require('./guesty-calendar-webhook-setup');

function timingSafeEqualStr(a, b) {
  const left = Buffer.from(String(a), 'utf8');
  const right = Buffer.from(String(b), 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function calendarWebhookSecretFromEnv() {
  return process.env.GUESTY_CALENDAR_WEBHOOK_SECRET || '';
}

function calendarWebhookTokenFromEnv() {
  return process.env.GUESTY_CALENDAR_WEBHOOK_TOKEN || '';
}

function queryToken(event) {
  const params = event?.queryStringParameters || {};
  if (params.token) return String(params.token);
  const raw = event?.rawQuery || event?.queryString || '';
  if (!raw) return '';
  try {
    return new URLSearchParams(raw).get('token') || '';
  } catch {
    return '';
  }
}

function hasSvixHeaders(headers) {
  return Boolean(
    header(headers, 'svix-id')
    || header(headers, 'webhook-id')
    || header(headers, 'svix-signature')
    || header(headers, 'webhook-signature'),
  );
}

async function loadCalendarWebhookSecret() {
  const dedicated = calendarWebhookSecretFromEnv();
  if (dedicated) return dedicated;
  const stored = await readCalendarWebhookSecretFromDb();
  if (stored) return stored;
  return loadGuestyWebhookSecret();
}

/**
 * @returns {Promise<{ ok: boolean, method?: string, svixId?: string|null }>}
 */
async function authorizeCalendarWebhook(event, rawBody) {
  const headers = event?.headers || {};

  if (hasSvixHeaders(headers)) {
    const secret = await loadCalendarWebhookSecret();
    if (!secret) return { ok: false, method: 'svix' };
    const verified = verifySvixSignature({ secret, rawBody, headers });
    if (!verified.ok) return { ok: false, method: 'svix' };
    return { ok: true, method: 'svix', svixId: verified.svixId || null };
  }

  const expected = calendarWebhookTokenFromEnv();
  const provided = queryToken(event);
  if (expected && provided && timingSafeEqualStr(provided, expected)) {
    return { ok: true, method: 'token', svixId: null };
  }

  return { ok: false };
}

module.exports = {
  authorizeCalendarWebhook,
  loadCalendarWebhookSecret,
  hasSvixHeaders,
  queryToken,
};

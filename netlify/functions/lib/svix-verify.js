/**
 * Manual Svix signature verification for Guesty v2 webhooks.
 * signed content = `${svix-id}.${svix-timestamp}.${rawBody}`
 */

const crypto = require('crypto');

const TOLERANCE_SEC = 5 * 60;

function header(headers, name) {
  if (!headers) return '';
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return value || '';
  }
  return '';
}

function decodeSecret(secret) {
  const raw = String(secret || '');
  const b64 = raw.startsWith('whsec_') ? raw.slice(6) : raw;
  return Buffer.from(b64, 'base64');
}

function timingSafeEqualStr(a, b) {
  const left = Buffer.from(String(a), 'utf8');
  const right = Buffer.from(String(b), 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function verifySvixSignature({ secret, rawBody, headers, nowSec }) {
  const svixId = header(headers, 'svix-id') || header(headers, 'webhook-id');
  const svixTimestamp = header(headers, 'svix-timestamp') || header(headers, 'webhook-timestamp');
  const svixSignature = header(headers, 'svix-signature') || header(headers, 'webhook-signature');

  if (!secret || !svixId || !svixTimestamp || !svixSignature) {
    return { ok: false, reason: 'missing' };
  }

  const ts = Number(svixTimestamp);
  if (!Number.isFinite(ts)) return { ok: false, reason: 'timestamp' };
  const now = nowSec == null ? Math.floor(Date.now() / 1000) : nowSec;
  if (Math.abs(now - ts) > TOLERANCE_SEC) return { ok: false, reason: 'timestamp' };

  const signedContent = `${svixId}.${svixTimestamp}.${rawBody}`;
  const expected = crypto
    .createHmac('sha256', decodeSecret(secret))
    .update(signedContent)
    .digest('base64');

  const candidates = String(svixSignature)
    .split(' ')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => (part.startsWith('v1,') ? part.slice(3) : part));

  const match = candidates.some((sig) => timingSafeEqualStr(sig, expected));
  return match ? { ok: true, svixId } : { ok: false, reason: 'signature' };
}

function rawBodyFromEvent(event) {
  const body = event.body || '';
  if (event.isBase64Encoded) return Buffer.from(body, 'base64').toString('utf8');
  return body;
}

module.exports = {
  verifySvixSignature,
  rawBodyFromEvent,
  header,
};

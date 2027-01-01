/**
 * Validate Twilio webhook signatures (X-Twilio-Signature).
 * HMAC-SHA1 of the full URL plus sorted POST params, keyed by the auth token.
 */

const crypto = require('crypto');

function header(headers, name) {
  if (!headers) return '';
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) {
      return Array.isArray(value) ? String(value[0] || '') : String(value || '');
    }
  }
  return '';
}

function timingSafeEqualStr(a, b) {
  const left = Buffer.from(String(a), 'utf8');
  const right = Buffer.from(String(b), 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function parseFormBody(rawBody) {
  const params = {};
  const text = String(rawBody || '');
  if (!text) return params;
  const search = new URLSearchParams(text);
  for (const [key, value] of search.entries()) {
    if (Object.prototype.hasOwnProperty.call(params, key)) {
      const prev = params[key];
      params[key] = Array.isArray(prev) ? prev.concat(value) : [prev, value];
    } else {
      params[key] = value;
    }
  }
  return params;
}

function computeTwilioSignature(authToken, url, params) {
  let data = String(url || '');
  const keys = Object.keys(params || {}).sort();
  for (const key of keys) {
    const value = params[key];
    const values = Array.isArray(value) ? [...new Set(value)].sort() : [value];
    for (const item of values) data += key + String(item == null ? '' : item);
  }
  return crypto.createHmac('sha1', String(authToken || '')).update(data, 'utf8').digest('base64');
}

function candidateUrls(event) {
  const headers = event?.headers || {};
  const proto = header(headers, 'x-forwarded-proto') || 'https';
  const host = header(headers, 'x-forwarded-host') || header(headers, 'host');
  const path = event?.path || '/.netlify/functions/chat-sms-inbound';
  const rawQuery = event?.rawQuery || '';
  const query = rawQuery ? `?${rawQuery}` : '';
  const urls = [];
  const configured = process.env.TWILIO_CHAT_WEBHOOK_URL || process.env.URL || '';
  if (configured) {
    urls.push(String(configured).replace(/\/$/, '') + (configured.includes('/.netlify/functions/') ? '' : '/.netlify/functions/chat-sms-inbound'));
  }
  if (host) {
    urls.push(`${proto}://${host}${path}${query}`);
    if (!path.endsWith('/')) urls.push(`${proto}://${host}${path}/${query}`);
  }
  return [...new Set(urls.filter(Boolean))];
}

function validateTwilioSignature({ authToken, signature, url, params }) {
  if (!authToken || !signature || !url) return false;
  const expected = computeTwilioSignature(authToken, url, params || {});
  return timingSafeEqualStr(expected, signature);
}

function validateTwilioEvent(event, rawBody) {
  const authToken = process.env.TWILIO_AUTH_TOKEN || '';
  const signature = header(event?.headers, 'x-twilio-signature');
  if (!authToken || !signature) return { ok: false, reason: 'missing' };
  const params = parseFormBody(rawBody);
  const urls = candidateUrls(event);
  const match = urls.some((url) => validateTwilioSignature({ authToken, signature, url, params }));
  return match ? { ok: true, params } : { ok: false, reason: 'signature', params };
}

function rawBodyFromEvent(event) {
  const body = event?.body || '';
  if (event?.isBase64Encoded) return Buffer.from(body, 'base64').toString('utf8');
  return body;
}

module.exports = {
  header,
  parseFormBody,
  computeTwilioSignature,
  validateTwilioSignature,
  validateTwilioEvent,
  candidateUrls,
  rawBodyFromEvent,
};

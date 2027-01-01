/**
 * Public affiliate application.
 * POST { first_name, last_name, email, phone, website, audience, preferred_code, agree, company_website }
 * Honeypot + IP rate limit. Inserts a pending row with the service role.
 * Sends a staff alert only. No applicant email.
 */

const affiliate = require('./lib/affiliate');
const store = require('./lib/affiliate-store');
const orders = require('./lib/orders');

const H = { 'Content-Type': 'application/json' };
const reply = (statusCode, body) => ({ statusCode, headers: H, body: JSON.stringify(body) });

const WINDOW_MS = 10 * 60 * 1000;
const MAX = 5;
const buckets = new Map();

function clientIp(event) {
  return (
    event.headers?.['x-nf-client-connection-ip'] ||
    event.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ||
    'unknown'
  );
}

function rateLimit(event) {
  const key = clientIp(event);
  const now = Date.now();
  const recent = (buckets.get(key) || []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX) {
    buckets.set(key, recent);
    return false;
  }
  recent.push(now);
  buckets.set(key, recent);
  return true;
}

function clean(value, max) {
  return String(value || '').trim().slice(0, max);
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' });
  if (!rateLimit(event)) return reply(429, { error: 'Please wait a few minutes and try again.' });

  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch { return reply(400, { error: 'Invalid JSON' }); }

  if (clean(body.company_website, 200)) return reply(200, { ok: true });

  const first = clean(body.first_name, 80);
  const last = clean(body.last_name, 80);
  const email = clean(body.email, 160).toLowerCase();
  const phone = clean(body.phone, 40);
  const website = clean(body.website, 200);
  const audience = clean(body.audience, 1000);
  const preferred = affiliate.validPreferredCode(body.preferred_code);

  if (!first || !last) return reply(400, { error: 'First and last name are required.' });
  if (!email || email.indexOf('@') < 1) return reply(400, { error: 'A valid email is required.' });
  if (!website) return reply(400, { error: 'Add a website or social handle.' });
  if (!audience) return reply(400, { error: 'Tell us how you will promote Bonsai Stays.' });
  if (body.agree !== true) return reply(400, { error: 'Please agree to the Affiliate Program Terms.' });
  if (body.preferred_code && preferred === null) return reply(400, { error: 'Preferred code must be 4 to 16 letters or numbers.' });

  let sb;
  try { sb = orders.supabase(); }
  catch { return reply(503, { error: 'Applications are not open on this preview yet.' }); }

  const row = {
    first_name: first,
    last_name: last,
    email,
    phone: phone || null,
    website,
    audience,
    preferred_code: preferred || null,
    status: 'pending',
    terms_accepted_at: new Date().toISOString(),
    terms_version: affiliate.TERMS_VERSION,
  };

  const inserted = await sb.from('affiliates').insert(row).select('id').maybeSingle();
  if (inserted.error) {
    if (inserted.error.code === '23505') return reply(409, { error: 'An application with this email is already on file.' });
    if (store.missingTable(inserted.error)) return reply(503, { error: 'Applications are not open on this preview yet.' });
    console.error('affiliate-apply insert:', inserted.error.message);
    return reply(500, { error: 'Could not save the application.' });
  }

  try { await store.notifyStaff(row); }
  catch (e) { console.error('affiliate staff alert failed:', e.message); }

  return reply(200, { ok: true });
};

/**
 * Shared admin JWT check for Netlify functions.
 * Same rule as orders-admin / calendar-api:
 *   Authorization: Bearer <supabase access token>
 *   user.app_metadata.role === 'admin' OR email listed in ADMIN_EMAILS
 */

const { createClient } = require('@supabase/supabase-js');

const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';

function serviceKey() {
  return process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
}

function json(statusCode, body, extraHeaders) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      ...(extraHeaders || {}),
    },
    body: JSON.stringify(body),
  };
}

function bearerToken(event) {
  const auth = event.headers?.authorization || event.headers?.Authorization || '';
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
}

function adminClient() {
  const key = serviceKey();
  if (!key) return null;
  return createClient(SB_URL, key, { auth: { persistSession: false } });
}

function isAdminUser(user) {
  if (!user) return false;
  const adminEmails = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return user.app_metadata?.role === 'admin' || adminEmails.includes((user.email || '').toLowerCase());
}

/**
 * @returns {Promise<{ ok: true, user, sb } | { ok: false, response }>}
 */
async function requireAdmin(event) {
  const jwt = bearerToken(event);
  if (!jwt) return { ok: false, response: json(401, { error: 'Missing auth token' }) };

  const sb = adminClient();
  if (!sb) return { ok: false, response: json(500, { error: 'Server not configured' }) };

  const { data: { user } = {}, error } = await sb.auth.getUser(jwt);
  if (error || !user) return { ok: false, response: json(401, { error: 'Invalid token' }) };
  if (!isAdminUser(user)) return { ok: false, response: json(403, { error: 'Admins only' }) };
  return { ok: true, user, sb };
}

async function requireAdminOrService(event) {
  if (isServiceRoleBearer(event)) {
    const sb = adminClient();
    if (!sb) return { ok: false, response: json(500, { error: 'Server not configured' }) };
    return { ok: true, user: null, sb, service: true };
  }
  return requireAdmin(event);
}

function isServiceRoleBearer(event) {
  const jwt = bearerToken(event);
  const key = serviceKey();
  if (!jwt || !key || jwt.length !== key.length) return false;
  // Constant-time compare without leaking length via early return after the length check above.
  let mismatch = 0;
  for (let i = 0; i < key.length; i++) mismatch |= jwt.charCodeAt(i) ^ key.charCodeAt(i);
  return mismatch === 0;
}

module.exports = {
  SB_URL,
  serviceKey,
  json,
  bearerToken,
  adminClient,
  isAdminUser,
  requireAdmin,
  requireAdminOrService,
  isServiceRoleBearer,
};

/**
 * Merge duplicate Guesty/iCal booking pairs.
 * Dry-run unless POST { "apply": true }.
 * Admin or service-role only. Returns counts only.
 */

const { requireAdminOrService } = require('./lib/admin-auth');
const { mergeDuplicatePairs } = require('./lib/guesty-merge');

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
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'POST only' }) };
  }

  let body = {};
  try { body = JSON.parse(event.body || '{}'); } catch {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON' }) };
  }

  const previewDryRun = isDeployPreview(event) && body.apply !== true;
  let sb;
  if (previewDryRun) {
    const { createClient } = require('@supabase/supabase-js');
    const key = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!key) return { statusCode: 500, headers, body: JSON.stringify({ error: 'Server not configured' }) };
    sb = createClient(process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co', key, { auth: { persistSession: false } });
  } else {
    const auth = await requireAdminOrService(event);
    if (!auth.ok) return { ...auth.response, headers: { ...headers, ...(auth.response.headers || {}) } };
    sb = auth.sb;
  }

  try {
    const summary = await mergeDuplicatePairs(sb, { apply: body.apply === true });
    return { statusCode: 200, headers, body: JSON.stringify({ ok: true, ...summary }) };
  } catch (e) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Merge failed' }) };
  }
};

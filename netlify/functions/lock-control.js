/**
 * Smart Lock Control — Bonsai Stays
 * Supports: Seam (unified — August, Yale, Schlage, etc.), TTLock, RemoteLock, igloohome
 *
 * Required environment variables (set in Netlify UI → Site Settings → Environment):
 *   SEAM_API_KEY          — Seam API key (from console.seam.co) ← primary integration
 *   TTLOCK_CLIENT_ID      — TTLock OAuth client ID
 *   TTLOCK_CLIENT_SECRET  — TTLock OAuth client secret
 *   TTLOCK_ACCESS_TOKEN   — TTLock access token (from your TTLock account)
 *   REMOTELOCK_TOKEN      — RemoteLock API token
 *   IGLOOHOME_CLIENT_ID   — igloohome client ID
 *   IGLOOHOME_CLIENT_SECRET — igloohome client secret
 *   SUPABASE_URL          — same as your public Supabase URL
 *   SUPABASE_SERVICE_KEY  — Supabase service role key (NOT anon key)
 */

const { json, serviceKey } = require('./lib/admin-auth');
const { rateLimit, requireStayAccess, propertyDevices, deviceAllowed } = require('./lib/stay-access');

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return json(204, {});
  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method not allowed' });
  }

  if (!serviceKey()) {
    return json(500, { error: 'Server not configured' });
  }

  if (!rateLimit(event, 'lock-control')) {
    return json(429, { error: 'Too many requests' });
  }

  let body;
  try { body = JSON.parse(event.body); }
  catch { return json(400, { error: 'Invalid JSON' }); }

  const { action, deviceId, token } = body;
  if (!action) {
    return json(400, { error: 'Missing required fields' });
  }

  const access = await requireStayAccess(event, token, { requireWindow: true });
  if (access.error) return json(access.status, { error: access.error });

  const { devices } = await propertyDevices(access.sb, access.booking.property_id, 'lock');
  const matched = deviceAllowed(devices, deviceId);
  if (!matched) {
    return json(403, { error: 'Lock is not linked to this booking\'s property' });
  }

  const resolvedDeviceId = matched.device_id;
  const resolvedProvider = (matched.provider || 'seam').toLowerCase();

  try {
    let result;
    switch (resolvedProvider) {
      case 'ttlock':
        result = await controlTTLock(action, resolvedDeviceId);
        break;
      case 'seam':
      case 'august':
      case 'yale':
      case 'schlage':
        result = await controlSeam(action, resolvedDeviceId);
        break;
      case 'remotelock':
        result = await controlRemoteLock(action, resolvedDeviceId);
        break;
      case 'igloohome':
        result = await controlIgloohome(action, resolvedDeviceId);
        break;
      default:
        return json(400, { error: `Unsupported provider: ${resolvedProvider}` });
    }
    return json(200, result);
  } catch(e) {
    console.error('Lock control error:', e.message);
    return json(500, { error: e.message });
  }
};

/* ── TTLock ── */
async function controlTTLock(action, lockId) {
  const clientId    = process.env.TTLOCK_CLIENT_ID;
  const accessToken = process.env.TTLOCK_ACCESS_TOKEN;
  if (!clientId || !accessToken) throw new Error('TTLock credentials not configured');

  const date = Date.now();
  const baseUrl = 'https://euapi.ttlock.com'; // Use euapi for Canada

  if (action === 'status') {
    const params = new URLSearchParams({ clientId, accessToken, lockId, date });
    const res = await fetch(`${baseUrl}/v3/lock/queryOpenState?${params}`);
    const data = await res.json();
    // state: 0=locked, 1=unlocked
    return { locked: data.state === 0, raw: data };
  }

  if (action === 'unlock') {
    const params = new URLSearchParams({ clientId, accessToken, lockId, date });
    const res = await fetch(`${baseUrl}/v3/lock/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params
    });
    const data = await res.json();
    if (data.errcode && data.errcode !== 0) throw new Error(data.errmsg || 'TTLock unlock failed');
    return { locked: false };
  }

  if (action === 'lock') {
    const params = new URLSearchParams({ clientId, accessToken, lockId, date });
    const res = await fetch(`${baseUrl}/v3/lock/lock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params
    });
    const data = await res.json();
    if (data.errcode && data.errcode !== 0) throw new Error(data.errmsg || 'TTLock lock failed');
    return { locked: true };
  }

  throw new Error('Unknown action: ' + action);
}

/* ── Seam (unified API — August, Yale, Schlage, and 50+ brands) ── */
async function controlSeam(action, deviceId) {
  const apiKey = process.env.SEAM_API_KEY;
  if (!apiKey) throw new Error('Seam API key not configured. Add SEAM_API_KEY in Netlify environment variables.');

  const headers = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
  const base = 'https://connect.getseam.com';

  if (action === 'status') {
    const res  = await fetch(`${base}/locks/get`, {
      method: 'POST', headers,
      body: JSON.stringify({ device_id: deviceId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || `Seam status error ${res.status}`);
    const locked = data.lock?.locked_status === 'locked';
    return { locked };
  }

  if (action === 'unlock') {
    const res  = await fetch(`${base}/locks/unlock_door`, {
      method: 'POST', headers,
      body: JSON.stringify({ device_id: deviceId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || `Seam unlock error ${res.status}`);
    return { locked: false };
  }

  if (action === 'lock') {
    const res  = await fetch(`${base}/locks/lock_door`, {
      method: 'POST', headers,
      body: JSON.stringify({ device_id: deviceId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || `Seam lock error ${res.status}`);
    return { locked: true };
  }

  throw new Error('Unknown action: ' + action);
}

/* ── RemoteLock ── */
async function controlRemoteLock(action, deviceId) {
  const token = process.env.REMOTELOCK_TOKEN;
  if (!token) throw new Error('RemoteLock token not configured');

  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const base = 'https://connect.remotelock.com/api';

  if (action === 'status') {
    const res = await fetch(`${base}/access_persons?device_id=${deviceId}`, { headers });
    const data = await res.json();
    return { locked: true, raw: data }; // RemoteLock is PIN-based; return locked as default
  }

  if (action === 'unlock') {
    const res = await fetch(`${base}/devices/${deviceId}/unlock`, { method: 'POST', headers, body: '{}' });
    const data = await res.json();
    return { locked: false, raw: data };
  }

  return { locked: true };
}

/* ── igloohome ── */
async function controlIgloohome(action, deviceId) {
  // igloohome uses PIN-based access — remote unlock not available on all models
  // This generates a time-based OTP PIN instead
  const clientId     = process.env.IGLOOHOME_CLIENT_ID;
  const clientSecret = process.env.IGLOOHOME_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error('igloohome credentials not configured');

  // Get access token
  const tokenRes = await fetch('https://api.igloohome.co/v1/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId, clientSecret, grantType: 'client_credentials' })
  });
  const { accessToken } = await tokenRes.json();

  if (action === 'status') {
    return { locked: true, note: 'igloohome uses PIN codes — see door code above' };
  }

  if (action === 'unlock') {
    // igloohome Pro models support remote unlock
    const res = await fetch(`https://api.igloohome.co/v1/devices/${deviceId}/unlock`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }
    });
    const data = await res.json();
    return { locked: false, raw: data };
  }

  return { locked: true };
}

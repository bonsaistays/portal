// ecobee.js — All Ecobee API operations
// POST /.netlify/functions/ecobee  with JSON body { action, ...params }
//
// Actions:
//   pin                          → start OAuth: returns { pin, code }
//   token    { code }            → exchange PIN code for tokens; saves to Supabase
//   refresh                      → refresh access token; saves new one
//   status   { thermostat_id }   → current temp, mode, setpoints
//   set      { thermostat_id, heat_temp, cool_temp }  → set setpoints (°F)
//   list                         → list all thermostats on connected account

const { requireAdmin, json, isServiceRoleBearer, serviceKey, bearerToken } = require('./lib/admin-auth');
const { requireStayAccess, propertyDevices, deviceAllowed } = require('./lib/stay-access');

const ECOBEE_API   = 'https://api.ecobee.com';
const SUPABASE_URL = process.env.SUPABASE_URL;
const SB_KEY       = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
const API_KEY      = process.env.ECOBEE_API_KEY;  // from developer.ecobee.com

// ── Supabase helpers ──────────────────────────────────────────────────────
async function sbGet(table, filter = '') {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${table}${filter}`, {
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` },
  });
  return r.json();
}

async function sbUpsert(table, data) {
  await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
    method: 'POST',
    headers: {
      apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`,
      'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates',
    },
    body: JSON.stringify(data),
  });
}

// ── Token management ──────────────────────────────────────────────────────
async function getTokens() {
  const rows = await sbGet('ecobee_tokens', '?id=eq.main&select=access_token,refresh_token,token_expires_at');
  return rows?.[0] || null;
}

async function saveTokens(access_token, refresh_token, expires_in) {
  await sbUpsert('ecobee_tokens', {
    id: 'main',
    access_token,
    refresh_token,
    token_expires_at: new Date(Date.now() + expires_in * 1000).toISOString(),
  });
}

async function getValidAccessToken() {
  const tokens = await getTokens();
  if (!tokens) throw new Error('Ecobee not connected. Connect it in the portal first.');

  // If token expires in less than 5 minutes, refresh it
  const expiresAt = new Date(tokens.token_expires_at).getTime();
  if (Date.now() > expiresAt - 300_000) {
    const r = await fetch(`${ECOBEE_API}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type:    'refresh_token',
        refresh_token: tokens.refresh_token,
        client_id:     API_KEY,
      }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error('Token refresh failed: ' + (d.error_description || d.error));
    await saveTokens(d.access_token, d.refresh_token, d.expires_in);
    return d.access_token;
  }
  return tokens.access_token;
}

// ── Ecobee API call helper ────────────────────────────────────────────────
async function ecobeeGet(path, params = {}) {
  const token = await getValidAccessToken();
  const qs = new URLSearchParams(params).toString();
  const r = await fetch(`${ECOBEE_API}${path}${qs ? '?' + qs : ''}`, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d?.status?.message || JSON.stringify(d));
  return d;
}

async function ecobeePost(path, body) {
  const token = await getValidAccessToken();
  const r = await fetch(`${ECOBEE_API}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d?.status?.message || JSON.stringify(d));
  return d;
}

const ADMIN_ONLY_ACTIONS = new Set(['pin', 'token', 'list', 'refresh']);
const STAY_ACTIONS = new Set(['status', 'set', 'resume']);

async function authorizeEcobee(event, body) {
  // Unauthenticated callers must get 401 even when env vars are missing.
  if (!bearerToken(event) && !(body && body.token)) {
    return { error: json(401, { error: 'Missing auth token' }) };
  }

  if (!serviceKey() || !SUPABASE_URL || !SB_KEY) {
    return { error: json(500, { error: 'Server not configured' }) };
  }

  if (isServiceRoleBearer(event)) {
    return { role: 'service' };
  }

  const admin = await requireAdmin(event);
  if (admin.ok) return { role: 'admin', sb: admin.sb };

  const action = body?.action;
  if (!STAY_ACTIONS.has(action)) {
    return { error: admin.response };
  }

  const token = body?.token;
  if (!token) return { error: json(401, { error: 'Missing auth token' }) };

  const access = await requireStayAccess(event, token, { requireWindow: true });
  if (access.error) return { error: json(access.status, { error: access.error }) };

  const { devices, property } = await propertyDevices(access.sb, access.booking.property_id, 'thermostat');
  const requested = body.thermostat_id || property?.ecobee_thermostat_id;
  const matched = deviceAllowed(devices, requested);
  if (!matched) {
    return { error: json(403, { error: 'Thermostat is not linked to this booking\'s property' }) };
  }
  body.thermostat_id = matched.device_id;
  return { role: 'guest', sb: access.sb };
}

// ── Handler ───────────────────────────────────────────────────────────────
exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return json(204, {});
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method Not Allowed' };

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch {
    body = null;
  }

  const authz = await authorizeEcobee(event, body || {});
  if (authz.error) return authz.error;
  if (body === null) return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON' }) };
  if (!API_KEY) return { statusCode: 500, body: JSON.stringify({ error: 'ECOBEE_API_KEY not configured' }) };

  const { action } = body;
  if (ADMIN_ONLY_ACTIONS.has(action) && authz.role === 'guest') {
    return json(403, { error: 'Admins only' });
  }

  try {
    // ── 1. Start OAuth: get PIN ────────────────────────────────────────────
    if (action === 'pin') {
      const r = await fetch(`${ECOBEE_API}/authorize?response_type=ecobeePin&client_id=${API_KEY}&scope=smartWrite`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error_description || d.error || 'Auth failed');
      // d = { ecobeePin, code, expires_in, pin_expires_in, ... }
      return ok({ pin: d.ecobeePin, code: d.code, expires_in: d.pin_expires_in });
    }

    // ── 2. Exchange code → tokens ──────────────────────────────────────────
    if (action === 'token') {
      const { code } = body;
      const r = await fetch(`${ECOBEE_API}/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'ecobeePin',
          code,
          client_id: API_KEY,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error_description || d.error || 'Token exchange failed');
      await saveTokens(d.access_token, d.refresh_token, d.expires_in);
      return ok({ connected: true });
    }

    // ── 3. List all thermostats ────────────────────────────────────────────
    if (action === 'list') {
      const selection = JSON.stringify({
        selection: { selectionType: 'registered', selectionMatch: '', includeRuntime: true },
      });
      const d = await ecobeeGet('/1/thermostat', { json: selection });
      const thermostats = (d.thermostatList || []).map(t => ({
        id:         t.identifier,
        name:       t.name,
        heat_temp:  t.runtime?.actualTemperature ? Math.round(t.runtime.actualTemperature / 10) : null,
        // actualTemperature is in tenths of a degree F
        actual_f:   t.runtime?.actualTemperature != null ? (t.runtime.actualTemperature / 10).toFixed(1) : null,
        actual_c:   t.runtime?.actualTemperature != null ? (((t.runtime.actualTemperature / 10) - 32) * 5 / 9).toFixed(1) : null,
        heat_set_f: t.runtime?.desiredHeat != null ? (t.runtime.desiredHeat / 10).toFixed(0) : null,
        cool_set_f: t.runtime?.desiredCool != null ? (t.runtime.desiredCool / 10).toFixed(0) : null,
        hvac_mode:  t.settings?.hvacMode || 'unknown',
      }));
      return ok({ thermostats });
    }

    // ── 4. Get status for one thermostat ──────────────────────────────────
    if (action === 'status') {
      const { thermostat_id } = body;
      if (!thermostat_id) throw new Error('thermostat_id required');
      const selection = JSON.stringify({
        selection: { selectionType: 'thermostats', selectionMatch: thermostat_id, includeRuntime: true, includeSettings: true },
      });
      const d = await ecobeeGet('/1/thermostat', { json: selection });
      const t = d.thermostatList?.[0];
      if (!t) throw new Error('Thermostat not found: ' + thermostat_id);
      return ok({
        id:         t.identifier,
        name:       t.name,
        actual_f:   t.runtime?.actualTemperature != null ? (t.runtime.actualTemperature / 10).toFixed(1) : null,
        actual_c:   t.runtime?.actualTemperature != null ? (((t.runtime.actualTemperature / 10) - 32) * 5 / 9).toFixed(1) : null,
        heat_set_f: t.runtime?.desiredHeat  != null ? (t.runtime.desiredHeat  / 10).toFixed(0) : null,
        cool_set_f: t.runtime?.desiredCool  != null ? (t.runtime.desiredCool  / 10).toFixed(0) : null,
        hvac_mode:  t.settings?.hvacMode || 'auto',
      });
    }

    // ── 5. Set temperature ─────────────────────────────────────────────────
    if (action === 'set') {
      const { thermostat_id, heat_temp_f, cool_temp_f, hvac_mode } = body;
      if (!thermostat_id) throw new Error('thermostat_id required');

      // Ecobee uses tenths of a degree
      const heatSet = heat_temp_f != null ? Math.round(heat_temp_f * 10) : undefined;
      const coolSet = cool_temp_f != null ? Math.round(cool_temp_f * 10) : undefined;

      const payload = {
        selection: { selectionType: 'thermostats', selectionMatch: thermostat_id },
        thermostat: {
          settings: { hvacMode: hvac_mode || 'auto' },
          ...(heatSet !== undefined || coolSet !== undefined ? {
            // Use setHold to override current program
          } : {}),
        },
      };

      // Use the setHold function to apply temps without permanently changing the schedule
      const holdPayload = {
        selection: { selectionType: 'thermostats', selectionMatch: thermostat_id },
        functions: [{
          type: 'setHold',
          params: {
            holdType:         'nextTransition',
            ...(heatSet !== undefined ? { heatHoldTemp: heatSet } : {}),
            ...(coolSet !== undefined ? { coolHoldTemp: coolSet } : {}),
          },
        }],
      };

      await ecobeePost('/1/thermostat', holdPayload);
      return ok({ set: true });
    }

    // ── 6. Resume normal schedule (revert to owner program) ───────────────
    if (action === 'resume') {
      const { thermostat_id } = body;
      if (!thermostat_id) throw new Error('thermostat_id required');
      await ecobeePost('/1/thermostat', {
        selection: { selectionType: 'thermostats', selectionMatch: thermostat_id },
        functions: [{ type: 'resumeProgram', params: { resumeAll: true } }],
      });
      return ok({ resumed: true });
    }

    return { statusCode: 400, body: JSON.stringify({ error: 'Unknown action: ' + action }) };

  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
};

function ok(data) {
  return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ok: true, ...data }) };
}

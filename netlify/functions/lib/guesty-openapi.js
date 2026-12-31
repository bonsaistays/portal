/**
 * Shared Guesty Open API client.
 * Uses GUESTY_OPENAPI_CLIENT_ID / GUESTY_OPENAPI_CLIENT_SECRET only.
 * Booking Engine keys (GUESTY_CLIENT_ID / GUESTY_CLIENT_SECRET) are not used here.
 *
 * Never logs tokens, secrets, or guest personal data.
 */

const TOKEN_URL = 'https://open-api.guesty.com/oauth2/token';
const API_BASE = 'https://open-api.guesty.com/v1';
const PROVIDER = 'guesty_openapi';
const TOKEN_SKEW_MS = 60 * 60 * 1000; // refresh ~1h before 24h expiry
const MAX_TOKENS_PER_DAY = 5;

const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';

let memoryToken = null;
let memoryExpiry = 0;
const requestTimes = [];

function serviceKey() {
  return process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pruneWindow(now) {
  const hourAgo = now - 60 * 60 * 1000;
  while (requestTimes.length && requestTimes[0] < hourAgo) requestTimes.shift();
}

async function respectRateLimit() {
  for (;;) {
    const now = Date.now();
    pruneWindow(now);
    const lastSecond = requestTimes.filter((t) => now - t < 1000).length;
    const lastMinute = requestTimes.filter((t) => now - t < 60 * 1000).length;
    const lastHour = requestTimes.length;
    if (lastSecond < 15 && lastMinute < 120 && lastHour < 5000) {
      requestTimes.push(now);
      return;
    }
    let waitMs = 50;
    if (lastSecond >= 15) waitMs = Math.max(waitMs, 1000 - (now - requestTimes[requestTimes.length - 15]));
    if (lastMinute >= 120) {
      const oldestMinute = requestTimes.find((t) => now - t < 60 * 1000) || now;
      waitMs = Math.max(waitMs, 60 * 1000 - (now - oldestMinute) + 25);
    }
    if (lastHour >= 5000) {
      waitMs = Math.max(waitMs, 60 * 60 * 1000 - (now - requestTimes[0]) + 25);
    }
    await sleep(Math.min(Math.max(waitMs, 25), 30 * 1000));
  }
}

function sbHeaders(extra) {
  const key = serviceKey();
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    ...(extra || {}),
  };
}

async function readCachedToken() {
  const key = serviceKey();
  if (!key) return null;
  try {
    const res = await fetch(
      `${SB_URL}/rest/v1/integration_tokens?provider=eq.${PROVIDER}&select=access_token,expires_at,tokens_issued_on,tokens_issued_count&limit=1`,
      { headers: sbHeaders() },
    );
    if (!res.ok) return null;
    const rows = await res.json();
    if (!Array.isArray(rows) || !rows[0]?.access_token) return null;
    return rows[0];
  } catch {
    return null;
  }
}

async function writeCachedToken(token, expiresAt, issuedOn, issuedCount) {
  const key = serviceKey();
  if (!key) return;
  try {
    await fetch(`${SB_URL}/rest/v1/integration_tokens`, {
      method: 'POST',
      headers: sbHeaders({
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates',
      }),
      body: JSON.stringify({
        provider: PROVIDER,
        access_token: token,
        expires_at: new Date(expiresAt).toISOString(),
        tokens_issued_on: issuedOn,
        tokens_issued_count: issuedCount,
        updated_at: new Date().toISOString(),
      }),
    });
  } catch {
    // Cache table may not exist until the migration is applied.
  }
}

function todayUtcDate() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * @param {{ persist?: boolean }} [opts]
 * persist defaults to true. Dry-run callers pass persist:false so production
 * token rows are not written.
 * @returns {Promise<{ token: string, status: number }>}
 */
async function getGuestyOpenApiToken(opts) {
  const persist = opts?.persist !== false;
  const now = Date.now();

  if (memoryToken && now < memoryExpiry - TOKEN_SKEW_MS) {
    return { token: memoryToken, status: 200 };
  }

  const cached = await readCachedToken();
  if (cached?.access_token && cached.expires_at) {
    const expiry = new Date(cached.expires_at).getTime();
    if (now < expiry - TOKEN_SKEW_MS) {
      memoryToken = cached.access_token;
      memoryExpiry = expiry;
      return { token: memoryToken, status: 200 };
    }
  }

  const clientId = process.env.GUESTY_OPENAPI_CLIENT_ID;
  const clientSecret = process.env.GUESTY_OPENAPI_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    const err = new Error('Missing Guesty Open API credentials');
    err.status = 500;
    throw err;
  }

  const today = todayUtcDate();
  const issuedOn = cached?.tokens_issued_on || null;
  const issuedCount = issuedOn === today ? Number(cached?.tokens_issued_count || 0) : 0;
  if (issuedCount >= MAX_TOKENS_PER_DAY) {
    const err = new Error('Guesty Open API daily token limit reached');
    err.status = 429;
    throw err;
  }

  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    scope: 'open-api',
    client_id: clientId,
    client_secret: clientSecret,
  });

  let res;
  for (let attempt = 1; attempt <= 4; attempt++) {
    await respectRateLimit();
    res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    });
    if (res.status !== 429 && res.status < 500) break;
    const retryAfter = Number(res.headers.get('retry-after'));
    await sleep(Number.isFinite(retryAfter) ? retryAfter * 1000 : attempt * 2000);
  }

  const status = res.status;
  if (!res.ok) {
    const err = new Error(`Guesty Open API auth failed (${status})`);
    err.status = status;
    throw err;
  }

  const json = await res.json();
  if (!json.access_token) {
    const err = new Error('Guesty Open API auth returned no access_token');
    err.status = status;
    throw err;
  }

  const expiresIn = Number(json.expires_in) || 86400;
  memoryToken = json.access_token;
  memoryExpiry = Date.now() + expiresIn * 1000;

  if (persist) {
    await writeCachedToken(memoryToken, memoryExpiry, today, issuedCount + 1);
  }

  return { token: memoryToken, status };
}

/**
 * Authenticated Open API request with rate limiting and retry/backoff.
 * @param {string} path begins with /
 * @param {{ method?: string, query?: URLSearchParams|string, body?: any, persistToken?: boolean }} [opts]
 */
async function guestyOpenApiRequest(path, opts) {
  const method = opts?.method || 'GET';
  const persistToken = opts?.persistToken !== false;
  let tokenInfo = await getGuestyOpenApiToken({ persist: persistToken });

  const query = opts?.query
    ? (typeof opts.query === 'string' ? opts.query : opts.query.toString())
    : '';
  const url = `${API_BASE}${path}${query ? `?${query}` : ''}`;

  let lastStatus = 0;
  for (let attempt = 1; attempt <= 5; attempt++) {
    await respectRateLimit();
    const headers = {
      Accept: 'application/json',
      Authorization: `Bearer ${tokenInfo.token}`,
    };
    const init = { method, headers };
    if (opts?.body != null) {
      headers['Content-Type'] = 'application/json';
      init.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
    }

    let res;
    try {
      res = await fetch(url, init);
    } catch (networkErr) {
      if (attempt === 5) throw networkErr;
      await sleep(attempt * 1000);
      continue;
    }

    lastStatus = res.status;

    if (res.status === 401 || res.status === 403) {
      memoryToken = null;
      memoryExpiry = 0;
      tokenInfo = await getGuestyOpenApiToken({ persist: persistToken });
      continue;
    }

    if (res.status === 429 || res.status >= 500) {
      const retryAfter = Number(res.headers.get('retry-after'));
      await sleep(Number.isFinite(retryAfter) ? retryAfter * 1000 : attempt * 1500);
      continue;
    }

    const text = await res.text();
    let json = null;
    if (text) {
      try { json = JSON.parse(text); } catch { json = null; }
    }
    if (!res.ok) {
      throw guestyHttpError(method, path, res.status, json, text);
    }
    return { status: res.status, data: json };
  }

  throw guestyHttpError(method, path, lastStatus || 429, null, '');
}

function sanitizeGuestyErrorDetail(payload, text) {
  const parts = [];
  const push = (value) => {
    if (value == null) return;
    if (typeof value === 'string' && value.trim()) parts.push(value.trim());
    else if (typeof value === 'number' || typeof value === 'boolean') parts.push(String(value));
  };

  if (payload && typeof payload === 'object') {
    push(payload.message);
    push(payload.error_description);
    push(payload.code);
    if (typeof payload.error === 'string') push(payload.error);
    if (payload.error && typeof payload.error === 'object') {
      push(payload.error.message);
      push(payload.error.code);
    }
    const lists = [payload.details, payload.errors, payload.validationErrors];
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const item of list.slice(0, 6)) {
        if (typeof item === 'string') push(item);
        else if (item && typeof item === 'object') {
          push(item.message || item.msg || item.path || item.field);
        }
      }
    }
  } else if (text) {
    push(String(text).slice(0, 240));
  }

  return parts
    .join(' | ')
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, '[redacted]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/\+?\d[\d\s().-]{7,}\d/g, '[redacted-phone]')
    .slice(0, 240);
}

function guestyHttpError(method, path, status, payload, text) {
  const detail = sanitizeGuestyErrorDetail(payload, text);
  const err = new Error(
    detail
      ? `Guesty Open API ${method} ${path} failed (${status}): ${detail}`
      : `Guesty Open API ${method} ${path} failed (${status})`,
  );
  err.status = status;
  err.detail = detail || null;
  return err;
}

async function searchUpcomingReservations({ listingIds, checkoutFrom, persistToken }) {
  const ids = (listingIds || []).filter(Boolean);
  if (!ids.length) return [];

  const results = [];
  let skip = 0;
  const limit = 100;

  for (;;) {
    const query = new URLSearchParams();
    query.set('skip', String(skip));
    query.set('limit', String(limit));
    query.set('sort', 'checkOut');
    query.set('filter[listingId]', ids.join(','));
    query.set('filter[checkOutDate][gte]', checkoutFrom);

    const { data } = await guestyOpenApiRequest('/reservations-reports/reservations/search', {
      query,
      persistToken,
    });

    const page = data?.results || data?.data || data?.reservations || (Array.isArray(data) ? data : []);
    results.push(...page);

    const hasMore = data?.pagination?.hasMore;
    if (hasMore === false) break;
    if (page.length < limit) break;
    skip += limit;
    if (skip > 5000) break;
  }

  return results;
}

async function fetchReservationById(reservationId, { persistToken } = {}) {
  if (!reservationId) return null;

  try {
    const query = new URLSearchParams();
    query.append('reservationIds', reservationId);
    const { data } = await guestyOpenApiRequest('/reservations-v3', { query, persistToken });
    const rows = data?.results || data?.data || data?.reservations || (Array.isArray(data) ? data : []);
    if (rows[0]) return rows[0];
    if (data && (data._id || data.reservationId || data.id)) return data;
  } catch {
    // Fall through to report search / legacy get.
  }

  try {
    const { data } = await guestyOpenApiRequest(`/reservations/${encodeURIComponent(reservationId)}`, {
      persistToken,
    });
    if (data) return data;
  } catch {
    // Fall through.
  }

  return null;
}

async function fetchReservationForWebhook(payload, { persistToken } = {}) {
  const data = payload?.data || payload?.reservation || {};
  const reservationId = data.reservationId || data._id || data.id || payload?.reservationId;
  const confirmationCode = data.confirmationCode;

  if (reservationId) {
    const full = await fetchReservationById(reservationId, { persistToken });
    if (full) return full;
  }

  if (confirmationCode) {
    const query = new URLSearchParams();
    query.set('limit', '5');
    query.set('filter[confirmationCode]', confirmationCode);
    const { data: search } = await guestyOpenApiRequest('/reservations-reports/reservations/search', {
      query,
      persistToken,
    });
    const page = search?.results || search?.data || [];
    if (page[0]) return page[0];
  }

  return data && (data.reservationId || data._id) ? data : null;
}

module.exports = {
  TOKEN_URL,
  API_BASE,
  getGuestyOpenApiToken,
  guestyOpenApiRequest,
  sanitizeGuestyErrorDetail,
  guestyHttpError,
  searchUpcomingReservations,
  fetchReservationById,
  fetchReservationForWebhook,
};

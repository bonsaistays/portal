/**
 * Pull Guesty nightly calendar prices into property_calendar_overrides.
 * Sequential per listing. Reuses the shared Open API client (rate limit + 429 backoff).
 * Never logs tokens, secrets, or guest data.
 */

const { guestyOpenApiRequest } = require('./guesty-openapi');
const {
  defaultSyncWindow,
  clampDateRange,
  mapCalendarDays,
  planPriceUpsert,
} = require('./guesty-price');
const {
  matchPropertiesToListings,
  unmatchedReport,
} = require('./guesty-listing-match');

const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';

function serviceKey() {
  return process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
}

function adminClient() {
  const key = serviceKey();
  if (!key) return null;
  const { createClient } = require('@supabase/supabase-js');
  return createClient(SB_URL, key, { auth: { persistSession: false } });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchListingCalendar(listingId, startDate, endDate, { persistToken } = {}) {
  const query = new URLSearchParams({
    startDate,
    endDate,
    view: 'compact',
  });
  const path = `/availability-pricing/api/calendar/listings/${encodeURIComponent(listingId)}`;
  try {
    const { data } = await guestyOpenApiRequest(path, { query, persistToken });
    return data;
  } catch (err) {
    if (err.status !== 400 && err.status !== 422) throw err;
    const fallback = new URLSearchParams({ startDate, endDate });
    const { data } = await guestyOpenApiRequest(path, { query: fallback, persistToken });
    return data;
  }
}

async function fetchAllListings({ persistToken } = {}) {
  const listings = [];
  let skip = 0;
  const limit = 100;
  for (;;) {
    const query = new URLSearchParams({
      skip: String(skip),
      limit: String(limit),
      fields: '_id title nickname address',
    });
    const { data } = await guestyOpenApiRequest('/listings', { query, persistToken });
    const page = data?.results || data?.data || (Array.isArray(data) ? data : []);
    listings.push(...page);
    if (page.length < limit) break;
    skip += limit;
    if (skip > 2000) break;
  }
  return listings;
}

async function loadProperties(sb) {
  const { data, error } = await sb
    .from('properties')
    .select('id, name, address, city, guesty_listing_id, active, archived_at, markup_percent, price');
  if (error) {
    const fallback = await sb
      .from('properties')
      .select('id, name, address, city, guesty_listing_id, active, markup_percent, price');
    if (fallback.error) throw new Error('Could not load properties');
    return fallback.data || [];
  }
  return data || [];
}

function skipReason(property) {
  if (property?.archived_at) return 'archived';
  if (property?.active === false) return 'inactive';
  return null;
}

function listingErrorInfo(err) {
  const status = Number(err?.status) || null;
  if (status === 429) return { error: 'rate_limited', http_status: 429 };
  if (status === 401 || status === 403) return { error: 'guesty_auth_failed', http_status: status };
  if (status === 404) return { error: 'listing_not_found', http_status: 404 };
  if (status) return { error: 'listing_request_failed', http_status: status };
  return { error: 'listing_sync_failed', http_status: null };
}

function buildSyncSummary({ synced, skipped, failures }) {
  const syncedCount = (synced || []).length;
  const parts = [`${syncedCount} home${syncedCount === 1 ? '' : 's'} synced`];
  for (const row of skipped || []) {
    parts.push(`${row.name || 'Property'} skipped (${row.reason})`);
  }
  for (const row of failures || []) {
    parts.push(`${row.name || 'Property'} failed`);
  }
  return parts.join(', ');
}

async function loadOverrides(sb, propertyId, startDate, endDate) {
  const { data, error } = await sb
    .from('property_calendar_overrides')
    .select('property_id, date, is_blocked, custom_price, note, source')
    .eq('property_id', propertyId)
    .gte('date', startDate)
    .lte('date', endDate);
  if (error) {
    const fallback = await sb
      .from('property_calendar_overrides')
      .select('property_id, date, is_blocked, custom_price, note')
      .eq('property_id', propertyId)
      .gte('date', startDate)
      .lte('date', endDate);
    if (fallback.error) throw new Error('Could not load calendar overrides');
    return fallback.data || [];
  }
  return data || [];
}

async function upsertRows(sb, rows) {
  if (!rows.length) return 0;
  const chunkSize = 200;
  let written = 0;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    let { error } = await sb
      .from('property_calendar_overrides')
      .upsert(chunk, { onConflict: 'property_id,date' });
    if (error && /source/i.test(error.message || '')) {
      const stripped = chunk.map(({ source, ...rest }) => rest);
      ({ error } = await sb
        .from('property_calendar_overrides')
        .upsert(stripped, { onConflict: 'property_id,date' }));
    }
    if (error) throw new Error('Calendar price upsert failed');
    written += chunk.length;
  }
  return written;
}

async function applyAutoMatches(sb, matches, { dryRun } = {}) {
  const applied = [];
  for (const row of matches) {
    if (row.status !== 'matched' || !row.listingId) continue;
    applied.push({ property_id: row.propertyId, listing_id: row.listingId, reason: row.reason });
    if (dryRun) continue;
    const { error } = await sb
      .from('properties')
      .update({ guesty_listing_id: row.listingId })
      .eq('id', row.propertyId)
      .is('guesty_listing_id', null);
    if (error) throw new Error('Could not save listing match');
  }
  return applied;
}

/**
 * Sync one linked listing into portal calendar prices.
 */
async function syncListingPrices(sb, property, opts) {
  const persistToken = opts?.persistToken !== false;
  const dryRun = Boolean(opts?.dryRun);
  const range = opts?.startDate || opts?.endDate
    ? clampDateRange(opts.startDate, opts.endDate, opts.now)
    : defaultSyncWindow(opts?.now);

  const data = opts?.fetchCalendar
    ? await opts.fetchCalendar(property.guesty_listing_id, range.startDate, range.endDate)
    : await fetchListingCalendar(
      property.guesty_listing_id,
      range.startDate,
      range.endDate,
      { persistToken },
    );
  const days = mapCalendarDays(data);
  const existingRows = await loadOverrides(sb, property.id, range.startDate, range.endDate);
  const existingMap = {};
  for (const row of existingRows) existingMap[row.date] = row;

  const nowIso = new Date().toISOString();
  const planned = [];
  let skippedManual = 0;
  let unchanged = 0;
  for (const day of days) {
    const plan = planPriceUpsert({
      propertyId: property.id,
      date: day.date,
      guestyPrice: day.price,
      existing: existingMap[day.date] || null,
      nowIso,
      day,
    });
    if (plan.action === 'upsert') planned.push(plan.row);
    else if (plan.reason === 'manual_override') skippedManual += 1;
    else if (plan.reason === 'unchanged') unchanged += 1;
  }

  let upserted = 0;
  if (!dryRun) upserted = await upsertRows(sb, planned);

  return {
    property_id: property.id,
    listing_id: property.guesty_listing_id,
    start: range.startDate,
    end: range.endDate,
    days_fetched: days.length,
    upserted: dryRun ? planned.length : upserted,
    skipped_manual: skippedManual,
    unchanged,
    dry_run: dryRun,
  };
}

/**
 * @param {{
 *   dryRun?: boolean,
 *   persistToken?: boolean,
 *   listingId?: string|null,
 *   startDate?: string|null,
 *   endDate?: string|null,
 *   autoMatch?: boolean,
 *   now?: Date,
 *   sb?: object,
 * }} [opts]
 */
async function runGuestyPriceSync(opts) {
  const dryRun = Boolean(opts?.dryRun);
  const persistToken = dryRun ? false : opts?.persistToken !== false;
  const autoMatch = opts?.autoMatch !== false;
  const sb = opts?.sb || adminClient();
  if (!sb) throw new Error('Missing SUPABASE_SERVICE_KEY');

  let properties = await loadProperties(sb);
  const unlinked = properties.filter((p) => !p.guesty_listing_id);
  let matches = properties.map((p) => ({
    propertyId: p.id,
    propertyName: p.name || '',
    listingId: p.guesty_listing_id || null,
    status: p.guesty_listing_id ? 'linked' : 'unmatched',
    reason: p.guesty_listing_id ? 'existing_guesty_listing_id' : 'no_listing_fetch',
  }));
  let autoMatched = [];

  if (autoMatch && unlinked.length) {
    const listings = await fetchAllListings({ persistToken });
    matches = matchPropertiesToListings(properties, listings);
    autoMatched = await applyAutoMatches(sb, matches, { dryRun });
    if (!dryRun && autoMatched.length) properties = await loadProperties(sb);
    if (dryRun) {
      const byId = Object.fromEntries(autoMatched.map((row) => [row.property_id, row.listing_id]));
      properties = properties.map((p) => (
        byId[p.id] ? { ...p, guesty_listing_id: byId[p.id] } : p
      ));
    }
  }

  let linked = properties.filter((p) => p.guesty_listing_id);
  if (opts?.listingId) {
    linked = linked.filter((p) => p.guesty_listing_id === opts.listingId);
  }

  const listings = [];
  const synced = [];
  const skipped = [];
  const failures = [];

  for (const property of linked) {
    const reason = skipReason(property);
    if (reason) {
      const row = {
        property_id: property.id,
        name: property.name || '',
        listing_id: property.guesty_listing_id,
        status: 'skipped',
        reason,
        upserted: 0,
      };
      listings.push(row);
      skipped.push(row);
      continue;
    }

    try {
      const result = await syncListingPrices(sb, property, {
        dryRun,
        persistToken,
        startDate: opts?.startDate,
        endDate: opts?.endDate,
        now: opts?.now,
        fetchCalendar: opts?.fetchCalendar,
      });
      const row = {
        ...result,
        name: property.name || '',
        status: 'synced',
      };
      listings.push(row);
      synced.push(row);
    } catch (err) {
      const info = listingErrorInfo(err);
      const row = {
        property_id: property.id,
        name: property.name || '',
        listing_id: property.guesty_listing_id,
        status: 'failed',
        upserted: 0,
        ...info,
      };
      listings.push(row);
      failures.push(row);
      console.error('guesty price sync listing failed', {
        property_id: property.id,
        http_status: info.http_status,
        error: info.error,
      });
    }
    await sleep(50);
  }

  const upserted = synced.reduce((sum, row) => sum + (row.upserted || 0), 0);
  return {
    dry_run: dryRun,
    properties: properties.length,
    linked: linked.length,
    listings_synced: synced.length,
    dates_updated: upserted,
    auto_matched: autoMatched,
    unmatched: unmatchedReport(matches),
    listings,
    synced,
    skipped,
    failures,
    partial: failures.length > 0,
    summary: buildSyncSummary({ synced, skipped, failures }),
    upserted,
  };
}

module.exports = {
  fetchListingCalendar,
  fetchAllListings,
  loadProperties,
  loadOverrides,
  upsertRows,
  syncListingPrices,
  runGuestyPriceSync,
  skipReason,
  listingErrorInfo,
  buildSyncSummary,
};

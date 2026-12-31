const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { planPriceUpsert } = require('../netlify/functions/lib/guesty-price');
const {
  syncListingPrices,
  runGuestyPriceSync,
  skipReason,
  buildSyncSummary,
} = require('../netlify/functions/lib/guesty-price-sync');

function fakeSupabase(initialRows) {
  const rows = initialRows.map((row) => ({ ...row }));
  return {
    rows,
    from(table) {
      assert.equal(table, 'property_calendar_overrides');
      const state = { filters: {} };
      const api = {
        select() { return api; },
        eq(col, val) { state.filters[col] = val; return api; },
        gte(col, val) { state.filters[`${col}_gte`] = val; return api; },
        lte(col, val) { state.filters[`${col}_lte`] = val; return api; },
        then(resolve) {
          const data = rows.filter((row) => {
            if (state.filters.property_id && row.property_id !== state.filters.property_id) return false;
            if (state.filters.date_gte && row.date < state.filters.date_gte) return false;
            if (state.filters.date_lte && row.date > state.filters.date_lte) return false;
            return true;
          });
          return Promise.resolve({ data, error: null }).then(resolve);
        },
        upsert(chunk) {
          for (const next of chunk) {
            const idx = rows.findIndex((row) => row.property_id === next.property_id && row.date === next.date);
            if (idx >= 0) rows[idx] = { ...rows[idx], ...next };
            else rows.push({ ...next });
          }
          return Promise.resolve({ error: null });
        },
      };
      return api;
    },
  };
}

describe('guesty price sync upsert', () => {
  it('plans an idempotent Guesty upsert and preserves manual blocks and notes', () => {
    const first = planPriceUpsert({
      propertyId: 'p1',
      date: '2026-08-01',
      guestyPrice: 400,
      existing: { is_blocked: true, note: 'Owner stay', custom_price: null, source: null },
      nowIso: '2026-12-31T00:00:00.000Z',
      day: { date: '2026-08-01', price: 400, status: 'available' },
    });
    assert.equal(first.action, 'upsert');
    assert.equal(first.row.custom_price, 400);
    assert.equal(first.row.source, 'guesty');
    assert.equal(first.row.is_blocked, true);
    assert.equal(first.row.note, 'Owner stay');

    const again = planPriceUpsert({
      propertyId: 'p1',
      date: '2026-08-01',
      guestyPrice: 400,
      existing: first.row,
      day: { date: '2026-08-01', price: 400, status: 'available' },
    });
    assert.equal(again.action, 'skip');
    assert.equal(again.reason, 'unchanged');
  });

  it('blocks a Guesty unavailable night and unblocks only Guesty-originated blocks', () => {
    const blocked = planPriceUpsert({
      propertyId: 'p1',
      date: '2027-01-15',
      guestyPrice: 585,
      existing: { is_blocked: false, note: null, custom_price: 500, source: 'guesty' },
      day: { date: '2027-01-15', price: 585, status: 'unavailable', blocks: { o: true } },
    });
    assert.equal(blocked.action, 'upsert');
    assert.equal(blocked.row.is_blocked, true);
    assert.equal(blocked.row.source, 'guesty');
    assert.equal(blocked.row.note, 'Guesty: owner block');
    assert.equal(blocked.row.custom_price, 585);

    const opened = planPriceUpsert({
      propertyId: 'p1',
      date: '2027-01-15',
      guestyPrice: 585,
      existing: blocked.row,
      day: { date: '2027-01-15', price: 585, status: 'available' },
    });
    assert.equal(opened.action, 'upsert');
    assert.equal(opened.row.is_blocked, false);
    assert.equal(opened.row.note, null);
    assert.equal(opened.row.custom_price, 585);

    const manualKept = planPriceUpsert({
      propertyId: 'p1',
      date: '2027-04-02',
      guestyPrice: 410,
      existing: { is_blocked: true, note: 'Owner stay', custom_price: 410, source: 'guesty' },
      day: { date: '2027-04-02', price: 410, status: 'available' },
    });
    assert.equal(manualKept.action, 'skip');
    assert.equal(manualKept.reason, 'unchanged');
  });

  it('does not overwrite a manual custom price', () => {
    const plan = planPriceUpsert({
      propertyId: 'p1',
      date: '2026-08-02',
      guestyPrice: 500,
      existing: { custom_price: 275, source: 'manual', is_blocked: false },
    });
    assert.equal(plan.action, 'skip');
    assert.equal(plan.reason, 'manual_override');
  });

  it('upserts fetched Guesty nights into the portal calendar table', async () => {
    const sb = fakeSupabase([
      { property_id: 'p1', date: '2026-08-01', is_blocked: true, custom_price: null, note: 'Hold', source: null },
    ]);
    const result = await syncListingPrices(sb, {
      id: 'p1',
      guesty_listing_id: 'list_1',
    }, {
      startDate: '2026-08-01',
      endDate: '2026-08-02',
      now: new Date('2026-08-01T12:00:00.000Z'),
      fetchCalendar: async () => ({
        data: {
          days: [
            { date: '2026-08-01', price: 400, airbnbPrice: 460, status: 'available' },
            { date: '2026-08-02', price: 420, status: 'unavailable', blocks: { m: true } },
          ],
        },
      }),
    });

    assert.equal(result.upserted, 2);
    const day1 = sb.rows.find((row) => row.date === '2026-08-01');
    const day2 = sb.rows.find((row) => row.date === '2026-08-02');
    assert.equal(day1.custom_price, 400);
    assert.equal(day1.source, 'guesty');
    assert.equal(day1.is_blocked, true);
    assert.equal(day1.note, 'Hold');
    assert.equal(day2.custom_price, 420);
    assert.equal(day2.source, 'guesty');
    assert.equal(day2.is_blocked, true);
    assert.equal(day2.note, 'Guesty: maintenance');

    const again = await syncListingPrices(sb, {
      id: 'p1',
      guesty_listing_id: 'list_1',
    }, {
      startDate: '2026-08-01',
      endDate: '2026-08-02',
      now: new Date('2026-08-01T12:00:00.000Z'),
      fetchCalendar: async () => ({
        data: { days: [
          { date: '2026-08-01', price: 400, status: 'available' },
          { date: '2026-08-02', price: 420, status: 'unavailable', blocks: { m: true } },
        ] },
      }),
    });
    assert.equal(again.upserted, 0);
    assert.equal(again.unchanged, 2);
  });
});

function fakeSyncSupabase(properties) {
  const rows = [];
  return {
    rows,
    from(table) {
      const state = { filters: {} };
      const api = {
        select() { return api; },
        eq(col, val) { state.filters[col] = val; return api; },
        gte(col, val) { state.filters[`${col}_gte`] = val; return api; },
        lte(col, val) { state.filters[`${col}_lte`] = val; return api; },
        is() { return api; },
        update() { return api; },
        then(resolve) {
          if (table === 'properties') {
            return Promise.resolve({ data: properties, error: null }).then(resolve);
          }
          const data = rows.filter((row) => {
            if (state.filters.property_id && row.property_id !== state.filters.property_id) return false;
            if (state.filters.date_gte && row.date < state.filters.date_gte) return false;
            if (state.filters.date_lte && row.date > state.filters.date_lte) return false;
            return true;
          });
          return Promise.resolve({ data, error: null }).then(resolve);
        },
        upsert(chunk) {
          for (const next of chunk) {
            const idx = rows.findIndex((row) => row.property_id === next.property_id && row.date === next.date);
            if (idx >= 0) rows[idx] = { ...rows[idx], ...next };
            else rows.push({ ...next });
          }
          return Promise.resolve({ error: null });
        },
      };
      return api;
    },
  };
}

describe('guesty price sync isolation', () => {
  it('skips archived and inactive properties', () => {
    assert.equal(skipReason({ archived_at: '2026-12-31T04:41:49Z', active: false }), 'archived');
    assert.equal(skipReason({ active: false }), 'inactive');
    assert.equal(skipReason({ active: true }), null);
    assert.equal(
      buildSyncSummary({
        synced: [{}, {}, {}],
        skipped: [{ name: 'Serendipity', reason: 'archived' }],
        failures: [],
      }),
      '3 homes synced, Serendipity skipped (archived)',
    );
  });

  it('continues after one listing fails and returns partial results', async () => {
    const sb = fakeSyncSupabase([
      { id: 'p1', name: 'Amelia', guesty_listing_id: 'list_1', active: true, archived_at: null },
      { id: 'p2', name: 'Serendipity', guesty_listing_id: 'list_bad', active: false, archived_at: '2026-12-31T04:41:49Z' },
      { id: 'p3', name: 'Goldenwood', guesty_listing_id: 'list_fail', active: true, archived_at: null },
    ]);
    const fetched = [];
    const result = await runGuestyPriceSync({
      sb,
      autoMatch: false,
      startDate: '2026-08-01',
      endDate: '2026-08-01',
      now: new Date('2026-08-01T12:00:00.000Z'),
      fetchCalendar: async (listingId) => {
        fetched.push(listingId);
        if (listingId === 'list_fail') {
          const err = new Error('Guesty Open API GET failed (404)');
          err.status = 404;
          throw err;
        }
        return { data: { days: [{ date: '2026-08-01', price: 400 }] } };
      },
    });

    assert.deepEqual(fetched, ['list_1', 'list_fail']);
    assert.equal(result.listings_synced, 1);
    assert.equal(result.skipped.length, 1);
    assert.equal(result.skipped[0].reason, 'archived');
    assert.equal(result.failures.length, 1);
    assert.equal(result.failures[0].http_status, 404);
    assert.equal(result.partial, true);
    assert.equal(result.upserted, 1);
    assert.match(result.summary, /1 home synced/);
    assert.match(result.summary, /Serendipity skipped \(archived\)/);
    assert.match(result.summary, /Goldenwood failed/);
  });
});

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { planPriceUpsert } = require('../netlify/functions/lib/guesty-price');
const { syncListingPrices } = require('../netlify/functions/lib/guesty-price-sync');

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
  it('plans an idempotent Guesty upsert and preserves blocks and notes', () => {
    const first = planPriceUpsert({
      propertyId: 'p1',
      date: '2026-08-01',
      guestyPrice: 400,
      existing: { is_blocked: true, note: 'Owner stay', custom_price: null, source: null },
      nowIso: '2026-12-31T00:00:00.000Z',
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
    });
    assert.equal(again.action, 'skip');
    assert.equal(again.reason, 'unchanged');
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
            { date: '2026-08-01', price: 400, airbnbPrice: 460 },
            { date: '2026-08-02', price: 420 },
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

    const again = await syncListingPrices(sb, {
      id: 'p1',
      guesty_listing_id: 'list_1',
    }, {
      startDate: '2026-08-01',
      endDate: '2026-08-02',
      now: new Date('2026-08-01T12:00:00.000Z'),
      fetchCalendar: async () => ({
        data: { days: [{ date: '2026-08-01', price: 400 }, { date: '2026-08-02', price: 420 }] },
      }),
    });
    assert.equal(again.upserted, 0);
    assert.equal(again.unchanged, 2);
  });
});

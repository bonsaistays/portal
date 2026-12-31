const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  guestyNightlyPrice,
  mapCalendarDays,
  guestNightlyPrice,
  markupMultiplier,
  parseCalendarWebhook,
  defaultSyncWindow,
} = require('../netlify/functions/lib/guesty-price');
const {
  matchPropertiesToListings,
  unmatchedReport,
} = require('../netlify/functions/lib/guesty-listing-match');

describe('guesty price mapping and markup', () => {
  it('reads Guesty calendar price and ignores channel amounts', () => {
    assert.equal(guestyNightlyPrice({ date: '2026-07-01', price: 400, airbnbPrice: 460 }), 400);
    assert.equal(guestyNightlyPrice({ date: '2026-07-01', airbnbPrice: 460, vrboPrice: 455 }), null);
    assert.equal(guestyNightlyPrice({ prices: { basePrice: 350 } }), 350);
  });

  it('maps compact and classic calendar payloads', () => {
    const compact = mapCalendarDays({
      days: { calendar: [{ date: '2026-07-01', price: 400 }, { date: '2026-07-02', price: 420 }] },
    });
    assert.equal(compact[0].date, '2026-07-01');
    assert.equal(compact[0].price, 400);
    assert.equal(compact[1].price, 420);

    const classic = mapCalendarDays({
      data: { days: [{ date: '2026-07-01', price: 400, isBasePrice: true }] },
    });
    assert.equal(classic[0].price, 400);
  });

  it('maps Guesty unavailable days and block reasons', () => {
    const mapped = mapCalendarDays({
      days: [
        { date: '2027-01-10', price: 585, status: 'unavailable', blocks: { o: true } },
        { date: '2027-01-11', price: 585, status: 'booked', blocks: { b: true } },
        { date: '2027-01-12', price: 410, status: 'available', blocks: { m: false, o: false } },
      ],
    });
    assert.equal(mapped[0].blocked, true);
    assert.equal(mapped[0].blockNote, 'Guesty: owner block');
    assert.equal(mapped[1].blockNote, 'Guesty: booked');
    assert.equal(mapped[2].blocked, false);
    assert.equal(mapped[2].blockNote, null);
  });

  it('applies portal markup on top of the Guesty nightly price', () => {
    assert.equal(markupMultiplier(10), 1.1);
    assert.equal(guestNightlyPrice(400, 10), 440);
    assert.equal(guestNightlyPrice(350, 6), 371);
    assert.equal(guestNightlyPrice(1000, 13), 1130);
  });

  it('applies percent and flat discounts before markup and floors at zero', () => {
    const { guestNightlyPriceForDate, applyDiscount, resolveDiscountForDate } = require('../netlify/functions/lib/guesty-price');
    assert.equal(applyDiscount(400, { type: 'percent', value: 10 }), 360);
    assert.equal(applyDiscount(400, { type: 'flat', value: 50 }), 350);
    assert.equal(applyDiscount(40, { type: 'flat', value: 75 }), 0);
    assert.equal(guestNightlyPrice(400, 10, { type: 'percent', value: 10 }), 396);
    assert.equal(guestNightlyPrice(400, 10, { type: 'flat', value: 50 }), 385);
    assert.equal(guestNightlyPrice(40, 10, { type: 'flat', value: 75 }), 0);

    const ranges = [{
      start_date: '2026-08-10',
      end_date: '2026-08-12',
      discount_type: 'flat',
      discount_value: 80,
      updated_at: '2026-08-01T00:00:00Z',
    }];
    assert.deepEqual(
      resolveDiscountForDate('2026-08-11', { type: 'percent', value: 5 }, ranges),
      { type: 'flat', value: 80 },
    );
    assert.equal(guestNightlyPriceForDate({
      customPrice: 400,
      propertyPrice: 300,
      markupPercent: 10,
      date: '2026-08-11',
      propertyDiscount: { type: 'percent', value: 5 },
      ranges,
    }), 352);
    assert.equal(guestNightlyPriceForDate({
      customPrice: null,
      propertyPrice: 400,
      markupPercent: 10,
      date: '2026-08-01',
      propertyDiscount: { type: 'percent', value: 5 },
      ranges,
    }), 418);
  });

  it('parses v2 and legacy calendar webhook payloads', () => {
    const v2 = parseCalendarWebhook({
      listingId: 'list_1',
      dateRange: { start: '2026-08-01', end: '2026-08-07' },
    });
    assert.equal(v2.handled, true);
    assert.equal(v2.listingId, 'list_1');
    assert.equal(v2.startDate, '2026-08-01');
    assert.equal(v2.endDate, '2026-08-07');

    const legacy = parseCalendarWebhook({
      event: 'listing.calendar.updated',
      calendar: [
        { listingId: 'list_2', date: '2026-09-02', price: 15000 },
        { listingId: 'list_2', date: '2026-09-01', price: 14000 },
      ],
    });
    assert.equal(legacy.handled, true);
    assert.equal(legacy.listingId, 'list_2');
    assert.equal(legacy.startDate, '2026-09-01');
    assert.equal(legacy.endDate, '2026-09-02');
  });

  it('defaults the sync window to today through +365 days', () => {
    const window = defaultSyncWindow(new Date('2026-12-31T04:00:00.000Z'));
    assert.equal(window.startDate, '2026-12-31');
    assert.equal(window.endDate, '2027-12-31');
  });
});

describe('guesty listing match', () => {
  const listings = [
    { _id: 'g1', title: "Amelia's Lakehouse", address: { full: '1021 Truscott Pl. Baysville, ON, P0B1A0' } },
    { _id: 'g2', title: 'The Goldenwood Lake House', address: { full: '1066 Walker Lake Dr Huntsville, ON P1H 2J6' } },
    { _id: 'g3', nickname: 'Twin Cabin', address: { full: '1 Shared Rd' } },
    { _id: 'g4', nickname: 'Twin Cabin Two', address: { full: '1 Shared Rd' } },
  ];

  it('keeps an existing guesty_listing_id and auto-matches unique names', () => {
    const matches = matchPropertiesToListings([
      { id: 'p1', name: 'Already Linked', guesty_listing_id: 'keep-me' },
      { id: 'p2', name: "Amelia's Lakehouse", address: 'somewhere else' },
    ], listings);
    const linked = matches.find((m) => m.propertyId === 'p1');
    const named = matches.find((m) => m.propertyId === 'p2');
    assert.equal(linked.status, 'linked');
    assert.equal(linked.listingId, 'keep-me');
    assert.equal(named.status, 'matched');
    assert.equal(named.listingId, 'g1');
  });

  it('reports unmatched and ambiguous properties', () => {
    const matches = matchPropertiesToListings([
      { id: 'p3', name: 'Unknown Cottage', address: '9 Nowhere' },
      { id: 'p4', name: 'Shared Address A', address: '1 Shared Rd' },
      { id: 'p5', name: 'Shared Address B', address: '1 Shared Rd' },
    ], listings);
    const unmatched = unmatchedReport(matches);
    assert.equal(unmatched.length, 3);
    assert.equal(matches.find((m) => m.propertyId === 'p3').status, 'unmatched');
    assert.equal(matches.find((m) => m.propertyId === 'p4').status, 'ambiguous');
  });
});

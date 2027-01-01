const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {
  eachNight,
  evaluateStay,
  nextSelection,
  expandBlockedRanges,
  todayInToronto,
  formatStartingFrom,
} = require('../netlify/functions/lib/stay-dates');
const { minRateFromRows } = require('../netlify/functions/lib/listing-rates');

function loadBrowserHelpers() {
  const sandbox = { window: {}, Intl, Date, Set, Number, String, Math };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../assets/stay-calendar.js'), 'utf8'), sandbox);
  return sandbox.window.StayCalendar;
}

describe('stay dates', () => {
  it('counts stay nights without treating checkout as a booked night', () => {
    assert.deepEqual(eachNight('2027-01-11', '2027-01-14'), [
      '2027-01-11',
      '2027-01-12',
      '2027-01-13',
    ]);
    const blocked = new Set(['2027-01-14']);
    const stay = evaluateStay({
      checkIn: '2027-01-11',
      checkOut: '2027-01-14',
      blockedDates: blocked,
    });
    assert.equal(stay.available, true);
  });

  it('expands iCal ranges with an exclusive end date', () => {
    const blocked = expandBlockedRanges([{ start: '2027-01-11', end: '2027-01-14' }]);
    assert.equal(blocked.has('2027-01-11'), true);
    assert.equal(blocked.has('2027-01-13'), true);
    assert.equal(blocked.has('2027-01-14'), false);
  });

  it('reports minimum nights separately from booked nights', () => {
    const stay = evaluateStay({
      checkIn: '2027-01-11',
      checkOut: '2027-01-13',
      blockedDates: new Set(),
      minNights: 3,
    });
    assert.equal(stay.available, false);
    assert.equal(stay.reason, 'min_nights');
    assert.match(stay.message, /minimum of 3 nights/);
  });

  it('uses America/Toronto for the listing calendar today value', () => {
    const lateUtc = new Date('2027-01-02T03:30:00Z');
    assert.equal(todayInToronto(lateUtc), '2027-01-01');
  });
});

describe('calendar range selection', () => {
  it('lets the guest change the start date and restart after a full range', () => {
    const blocked = new Set();
    let state = nextSelection({}, '2027-01-11', blocked);
    assert.deepEqual(state, { start: '2027-01-11', end: null });

    state = nextSelection(state, '2027-01-09', blocked);
    assert.deepEqual(state, { start: '2027-01-09', end: null });

    state = nextSelection(state, '2027-01-11', blocked);
    assert.deepEqual(state, { start: '2027-01-09', end: '2027-01-11' });

    state = nextSelection(state, '2027-01-14', blocked);
    assert.deepEqual(state, { start: '2027-01-14', end: null });

    state = nextSelection(state, '2027-01-19', blocked);
    assert.deepEqual(state, { start: '2027-01-14', end: '2027-01-19' });

    state = nextSelection(state, '2027-01-19', blocked);
    assert.deepEqual(state, { start: '2027-01-19', end: null });
  });

  it('matches the browser helper selection rules', () => {
    const browser = loadBrowserHelpers();
    const blocked = new Set();
    let state = browser.nextSelection({}, '2027-01-11', blocked);
    state = browser.nextSelection(state, '2027-01-14', blocked);
    state = browser.nextSelection(state, '2027-01-19', blocked);
    assert.equal(state.start, '2027-01-19');
    assert.equal(state.end, null);
  });
});

describe('starting from rates', () => {
  it('uses the lowest guest-facing nightly rate from calendar data', () => {
    const min = minRateFromRows({
      property: { price: 400, markup_percent: 13, discount_type: null, discount_value: null },
      overrides: [
        { date: '2027-01-11', is_blocked: false, custom_price: 454 },
        { date: '2027-01-12', is_blocked: false, custom_price: 400 },
        { date: '2027-01-13', is_blocked: true, custom_price: 390 },
      ],
      blockedDates: ['2027-01-13'],
      ranges: [],
      today: '2027-01-11',
    });
    assert.equal(min, 452);
    assert.equal(formatStartingFrom(min), 'Starting from $452 / night');
  });
});

describe('listing pages', () => {
  it('shows starting-from prices and shared calendar helpers', () => {
    const files = [
      'guests/property.html',
      'guests/properties.html',
      'guests/index.html',
      'guests/property-detail.html',
      'guests/markets/muskoka.html',
      'guests/markets/collingwood.html',
      'guests/markets/toronto.html',
    ];
    for (const file of files) {
      const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
      assert.match(src, /Starting from/);
      assert.match(src, /stay-calendar\.js/);
    }
    const property = fs.readFileSync(path.join(__dirname, '../guests/property.html'), 'utf8');
    assert.match(property, /public-blocked-dates/);
    assert.match(property, /UnitPriceSpecification/);
    assert.match(property, /minPrice/);
    assert.match(property, /if \(_selStart && _selEnd\)/);
    assert.match(property, /data\.available == null/);
    assert.match(property, /Pricing available on booking/);
    assert.doesNotMatch(property, /These dates are not available/);
  });

  it('keeps price-check from crashing on a duplicate property binding', () => {
    const src = fs.readFileSync(path.join(__dirname, '../netlify/functions/price-check.js'), 'utf8');
    assert.doesNotMatch(src, /const prop = pricedProp/);
    assert.match(src, /blockedDatesForProperty/);
    assert.match(src, /evaluateStay/);
  });
});

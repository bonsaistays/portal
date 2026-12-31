const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  eachDate,
  planRangeDates,
  rangeLabel,
} = require('../netlify/functions/lib/calendar-range');

describe('calendar date ranges', () => {
  it('builds an inclusive range across months and labels nights', () => {
    assert.deepEqual(eachDate('2026-03-30', '2026-04-02'), [
      '2026-03-30',
      '2026-03-31',
      '2026-04-01',
      '2026-04-02',
    ]);
    assert.equal(rangeLabel('2026-03-19', '2026-03-26'), 'Mar 19 to Mar 26 (8 nights)');
  });

  it('skips booked nights and keeps checkout day editable', () => {
    const plan = planRangeDates('2026-03-19', '2026-03-26', [{
      check_in: '2026-03-21',
      check_out: '2026-03-23',
      status: 'upcoming',
    }]);
    assert.deepEqual(plan.skipped, ['2026-03-21', '2026-03-22']);
    assert.equal(plan.apply.includes('2026-03-23'), true);
    assert.equal(plan.apply.length, 6);
  });
});

describe('block tag privacy', () => {
  it('keeps guest price-check from selecting block tags', () => {
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../netlify/functions/price-check.js'), 'utf8');
    assert.match(src, /select\('date, is_blocked, custom_price'\)/);
    assert.doesNotMatch(src, /block_tag/);
  });
});

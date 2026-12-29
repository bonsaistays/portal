const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { findDuplicatePairs, mergePatch } = require('../netlify/functions/lib/guesty-merge');

describe('duplicate merge', () => {
  it('pairs a guesty row with an ical row on the same property and dates', () => {
    const pairs = findDuplicatePairs([
      { id: 'g', property_id: 'p1', check_in: '2026-07-01', check_out: '2026-07-04', source: 'guesty', guesty_reservation_id: 'r1', status: 'upcoming', guest_email: 'a@example.com' },
      { id: 'i', property_id: 'p1', check_in: '2026-07-01T00:00:00Z', check_out: '2026-07-04T00:00:00Z', source: 'ical', ical_uid: 'uid-1', status: 'upcoming' },
    ]);
    assert.equal(pairs.length, 1);
    const patch = mergePatch(pairs[0].keep, pairs[0].drop);
    assert.equal(pairs[0].keep.id, 'g');
    assert.equal(patch.ical_uid, 'uid-1');
  });
});

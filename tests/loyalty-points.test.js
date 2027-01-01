const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { stayPoints, paidDollarsBeforeRedemption } = require('../netlify/functions/lib/loyalty-points');

describe('Bon Voyage stay points', () => {
  it('awards 1 point per whole dollar at Black', () => {
    assert.equal(stayPoints({ amount_paid_cents: 25099, tier: 'Black' }), 250);
  });

  it('uses the Gold and Platinum multipliers after flooring dollars', () => {
    assert.equal(stayPoints({ amount_paid_cents: 10000, tier: 'Gold' }), 125);
    assert.equal(stayPoints({ amount_paid_cents: 10000, tier: 'Platinum' }), 150);
  });

  it('adds redeemed points back so earning uses the pre-redemption total', () => {
    // $200 stay, 1000 Black points redeemed = $10 off, $190 charged.
    const booking = {
      amount_paid_cents: 19000,
      points_redeemed: 1000,
      tier: 'Black',
    };
    assert.equal(paidDollarsBeforeRedemption(booking), 200);
    assert.equal(stayPoints(booking), 200);
  });

  it('falls back to portal total_price in cents and Guesty total_price in dollars', () => {
    assert.equal(stayPoints({ total_price: 19999, source: 'portal', tier: 'Black' }), 199);
    assert.equal(stayPoints({ total_price: 812, source: 'guesty', tier: 'Gold' }), 1015);
  });

  it('floors a fractional tier product to a whole point', () => {
    // floor(101) * 1.25 = 126.25, stored as 126
    assert.equal(stayPoints({ amount_paid_cents: 10100, tier: 'Gold' }), 126);
  });
});

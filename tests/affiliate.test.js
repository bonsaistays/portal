const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const affiliate = require('../netlify/functions/lib/affiliate');

describe('affiliate program rules', () => {
  it('builds a code from the first name', () => {
    assert.equal(affiliate.codeFromFirstName('Daniel'), 'DANIEL10');
    assert.equal(affiliate.normalizeCode(' daniel-10 '), 'DANIEL10');
  });

  it('does not treat the $50 referral codes as affiliate codes', () => {
    assert.equal(affiliate.isReferralCode('BONSAI-AB12CD34'), true);
    assert.equal(affiliate.validPreferredCode('BONSAI99'), null);
  });

  it('applies only the largest single discount', () => {
    const affiliateWins = affiliate.chooseDiscount({
      baseCents: 10000,
      affiliatePercent: 10,
      pointsCents: 500,
      couponPercent: 0,
    });
    assert.equal(affiliateWins.winner, 'affiliate');
    assert.equal(affiliateWins.discountCents, 1000);

    const couponWins = affiliate.chooseDiscount({
      baseCents: 10000,
      affiliatePercent: 10,
      pointsCents: 0,
      couponPercent: 15,
    });
    assert.equal(couponWins.winner, 'coupon');
    assert.equal(couponWins.discountCents, 1500);
    assert.equal(couponWins.affiliateApplied, false);

    const pointsWin = affiliate.chooseDiscount({
      baseCents: 10000,
      affiliatePercent: 10,
      pointsCents: 2000,
      couponPercent: 0,
    });
    assert.equal(pointsWin.winner, 'points');
    assert.equal(pointsWin.affiliateApplied, false);
  });

  it('pays 10% of the net pre-tax amount', () => {
    assert.equal(affiliate.rewardCents(9000), 900);
  });

  it('records a draft terms version and a disclosure reminder', () => {
    assert.equal(affiliate.TERMS_VERSION, 'affiliate-terms-draft-3');
    assert.equal(affiliate.PAYOUT_MINIMUM_CENTS, 20000);
    assert.match(affiliate.DISCLOSURE_REMINDER, /earn a reward/);
  });

  it('keeps a share link for 30 days', () => {
    const now = Date.now();
    assert.equal(affiliate.refIsFresh(now - 29 * 24 * 60 * 60 * 1000, now), true);
    assert.equal(affiliate.refIsFresh(now - 31 * 24 * 60 * 60 * 1000, now), false);
  });
});

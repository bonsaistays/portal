const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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

  it('hooks shop rewards to orders and leaves the superseded migrations empty', () => {
    const dir = path.join(__dirname, '..', 'supabase', 'migrations');
    const live = fs.readFileSync(path.join(dir, '20270101060000_affiliate_program_live_schema.sql'), 'utf8');
    const oldProgram = fs.readFileSync(path.join(dir, '20261231190000_affiliate_program.sql'), 'utf8');
    const oldTerms = fs.readFileSync(path.join(dir, '20270101050000_affiliate_terms_acceptance.sql'), 'utf8');
    assert.match(live, /create trigger affiliate_sync_order_reward[\s\S]*on public\.orders/);
    assert.match(live, /create trigger affiliate_sync_booking_reward[\s\S]*on public\.bookings/);
    assert.match(live, /terms_accepted_at/);
    assert.match(live, /terms_version/);
    assert.doesNotMatch(live, /on public\.purchases/);
    assert.match(oldProgram, /Superseded by supabase\/migrations\/20270101060000_affiliate_program_live_schema\.sql/);
    assert.doesNotMatch(oldProgram, /create trigger/i);
    assert.match(oldTerms, /Superseded by supabase\/migrations\/20270101060000_affiliate_program_live_schema\.sql/);
    assert.doesNotMatch(oldTerms, /alter table/i);
  });
});

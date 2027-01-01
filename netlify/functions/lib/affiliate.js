/**
 * Affiliate program rules. Separate from the $50 refer-a-friend codes (BONSAI-...).
 *
 * Buyer discount is 10% of the pre-tax qualifying amount.
 * Reward is 10% of the net pre-tax amount after that discount.
 * Discounts do not stack: the single largest discount applies.
 */

const AFFILIATE_PERCENT = 10;
const TERMS_VERSION = 'affiliate-terms-draft-3';
const PAYOUT_MINIMUM_CENTS = 20000;
const DISCLOSURE_REMINDER = 'Whenever you share your code or link, clearly say you earn a reward, for example with "#ad", "#affiliate" or "I earn a commission if you book".';
const REF_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function normalizeCode(value) {
  return String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function isReferralCode(value) {
  return /^BONSAI-?/i.test(String(value || '').trim());
}

function codeFromFirstName(firstName) {
  const letters = String(firstName || '').toUpperCase().replace(/[^A-Z]/g, '');
  return (letters || 'BONSAI') + '10';
}

function validPreferredCode(value) {
  const code = normalizeCode(value);
  if (!code) return '';
  if (code.length < 4 || code.length > 16) return null;
  if (isReferralCode(code)) return null;
  return code;
}

function discountCents(baseCents, percent) {
  const base = Math.max(0, Math.round(Number(baseCents) || 0));
  const pct = Number(percent) || 0;
  if (pct <= 0) return 0;
  return Math.round(base * (pct / 100));
}

function chooseDiscount({ baseCents, affiliatePercent, pointsCents, couponPercent }) {
  const base = Math.max(0, Math.round(Number(baseCents) || 0));
  const affiliateCents = discountCents(base, affiliatePercent);
  const couponCents = discountCents(base, couponPercent);
  const points = Math.max(0, Math.round(Number(pointsCents) || 0));
  const best = Math.max(affiliateCents, couponCents, points);
  let winner = 'none';
  if (best > 0 && best === affiliateCents) winner = 'affiliate';
  else if (best > 0 && best === couponCents) winner = 'coupon';
  else if (best > 0 && best === points) winner = 'points';
  return {
    winner,
    discountCents: Math.min(best, Math.max(0, base - 100)),
    affiliateApplied: winner === 'affiliate',
  };
}

function rewardCents(netCents) {
  return discountCents(netCents, AFFILIATE_PERCENT);
}

function refIsFresh(savedAt, now) {
  const t = Number(savedAt);
  if (!Number.isFinite(t)) return false;
  return (now || Date.now()) - t <= REF_MAX_AGE_MS;
}

module.exports = {
  AFFILIATE_PERCENT,
  TERMS_VERSION,
  PAYOUT_MINIMUM_CENTS,
  DISCLOSURE_REMINDER,
  REF_MAX_AGE_MS,
  normalizeCode,
  isReferralCode,
  codeFromFirstName,
  validPreferredCode,
  discountCents,
  chooseDiscount,
  rewardCents,
  refIsFresh,
};

/**
 * Bon Voyage stay points.
 * floor(CAD dollars paid, before points redemption, excluding tax) × tier rate.
 * The product is floored so the integer points column never stores a fraction.
 */

const TIER_RATE = { Black: 1, Gold: 1.25, Platinum: 1.5 };
const REDEEM_RATE = { Classic: 100, Black: 100, Gold: 90, Platinum: 75 };

function tierRate(tier) {
  return TIER_RATE[tier] || TIER_RATE.Black;
}

function redeemRate(tier) {
  return REDEEM_RATE[tier] || REDEEM_RATE.Black;
}

function paidDollarsBeforeRedemption(booking) {
  const tier = booking.tier || 'Black';
  const redeemed = Number(booking.points_redeemed) || 0;
  const redeemedDollars = redeemed > 0 ? redeemed / redeemRate(tier) : 0;
  const paidCents = Number(booking.amount_paid_cents);
  if (Number.isFinite(paidCents) && paidCents > 0) {
    return paidCents / 100 + redeemedDollars;
  }
  const total = Number(booking.total_price);
  if (!Number.isFinite(total) || total <= 0) return 0;
  // Guesty stores total_price in dollars. Portal bookings store cents.
  if (booking.source === 'guesty') return total;
  return total / 100;
}

function stayPoints(booking) {
  const dollars = paidDollarsBeforeRedemption(booking);
  if (!(dollars > 0)) return 0;
  return Math.floor(Math.floor(dollars) * tierRate(booking.tier || 'Black'));
}

module.exports = {
  TIER_RATE,
  REDEEM_RATE,
  tierRate,
  paidDollarsBeforeRedemption,
  stayPoints,
};

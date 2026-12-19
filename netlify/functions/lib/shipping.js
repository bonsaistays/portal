/**
 * Bonsai Stays — shop shipping rules (the single source of truth).
 * Used by shipping-quote (cart estimate) and create-checkout-session (the real charge),
 * for BOTH the guest shop and the partner shop, so they always agree.
 *
 * Rates are in CAD, based on the total weight of the cart:
 *   Canada:         up to 10 kg $20 · over 10–20 kg $40 · over 20–40 kg $65 · over 40 kg $90
 *   United States:  the Canada rates + 60%
 * Free shipping when the merchandise total (after any partner discount) reaches
 *   Canada $400 · United States $800.
 *
 * Item weights come from products.weight_kg (admin only). A product with NO weight set is
 * assumed to weigh DEFAULT_WEIGHT_KG so shipping is never accidentally free; set 0 for items
 * that don't ship (e.g. gift cards).
 */

const DEFAULT_WEIGHT_KG = 1;
const US_MARKUP = 1.6;

const CA_TIERS = [
  { upTo: 10, cents: 2000, label: 'up to 10 kg' },
  { upTo: 20, cents: 4000, label: '10–20 kg' },
  { upTo: 40, cents: 6500, label: '20–40 kg' },
  { upTo: Infinity, cents: 9000, label: 'over 40 kg' },
];

const COUNTRIES = {
  CA: { code: 'CA', name: 'Canada', freeOverCents: 40000, tiers: CA_TIERS },
  US: {
    code: 'US', name: 'United States', freeOverCents: 80000,
    tiers: CA_TIERS.map((t) => ({ ...t, cents: Math.round(t.cents * US_MARKUP) })),
  },
};

const US_NOTICE = "We don't charge US taxes or duties on orders shipped to the United States. "
  + 'You are responsible for any US taxes, duties and fees due when your order enters the country.';

const normCountry = (c) => (String(c || '').toUpperCase() === 'US' ? 'US' : 'CA');
const productIdOf = (cartId) => String(cartId || '').split('::')[0];

// Price of one unit in cents after any partner discount — identical to what Stripe is charged.
function unitCents(price, discountPercent) {
  const mult = discountPercent > 0 && discountPercent <= 100 ? 1 - discountPercent / 100 : 1;
  return Math.round(Math.round(Number(price) * 100) * mult);
}

function weightOf(value) {
  if (value === null || value === undefined || value === '') return DEFAULT_WEIGHT_KG;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_WEIGHT_KG;
}

/**
 * items:   [{ id, price, qty }]  (id may be "productId::variant")
 * weights: { [productId]: weight_kg | null }
 */
function quote({ country, items, discountPercent, weights }) {
  const c = COUNTRIES[normCountry(country)];
  const list = (items || []).filter((i) => i && Number(i.qty) > 0);
  const merchandiseCents = list.reduce((s, i) => s + unitCents(i.price, discountPercent) * Math.floor(Number(i.qty)), 0);
  const totalWeightKg = list.reduce((s, i) => s + weightOf((weights || {})[productIdOf(i.id)]) * Math.floor(Number(i.qty)), 0);

  const base = {
    country: c.code, country_name: c.name,
    merchandise_cents: merchandiseCents,
    total_weight_kg: Math.round(totalWeightKg * 100) / 100,
    free_over_cents: c.freeOverCents,
    notice: c.code === 'US' ? US_NOTICE : null,
  };

  if (totalWeightKg === 0) {
    return { ...base, shipping_cents: 0, free: true, tier: 'nothing to ship', remaining_to_free_cents: 0 };
  }
  if (merchandiseCents >= c.freeOverCents) {
    return { ...base, shipping_cents: 0, free: true, tier: 'free shipping', remaining_to_free_cents: 0 };
  }
  const tier = c.tiers.find((t) => totalWeightKg <= t.upTo);
  return {
    ...base, shipping_cents: tier.cents, free: false, tier: tier.label,
    remaining_to_free_cents: c.freeOverCents - merchandiseCents,
  };
}

// Reads products.weight_kg with the service-role client. Any failure falls back to the default
// weight for every item (so a missing column never breaks checkout or makes shipping free).
async function loadWeights(sb, items) {
  const ids = [...new Set((items || []).map((i) => productIdOf(i.id)).filter(Boolean))];
  if (!ids.length) return {};
  try {
    const { data, error } = await sb.from('products').select('id, weight_kg').in('id', ids);
    if (error) throw error;
    const out = {};
    (data || []).forEach((r) => { out[String(r.id)] = r.weight_kg; });
    return out;
  } catch (e) {
    console.warn('Could not load product weights, using defaults:', e.message);
    return {};
  }
}

module.exports = {
  COUNTRIES, US_NOTICE, DEFAULT_WEIGHT_KG, normCountry, productIdOf, unitCents, weightOf, quote, loadWeights,
};

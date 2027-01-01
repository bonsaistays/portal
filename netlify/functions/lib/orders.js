/**
 * Bonsai Stays — shared order helpers (used by stripe-webhook, order-status, orders-admin).
 *
 * Env vars used here:
 *   SUPABASE_URL / SUPABASE_SERVICE_KEY — database access (service role)
 *   RESEND_API_KEY                      — email sending (resend.com)
 *   ORDER_FROM_EMAIL   (optional)       — default "Bonsai Stays <orders@bonsaistays.com>"
 *   ORDER_NOTIFY_EMAIL (optional)       — internal alert address, default info@bonsaistays.com
 *   SITE_URL           (optional)       — default https://bonsaistays.com
 */

const { createClient } = require('@supabase/supabase-js');
const { US_NOTICE } = require('./shipping');

const SITE   = (process.env.SITE_URL || 'https://bonsaistays.com').replace(/\/$/, '');
const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';
const NOTIFY = () => process.env.ORDER_NOTIFY_EMAIL || 'info@bonsaistays.com';

function supabase() {
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!key) throw new Error('SUPABASE_SERVICE_KEY is not set');
  return createClient(SB_URL, key, { auth: { persistSession: false } });
}

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const money = (cents, cur) =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency: String(cur || 'cad').toUpperCase() })
    .format((Number(cents) || 0) / 100);

const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';

// ── Stripe Checkout Session → order rows ─────────────────────────────────────
function orderFromSession(session) {
  const cd   = session.customer_details || {};
  const ship = session.shipping_details
    || (session.collected_information && session.collected_information.shipping_details)
    || null;
  const a  = (ship && ship.address) || cd.address || null;
  const td = session.total_details || {};
  const md = session.metadata || {};

  const items = ((session.line_items && session.line_items.data) || []).map((li) => {
    const prod = li.price && li.price.product && typeof li.price.product === 'object' ? li.price.product : null;
    const pmd  = (prod && prod.metadata) || {};
    const qty  = li.quantity || 1;
    const line = li.amount_subtotal != null ? li.amount_subtotal : (li.amount_total || 0);
    return {
      product_id: pmd.product_id || null,
      name:       li.description || (prod && prod.name) || 'Item',
      quantity:   qty,
      unit_cents: li.price && li.price.unit_amount != null ? li.price.unit_amount : Math.round(line / qty),
      line_cents: line,
    };
  });

  const order = {
    stripe_session_id:     session.id,
    stripe_payment_intent: typeof session.payment_intent === 'string'
      ? session.payment_intent
      : (session.payment_intent && session.payment_intent.id) || null,
    shop:                  md.shop || 'guest',
    discount_percent:      md.discount_percent ? Number(md.discount_percent) : null,
    customer_name:         cd.name || (ship && ship.name) || null,
    customer_email:        cd.email || session.customer_email || null,
    customer_phone:        cd.phone || null,
    shipping_name:         (ship && ship.name) || cd.name || null,
    shipping_address:      a ? {
      line1: a.line1 || null, line2: a.line2 || null, city: a.city || null,
      state: a.state || null, postal_code: a.postal_code || null, country: a.country || null,
    } : null,
    currency:       session.currency || 'cad',
    subtotal_cents: session.amount_subtotal || 0,
    shipping_cents: td.amount_shipping || 0,
    discount_cents: td.amount_discount || 0,
    tax_cents:      td.amount_tax || 0,
    total_cents:    session.amount_total || 0,
  };
  return { order, items };
}

// ── Tracking links ───────────────────────────────────────────────────────────
function buildTrackingUrl(carrier, number) {
  if (!number) return null;
  const n = encodeURIComponent(String(number).trim());
  switch (String(carrier || '').trim().toLowerCase()) {
    case 'canada post': return `https://www.canadapost-postescanada.ca/track-reperage/en#/search?searchFor=${n}`;
    case 'ups':         return `https://www.ups.com/track?tracknum=${n}`;
    case 'fedex':       return `https://www.fedex.com/fedextrack/?trknbr=${n}`;
    case 'purolator':   return `https://www.purolator.com/en/shipping/tracker?pin=${n}`;
    case 'dhl':         return `https://www.dhl.com/ca-en/home/tracking/tracking-express.html?submit=1&tracking-id=${n}`;
    default:            return null;
  }
}

const orderPageUrl = (order) => `${SITE}/guests/order.html?t=${order.public_token}`;

// ── What a customer is allowed to see ────────────────────────────────────────
function publicOrder(order, items) {
  const a = order.shipping_address || {};
  return {
    order_number: order.order_number,
    status:       order.status,
    created_at:   order.created_at,
    shipped_at:   order.shipped_at,
    delivered_at: order.delivered_at,
    carrier:      order.carrier,
    tracking_number: order.tracking_number,
    tracking_url: order.tracking_url || buildTrackingUrl(order.carrier, order.tracking_number),
    first_name:   firstName(order.customer_name),
    ship_to:      [a.city, a.state].filter(Boolean).join(', ') || null,
    currency:     order.currency,
    subtotal_cents: order.subtotal_cents,
    shipping_cents: order.shipping_cents,
    discount_cents: order.discount_cents,
    tax_cents:      order.tax_cents,
    total_cents:    order.total_cents,
    items: (items || []).map((i) => ({ name: i.name, quantity: i.quantity, line_cents: i.line_cents })),
  };
}

// ── Email ────────────────────────────────────────────────────────────────────
async function sendEmail({ to, subject, html, text, replyTo, from }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) { console.warn('RESEND_API_KEY not set — skipping email:', subject); return { skipped: true }; }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from:     from || process.env.ORDER_FROM_EMAIL || 'Bonsai Stays <orders@bonsaistays.com>',
      to:       Array.isArray(to) ? to : [to],
      subject, html, text,
      reply_to: replyTo || NOTIFY(),
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

function layout(heading, bodyHtml) {
  return `<!doctype html><html><body style="margin:0;background:#F5F3EF;font-family:Arial,Helvetica,sans-serif;color:#1C1C1A;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F3EF;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#FFFFFF;border-radius:12px;overflow:hidden;">
<tr><td style="padding:6px 32px;border-bottom:3px solid #C9A45A;"><img src="${SITE}/PhotosLogos/Logo%20Black.png" alt="Bonsai Stays" height="96" style="display:block;height:96px;width:auto;"></td></tr>
<tr><td style="padding:32px;">
<h1 style="margin:0 0 16px;font-family:Georgia,'Times New Roman',serif;font-size:24px;font-weight:600;color:#2C4A1E;">${esc(heading)}</h1>
${bodyHtml}
</td></tr>
<tr><td style="padding:20px 32px;background:#2C4A1E;color:#E8EFE2;font-size:12px;line-height:1.6;">Questions? Just reply to this email or write to <a href="mailto:info@bonsaistays.com" style="color:#E8CC8A;">info@bonsaistays.com</a>.<br>Bonsai Stays · <a href="${SITE}" style="color:#E8CC8A;">bonsaistays.com</a></td></tr>
</table></td></tr></table></body></html>`;
}

const button = (href, label) =>
  `<p style="margin:24px 0;"><a href="${esc(href)}" style="display:inline-block;background:#2C4A1E;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:13px 26px;border-radius:8px;">${esc(label)}</a></p>`;

function itemsTable(order, items) {
  const rows = items.map((i) => `<tr>
<td style="padding:10px 0;border-bottom:1px solid #EEE9DF;font-size:14px;">${esc(i.name)}</td>
<td style="padding:10px 8px;border-bottom:1px solid #EEE9DF;font-size:14px;text-align:center;color:#6B6B66;">× ${esc(i.quantity)}</td>
<td style="padding:10px 0;border-bottom:1px solid #EEE9DF;font-size:14px;text-align:right;">${money(i.line_cents, order.currency)}</td></tr>`).join('');
  const line = (label, cents, strong) => `<tr><td colspan="2" style="padding:6px 0;font-size:${strong ? 15 : 13}px;${strong ? 'font-weight:700;' : 'color:#6B6B66;'}">${label}</td><td style="padding:6px 0;text-align:right;font-size:${strong ? 15 : 13}px;${strong ? 'font-weight:700;' : 'color:#6B6B66;'}">${money(cents, order.currency)}</td></tr>`;
  const extra = [
    order.shipping_cents ? line('Shipping', order.shipping_cents) : '',
    order.discount_cents ? line('Discount', -order.discount_cents) : '',
    order.tax_cents      ? line('Tax', order.tax_cents) : '',
  ].join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 0;">${rows}
${line('Subtotal', order.subtotal_cents)}${extra}${line('Total', order.total_cents, true)}</table>`;
}

function addressLines(order) {
  const a = order.shipping_address || {};
  return [order.shipping_name, a.line1, a.line2,
    [a.city, a.state, a.postal_code].filter(Boolean).join(' '),
    a.country === 'CA' ? 'Canada' : a.country === 'US' ? 'United States' : a.country].filter(Boolean);
}
const isUS = (order) => ((order.shipping_address || {}).country || '') === 'US';
const addressHtml = (order) => addressLines(order).map(esc).join('<br>') || '—';

function customerConfirmationEmail(order, items) {
  const name = firstName(order.customer_name);
  const link = orderPageUrl(order);
  const html = layout(`Thank you${name ? ', ' + name : ''}!`, `
<p style="margin:0 0 18px;font-size:15px;line-height:1.6;">We've received your payment and we're getting order <strong>#${esc(order.order_number)}</strong> ready. We'll email you again as soon as it ships.</p>
${itemsTable(order, items)}
<h3 style="margin:28px 0 6px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#6B6B66;">Shipping to</h3>
<p style="margin:0;font-size:14px;line-height:1.6;">${addressHtml(order)}</p>
${isUS(order) ? `<p style="margin:18px 0 0;padding:12px 14px;background:#FEF3E2;border:1px solid #E8CC8A;border-radius:8px;font-size:13px;line-height:1.55;color:#8A5C0E;">${esc(US_NOTICE)}</p>` : ''}
${button(link, 'Track your order')}
<p style="margin:0;font-size:12px;color:#6B6B66;">Bookmark that link — it always shows the latest status of your order.</p>
<p style="margin:18px 0 0;font-size:12px;line-height:1.55;color:#6B6B66;">Returns: eligible unused items in original condition may be returned within 30 days of delivery. The customer pays for return shipping. Opened toiletries and personal care products cannot be returned for hygiene reasons.</p>
<p style="margin:8px 0 0;font-size:12px;line-height:1.55;color:#6B6B66;">Damaged, defective or incorrect items: contact us within 2 days of delivery with your order number and photos, and we will arrange a replacement or refund as appropriate, at no return shipping cost to you. <a href="${SITE}/terms.html" style="color:#2C4A1E;">Terms of Service</a></p>`);
  const text = [`Thank you${name ? ', ' + name : ''}!`, '',
    `We've received your payment for order #${order.order_number}.`, '',
    ...items.map((i) => `${i.quantity} x ${i.name} — ${money(i.line_cents, order.currency)}`),
    `Total: ${money(order.total_cents, order.currency)}`, '',
    'Shipping to:', ...addressLines(order), '', ...(isUS(order) ? [US_NOTICE, ''] : []), `Track your order: ${link}`, '',
    'Returns: eligible unused items in original condition may be returned within 30 days of delivery. The customer pays for return shipping. Opened toiletries and personal care products cannot be returned for hygiene reasons.',
    'Damaged, defective or incorrect items: contact us within 2 days of delivery with your order number and photos, and we will arrange a replacement or refund as appropriate, at no return shipping cost to you.',
    `Terms: ${SITE}/terms.html`].join('\n');
  return { subject: `Order #${order.order_number} confirmed — Bonsai Stays`, html, text };
}

function ownerNotificationEmail(order, items) {
  const portal = `${SITE}/portal/orders.html`;
  const stripe = order.stripe_payment_intent ? `https://dashboard.stripe.com/payments/${order.stripe_payment_intent}` : null;
  const html = layout(`New order #${order.order_number}`, `
<p style="margin:0 0 6px;font-size:15px;"><strong>${money(order.total_cents, order.currency)}</strong> · ${esc(order.shop === 'partner' ? 'Partner shop' : 'Guest shop')}${order.discount_percent ? ' · ' + esc(order.discount_percent) + '% partner discount' : ''}</p>
<p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#444;">
<strong>${esc(order.customer_name || '—')}</strong><br>
<a href="mailto:${esc(order.customer_email)}">${esc(order.customer_email || '—')}</a>${order.customer_phone ? '<br>' + esc(order.customer_phone) : ''}</p>
${itemsTable(order, items)}
<h3 style="margin:28px 0 6px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#6B6B66;">Ship to</h3>
<p style="margin:0;font-size:14px;line-height:1.6;">${addressHtml(order)}</p>
${button(portal, 'Open in orders portal')}
${stripe ? `<p style="margin:0;font-size:12px;"><a href="${esc(stripe)}" style="color:#6B6B66;">View payment in Stripe</a></p>` : ''}
<p style="margin:18px 0 0;font-size:12px;line-height:1.55;color:#6B6B66;">Returns policy: <a href="${SITE}/terms.html" style="color:#2C4A1E;">${SITE}/terms.html</a></p>`);
  const text = [`New order #${order.order_number} — ${money(order.total_cents, order.currency)}`,
    `${order.customer_name || ''} <${order.customer_email || ''}> ${order.customer_phone || ''}`, '',
    ...items.map((i) => `${i.quantity} x ${i.name} — ${money(i.line_cents, order.currency)}`), '',
    'Ship to:', ...addressLines(order), '', `Portal: ${portal}`, `Returns policy: ${SITE}/terms.html`].join('\n');
  return { subject: `New order #${order.order_number} — ${money(order.total_cents, order.currency)}`, html, text };
}

function shippedEmail(order, items) {
  const track = order.tracking_url || buildTrackingUrl(order.carrier, order.tracking_number);
  const link  = orderPageUrl(order);
  const name  = firstName(order.customer_name);
  const html = layout('Your order is on its way', `
<p style="margin:0 0 18px;font-size:15px;line-height:1.6;">${name ? esc(name) + ', g' : 'G'}ood news — order <strong>#${esc(order.order_number)}</strong> has shipped.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="background:#F5F3EF;border-radius:8px;width:100%;"><tr><td style="padding:16px 18px;font-size:14px;line-height:1.7;">
${order.carrier ? `<strong>Carrier:</strong> ${esc(order.carrier)}<br>` : ''}
${order.tracking_number ? `<strong>Tracking number:</strong> ${esc(order.tracking_number)}` : ''}
</td></tr></table>
${track ? button(track, 'Track your package') : ''}
<p style="margin:0 0 6px;font-size:14px;"><a href="${esc(link)}" style="color:#2C4A1E;">View your order</a></p>
<h3 style="margin:24px 0 6px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#6B6B66;">Shipping to</h3>
<p style="margin:0;font-size:14px;line-height:1.6;">${addressHtml(order)}</p>
<p style="margin:18px 0 0;font-size:12px;line-height:1.55;color:#6B6B66;">Returns: eligible unused items in original condition may be returned within 30 days of delivery. The customer pays for return shipping. Opened toiletries and personal care products cannot be returned for hygiene reasons.</p>
<p style="margin:8px 0 0;font-size:12px;line-height:1.55;color:#6B6B66;">Damaged, defective or incorrect items: contact us within 2 days of delivery with your order number and photos, and we will arrange a replacement or refund as appropriate, at no return shipping cost to you. <a href="${SITE}/terms.html" style="color:#2C4A1E;">Terms of Service</a></p>`);
  const text = [`Your order #${order.order_number} has shipped.`,
    order.carrier ? `Carrier: ${order.carrier}` : '',
    order.tracking_number ? `Tracking number: ${order.tracking_number}` : '',
    track ? `Track your package: ${track}` : '', `View your order: ${link}`, '',
    'Returns: eligible unused items in original condition may be returned within 30 days of delivery. The customer pays for return shipping. Opened toiletries and personal care products cannot be returned for hygiene reasons.',
    'Damaged, defective or incorrect items: contact us within 2 days of delivery with your order number and photos, and we will arrange a replacement or refund as appropriate, at no return shipping cost to you.',
    `Terms: ${SITE}/terms.html`].filter(Boolean).join('\n');
  return { subject: `Your Bonsai Stays order #${order.order_number} has shipped`, html, text };
}

module.exports = {
  SITE, supabase, esc, money, orderFromSession, buildTrackingUrl, publicOrder, orderPageUrl,
  sendEmail, customerConfirmationEmail, ownerNotificationEmail, shippedEmail, notifyAddress: NOTIFY,
  layout, button,
};

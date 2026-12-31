/**
 * Idempotent confirmation of a paid portal booking.
 * Deducts loyalty points once. Does not talk to Guesty.
 */

async function sbJson(fetchImpl, url, headers, init) {
  const res = await fetchImpl(url, { headers, ...(init || {}) });
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  return { ok: res.ok, status: res.status, data, text };
}

async function confirmPaidBooking(opts) {
  const fetchImpl = opts.fetchImpl || fetch;
  const sbUrl = opts.sbUrl;
  const sbHeaders = opts.sbHeaders;
  const bookingId = opts.bookingId;
  const session = opts.session || {};

  const bookingRes = await sbJson(
    fetchImpl,
    `${sbUrl}/rest/v1/bookings?id=eq.${encodeURIComponent(bookingId)}&select=*&limit=1`,
    sbHeaders,
  );
  const bookings = Array.isArray(bookingRes.data) ? bookingRes.data : [];
  if (!bookings.length) {
    const err = new Error('Booking not found');
    err.status = 404;
    throw err;
  }

  const booking = bookings[0];
  const alreadyConfirmed = booking.status === 'confirmed';
  const paidCents = Number(session.amount_total);
  const patch = {};

  if (!alreadyConfirmed) patch.status = 'confirmed';
  if (Number.isFinite(paidCents) && paidCents > 0 && booking.amount_paid_cents !== paidCents) {
    patch.amount_paid_cents = paidCents;
  }
  if (session.id && !booking.stripe_checkout_session_id) {
    patch.stripe_checkout_session_id = session.id;
  }
  const paymentIntent = typeof session.payment_intent === 'string'
    ? session.payment_intent
    : session.payment_intent?.id;
  if (paymentIntent && !booking.stripe_payment_intent_id) {
    patch.stripe_payment_intent_id = paymentIntent;
  }
  if (!booking.currency) patch.currency = 'CAD';

  if (Object.keys(patch).length) {
    const updateRes = await fetchImpl(
      `${sbUrl}/rest/v1/bookings?id=eq.${encodeURIComponent(bookingId)}`,
      {
        method: 'PATCH',
        headers: { ...sbHeaders, Prefer: 'return=minimal' },
        body: JSON.stringify(patch),
      },
    );
    if (!updateRes.ok) {
      const t = await updateRes.text();
      throw new Error('Failed to confirm booking: ' + t.slice(0, 200));
    }
    Object.assign(booking, patch);
  }

  if (!alreadyConfirmed && booking.member_id && booking.points_redeemed > 0) {
    const memRes = await sbJson(
      fetchImpl,
      `${sbUrl}/rest/v1/members?id=eq.${encodeURIComponent(booking.member_id)}&select=points&limit=1`,
      sbHeaders,
    );
    const members = Array.isArray(memRes.data) ? memRes.data : [];
    if (members.length) {
      const newPoints = Math.max(0, (members[0].points || 0) - booking.points_redeemed);
      await fetchImpl(
        `${sbUrl}/rest/v1/members?id=eq.${encodeURIComponent(booking.member_id)}`,
        { method: 'PATCH', headers: sbHeaders, body: JSON.stringify({ points: newPoints }) },
      );
      await fetchImpl(`${sbUrl}/rest/v1/points_history`, {
        method: 'POST',
        headers: sbHeaders,
        body: JSON.stringify({
          member_id: booking.member_id,
          points: -booking.points_redeemed,
          description: `Redeemed on booking (check-in ${String(booking.check_in || '').split('T')[0]})`,
          booking_id: bookingId,
        }),
      });
    }
  }

  return { booking, alreadyConfirmed };
}

module.exports = {
  confirmPaidBooking,
};

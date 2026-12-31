/**
 * Admin alert when a paid booking still cannot be pushed to Guesty.
 * Uses the existing Resend admin email path. Never includes tokens.
 */

const { sendEmail, notifyAddress, layout, esc } = require('./orders');

async function alertGuestyPushFailure({ booking, property, error, attempts }) {
  const to = notifyAddress();
  const bookingId = booking?.id || 'unknown';
  const propertyName = property?.name || booking?.property_id || 'a property';
  const checkIn = String(booking?.check_in || '').slice(0, 10);
  const checkOut = String(booking?.check_out || '').slice(0, 10);
  const portal = `https://bonsaistays.com/portal/booking.html?id=${encodeURIComponent(bookingId)}`;
  const subject = `Guesty push failed for booking ${bookingId}`;
  const html = layout('Guesty reservation push failed', `
<p style="margin:0 0 12px;font-size:15px;line-height:1.6;">A paid Bonsai Direct booking is confirmed in the portal, but Guesty still does not have the reservation after ${esc(String(attempts))} attempts. Dates may still be open on Airbnb/VRBO until this is fixed.</p>
<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">
<strong>Booking:</strong> ${esc(bookingId)}<br>
<strong>Property:</strong> ${esc(propertyName)}<br>
<strong>Dates:</strong> ${esc(checkIn)} → ${esc(checkOut)}<br>
<strong>Error:</strong> ${esc(error || 'unknown')}
</p>
<p style="margin:0;"><a href="${esc(portal)}" style="color:#2C4A1E;">Open booking in the portal</a></p>`);
  const text = [
    'Guesty reservation push failed',
    `Booking: ${bookingId}`,
    `Property: ${propertyName}`,
    `Dates: ${checkIn} → ${checkOut}`,
    `Attempts: ${attempts}`,
    `Error: ${error || 'unknown'}`,
    portal,
  ].join('\n');

  return sendEmail({ to, subject, html, text });
}

module.exports = { alertGuestyPushFailure };

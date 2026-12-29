/**
 * Optional guest experience link email after a booking sync.
 * Disabled unless GUEST_LINK_EMAIL_ENABLED=true.
 * Never logs guest email, name, or token.
 */

const SITE = (process.env.SITE_URL || 'https://bonsaistays.com').replace(/\/$/, '');

function emailEnabled() {
  return String(process.env.GUEST_LINK_EMAIL_ENABLED || '').toLowerCase() === 'true';
}

function guestLink(token) {
  return `${SITE}/portal/guest/?token=${encodeURIComponent(token)}`;
}

function draftEmail(token) {
  const link = guestLink(token);
  const subject = 'Your Bonsai Stays guest link';
  const text = [
    'Hello,',
    '',
    'Your stay with Bonsai Stays is confirmed.',
    'Use this private link to open your guest guide and complete pre-arrival details:',
    '',
    link,
    '',
    'This link is unique to your booking. Please do not share it.',
    '',
    'Bonsai Stays',
  ].join('\n');
  const html = `<p>Hello,</p>
<p>Your stay with Bonsai Stays is confirmed.</p>
<p>Use this private link to open your guest guide and complete pre-arrival details:</p>
<p><a href="${link}">${link}</a></p>
<p>This link is unique to your booking. Please do not share it.</p>
<p>Bonsai Stays</p>`;
  return { subject, text, html, link };
}

async function sendResendEmail({ to, subject, html, text }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { skipped: true, reason: 'missing_resend_key' };
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: process.env.GUEST_FROM_EMAIL || 'Bonsai Stays <guests@bonsaistays.com>',
      to: [to],
      subject,
      html,
      text,
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}`);
  return { sent: true };
}

/**
 * Send once per booking when the flag is on and a guest email exists.
 * @returns {Promise<{ sent?: boolean, skipped?: string }>}
 */
async function maybeSendGuestLinkEmail(sb, booking) {
  if (!emailEnabled()) return { skipped: 'disabled' };
  if (!booking?.id || !booking.guest_email || !booking.token) return { skipped: 'incomplete' };
  if (booking.guest_link_email_sent_at) return { skipped: 'already_sent' };
  if (String(booking.status || '') === 'cancelled') return { skipped: 'cancelled' };

  const draft = draftEmail(booking.token);
  const result = await sendResendEmail({
    to: booking.guest_email,
    subject: draft.subject,
    html: draft.html,
    text: draft.text,
  });
  if (result.skipped) return { skipped: result.reason };

  const { error } = await sb
    .from('bookings')
    .update({ guest_link_email_sent_at: new Date().toISOString() })
    .eq('id', booking.id)
    .is('guest_link_email_sent_at', null);
  if (error) throw new Error('Could not record guest link email');
  return { sent: true };
}

module.exports = {
  emailEnabled,
  guestLink,
  draftEmail,
  maybeSendGuestLinkEmail,
};

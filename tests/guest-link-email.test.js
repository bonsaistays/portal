const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { emailEnabled, guestLink, draftEmail, maybeSendGuestLinkEmail } = require('../netlify/functions/lib/guest-link-email');

describe('guest link email', () => {
  it('stays disabled unless the flag is true', () => {
    const previous = process.env.GUEST_LINK_EMAIL_ENABLED;
    delete process.env.GUEST_LINK_EMAIL_ENABLED;
    assert.equal(emailEnabled(), false);
    process.env.GUEST_LINK_EMAIL_ENABLED = 'true';
    assert.equal(emailEnabled(), true);
    if (previous == null) delete process.env.GUEST_LINK_EMAIL_ENABLED;
    else process.env.GUEST_LINK_EMAIL_ENABLED = previous;
  });

  it('builds the stay link from the booking token', () => {
    assert.equal(
      guestLink('abc123tokenvalue'),
      'https://bonsaistays.com/portal/guest/?token=abc123tokenvalue',
    );
    const draft = draftEmail('abc123tokenvalue');
    assert.match(draft.subject, /guest link/i);
    assert.match(draft.text, /portal\/guest\/\?token=abc123tokenvalue/);
  });

  it('does not send when the flag is off or the email was already sent', async () => {
    delete process.env.GUEST_LINK_EMAIL_ENABLED;
    const skipped = await maybeSendGuestLinkEmail({}, {
      id: '1',
      token: 'abc123tokenvalue',
      guest_email: 'guest@example.com',
    });
    assert.equal(skipped.skipped, 'disabled');

    process.env.GUEST_LINK_EMAIL_ENABLED = 'true';
    const already = await maybeSendGuestLinkEmail({}, {
      id: '1',
      token: 'abc123tokenvalue',
      guest_email: 'guest@example.com',
      guest_link_email_sent_at: '2026-12-29T00:00:00.000Z',
    });
    assert.equal(already.skipped, 'already_sent');
    delete process.env.GUEST_LINK_EMAIL_ENABLED;
  });
});

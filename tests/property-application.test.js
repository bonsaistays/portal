const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  validateApplication,
  detectImageType,
  mimeMatchesMagic,
  canTransition,
  stripSecrets,
  notifyAddress,
  hubPropertyDraft,
  signToken,
  verifyToken,
  honeypotTripped,
} = require('../netlify/functions/lib/property-application');
const upload = require('../netlify/functions/property-application-upload');

function jpeg() {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
}
function png() {
  return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
}
function webp() {
  return Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP')]);
}

describe('property application validation', () => {
  it('requires owner, property, rooms, and a photo or cover URL', () => {
    const result = validateApplication({});
    assert.equal(result.ok, false);
    assert.ok(result.errors.includes('A valid email is required'));
    assert.ok(result.errors.includes('Property name is required'));
  });

  it('accepts a complete application and strips secrets', () => {
    const result = validateApplication({
      owner_first_name: 'Jane',
      owner_last_name: 'Doe',
      owner_email: 'Jane@Example.com',
      owner_phone: '4165550100',
      prop_name: 'Birchwood',
      address: '12 Lake Rd',
      city: 'Port Carling',
      bedrooms: 3,
      bathrooms: 2,
      max_guests: 6,
      cover_photo_url: 'https://example.com/cover.jpg',
      listing_agreement_accepted: true,
      listing_agreement_accepted_at: '2027-01-01T14:00:00.000Z',
      wifi_password: 'secret',
      door_code: '1234',
      alarm_code: '9999',
    });
    assert.equal(result.ok, true);
    assert.equal(result.application.owner_email, 'jane@example.com');
    assert.equal(result.application.listing_agreement_accepted, true);
    assert.equal(result.application.listing_agreement_accepted_at, '2027-01-01T14:00:00.000Z');
    assert.equal(result.application.wifi_password, undefined);
    assert.equal(result.application.door_code, undefined);
    assert.equal(stripSecrets({ wifi_password: 'x', city: 'A' }).wifi_password, undefined);
  });

  it('requires Property Listing Agreement acceptance on submit', () => {
    const result = validateApplication({
      owner_first_name: 'Jane',
      owner_last_name: 'Doe',
      owner_email: 'jane@example.com',
      owner_phone: '4165550100',
      prop_name: 'Birchwood',
      address: '12 Lake Rd',
      city: 'Port Carling',
      bedrooms: 3,
      bathrooms: 2,
      max_guests: 6,
      cover_photo_url: 'https://example.com/cover.jpg',
    });
    assert.equal(result.ok, false);
    assert.ok(result.errors.includes('Property Listing Agreement acceptance is required'));
  });

  it('rejects more than 30 photos', () => {
    const photos = Array.from({ length: 31 }, (_, i) => ({ path: `applications/draft1234/p${i}.jpg` }));
    const result = validateApplication({
      owner_name: 'Jane Doe',
      owner_email: 'jane@example.com',
      owner_phone: '1',
      prop_name: 'A',
      address: 'B',
      city: 'C',
      bedrooms: 1,
      bathrooms: 1,
      max_guests: 2,
      photos,
    });
    assert.equal(result.application.photos.length, 30);
  });
});

describe('image magic bytes', () => {
  it('detects jpeg png and webp', () => {
    assert.equal(detectImageType(jpeg()), 'image/jpeg');
    assert.equal(detectImageType(png()), 'image/png');
    assert.equal(detectImageType(webp()), 'image/webp');
    assert.equal(detectImageType(Buffer.from('not-an-image!!')), null);
  });

  it('rejects a declared type that does not match the bytes', () => {
    const check = mimeMatchesMagic('image/png', jpeg());
    assert.equal(check.ok, false);
  });
});

describe('status transitions', () => {
  it('allows pending to approved denied or needs_info', () => {
    assert.equal(canTransition('pending', 'approved'), true);
    assert.equal(canTransition('pending', 'denied'), true);
    assert.equal(canTransition('needs_info', 'approved'), true);
    assert.equal(canTransition('approved', 'denied'), false);
    assert.equal(canTransition('denied', 'pending'), false);
  });
});

describe('tokens honeypot notify and hub mapping', () => {
  it('round-trips a signed resume token', () => {
    process.env.APPLICATION_TOKEN_SECRET = 'test-secret-for-tokens';
    const token = signToken({ draft_id: 'drafthub01' }, 60_000);
    const payload = verifyToken(token);
    assert.equal(payload.draft_id, 'drafthub01');
    assert.equal(verifyToken(token + 'x'), null);
  });

  it('treats a filled honeypot as spam', () => {
    assert.equal(honeypotTripped({ website: 'http://spam.test' }), true);
    assert.equal(honeypotTripped({}), false);
  });

  it('defaults staff notify address to info@bonsaistays.com', () => {
    const prev = process.env.APPLICATION_NOTIFY_EMAIL;
    delete process.env.APPLICATION_NOTIFY_EMAIL;
    assert.equal(notifyAddress(), 'info@bonsaistays.com');
    process.env.APPLICATION_NOTIFY_EMAIL = 'ops@example.com';
    assert.equal(notifyAddress(), 'ops@example.com');
    if (prev == null) delete process.env.APPLICATION_NOTIFY_EMAIL;
    else process.env.APPLICATION_NOTIFY_EMAIL = prev;
  });

  it('maps an approved application to a draft hub property without secrets', () => {
    const draft = hubPropertyDraft({
      prop_name: 'Birchwood',
      address: '12 Lake Rd',
      city: 'Port Carling',
      province: 'ON',
      postal_code: 'P0C 1J0',
      country: 'Canada',
      owner_name: 'Jane Doe',
      owner_email: 'jane@example.com',
      owner_phone: '416',
      parking_notes: 'Driveway',
      wifi_name: 'CottageGuest',
      bedrooms: 3,
      bathrooms: 2,
      has_hot_tub: true,
      beds: [{ type: 'queen', count: 2 }],
    });
    assert.equal(draft.name, 'Birchwood');
    assert.equal(draft.wifi_password, undefined);
    assert.equal(draft.entry_code, undefined);
    assert.ok(draft.archived_at);
    assert.equal(draft.rooms.bedrooms, 3);
    assert.equal(draft.linen_config.beds[0].type, 'queen');
  });
});

describe('upload function guards', () => {
  it('rejects a missing draft id and a bad mime type', async () => {
    const missing = await upload.handler({
      httpMethod: 'POST',
      headers: {},
      body: JSON.stringify({ action: 'sign', mime: 'image/jpeg', size: 100 }),
    });
    assert.equal(missing.statusCode, 400);

    const badMime = await upload.handler({
      httpMethod: 'POST',
      headers: {},
      body: JSON.stringify({ action: 'sign', draft_id: 'draftid01', mime: 'application/pdf', size: 100 }),
    });
    assert.equal(badMime.statusCode, 400);
  });

  it('swallows honeypot submissions', async () => {
    const res = await upload.handler({
      httpMethod: 'POST',
      headers: {},
      body: JSON.stringify({ website: 'http://spam.test', draft_id: 'draftid01' }),
    });
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /skipped/);
  });
});

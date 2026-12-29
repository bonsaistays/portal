const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { verifySvixSignature } = require('../netlify/functions/lib/svix-verify');

describe('svix verify', () => {
  it('accepts a valid signature and rejects a bad one', () => {
    const secret = 'whsec_' + Buffer.from('test-secret-bytes-123456').toString('base64');
    const rawBody = '{"event":"reservation.created.v2"}';
    const svixId = 'msg_123';
    const svixTimestamp = String(Math.floor(Date.now() / 1000));
    const key = Buffer.from(secret.slice(6), 'base64');
    const sig = crypto.createHmac('sha256', key).update(`${svixId}.${svixTimestamp}.${rawBody}`).digest('base64');

    const ok = verifySvixSignature({
      secret,
      rawBody,
      headers: {
        'svix-id': svixId,
        'svix-timestamp': svixTimestamp,
        'svix-signature': `v1,${sig}`,
      },
    });
    assert.equal(ok.ok, true);

    const bad = verifySvixSignature({
      secret,
      rawBody,
      headers: {
        'svix-id': svixId,
        'svix-timestamp': svixTimestamp,
        'svix-signature': 'v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      },
    });
    assert.equal(bad.ok, false);
  });
});

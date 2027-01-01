/**
 * Issue signed upload URLs for owner application photos.
 * Files land in the private listing-uploads bucket. Service key stays on the server.
 *
 * POST { action:'sign', draft_id, filename, mime, size, website }
 * POST { action:'confirm', draft_id, path, mime }
 */

const { adminClient } = require('./lib/admin-auth');
const {
  BUCKET, MAX_PHOTOS, MAX_PHOTO_BYTES, ALLOWED_MIME, SIGNED_UPLOAD_TTL_SEC,
  json, clientIp, rateLimit, honeypotTripped, mimeMatchesMagic,
} = require('./lib/property-application');

function extFor(mime) {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

function safeDraftId(value) {
  const id = String(value || '').trim();
  return /^[a-zA-Z0-9_-]{8,80}$/.test(id) ? id : '';
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: json(204, {}).headers, body: '' };
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });

  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch { return json(400, { error: 'Invalid JSON' }); }

  if (honeypotTripped(body)) return json(200, { ok: true, skipped: true });

  const ip = clientIp(event);
  if (!rateLimit(ip, 'application-upload', 40, 60 * 60 * 1000)) {
    return json(429, { error: 'Too many uploads. Please wait and try again.' });
  }

  const draftId = safeDraftId(body.draft_id);
  if (!draftId) return json(400, { error: 'Missing draft id' });

  if (body.action !== 'confirm') {
    const mime = String(body.mime || '').toLowerCase();
    const size = Number(body.size) || 0;
    if (!ALLOWED_MIME.has(mime)) return json(400, { error: 'Photos must be JPEG, PNG, or WebP' });
    if (size <= 0 || size > MAX_PHOTO_BYTES) return json(400, { error: 'Each photo must be 10 MB or smaller' });
  }

  const sb = adminClient();
  if (!sb) return json(500, { error: 'Server not configured' });

  if (body.action === 'confirm') {
    const path = String(body.path || '');
    if (!path.startsWith(`applications/${draftId}/`) || path.includes('..')) {
      return json(400, { error: 'Invalid photo path' });
    }
    const { data, error } = await sb.storage.from(BUCKET).download(path);
    if (error || !data) return json(400, { error: 'Upload was not found' });
    const buffer = Buffer.from(await data.arrayBuffer());
    if (buffer.length > MAX_PHOTO_BYTES) {
      await sb.storage.from(BUCKET).remove([path]);
      return json(400, { error: 'Each photo must be 10 MB or smaller' });
    }
    const check = mimeMatchesMagic(body.mime, buffer);
    if (!check.ok) {
      await sb.storage.from(BUCKET).remove([path]);
      return json(400, { error: check.error });
    }
    return json(200, { ok: true, path, mime: check.mime, size: buffer.length });
  }

  const mime = String(body.mime || '').toLowerCase();

  const { data: existing } = await sb.storage.from(BUCKET).list(`applications/${draftId}`, { limit: MAX_PHOTOS + 5 });
  if ((existing || []).filter((f) => f.name && f.name !== 'owner').length >= MAX_PHOTOS) {
    return json(400, { error: 'You can upload up to 30 photos' });
  }

  const kind = body.kind === 'owner' ? 'owner' : 'photo';
  const filename = `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extFor(mime)}`;
  const path = `applications/${draftId}/${filename}`;

  const { data, error } = await sb.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data?.signedUrl) {
    console.error('signed upload failed', error?.message);
    return json(500, { error: 'Could not start upload' });
  }

  return json(200, {
    path,
    token: data.token,
    signedUrl: data.signedUrl,
    expiresIn: SIGNED_UPLOAD_TTL_SEC,
    bucket: BUCKET,
  });
};

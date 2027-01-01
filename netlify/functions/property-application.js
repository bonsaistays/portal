/**
 * Owner application drafts, resume links, submit-to-hub, and signed photo reads.
 *
 * POST { action:'save_draft', draft_id, answers, website }
 * POST { action:'resume_email', draft_id, email }
 * GET  ?resume=TOKEN
 * POST { action:'submit', draft_id, answers, website }
 * POST { action:'sign_photos', paths }  Authorization: Bearer <HUB_APPLICATION_INGEST_SECRET>
 */

const { adminClient } = require('./lib/admin-auth');
const { sendEmail, layout, esc } = require('./lib/orders');
const {
  BUCKET, json, clientIp, rateLimit, honeypotTripped, validateApplication,
  signToken, verifyToken, notifyAddress, hubIngestUrl, hubIngestSecret, secretsEqual,
} = require('./lib/property-application');

function siteUrl() {
  return String(process.env.SITE_URL || 'https://bonsaistays.com').replace(/\/$/, '');
}

function safeDraftId(value) {
  const id = String(value || '').trim();
  return /^[a-zA-Z0-9_-]{8,80}$/.test(id) ? id : '';
}

async function signedPhotoUrls(sb, paths) {
  const clean = (paths || []).filter((p) => typeof p === 'string' && p.startsWith('applications/') && !p.includes('..')).slice(0, 40);
  if (!clean.length) return [];
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrls(clean, 60 * 30);
  if (error) throw error;
  return (data || []).map((row) => ({ path: row.path, url: row.signedUrl || row.signedURL || null }));
}

async function notifyStaff(application, applicationId) {
  const to = notifyAddress();
  const subject = `New property application: ${application.prop_name || 'Untitled'} — ${application.owner_name || application.owner_email}`;
  const html = layout('New property application', `
<p style="margin:0 0 12px;font-size:15px;line-height:1.6;">A property owner sent a full listing application. Review it in Housekeeping Hub under Inquiries.</p>
<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">
<strong>Owner:</strong> ${esc(application.owner_name)}<br>
<strong>Email:</strong> ${esc(application.owner_email)}<br>
<strong>Phone:</strong> ${esc(application.owner_phone || '—')}<br>
<strong>Property:</strong> ${esc(application.prop_name)}<br>
<strong>Location:</strong> ${esc([application.address, application.city, application.region].filter(Boolean).join(', '))}<br>
<strong>Hub id:</strong> ${esc(applicationId || 'pending')}
</p>`);
  const text = [
    'New property application',
    `Owner: ${application.owner_name}`,
    `Email: ${application.owner_email}`,
    `Property: ${application.prop_name}`,
    `Location: ${[application.city, application.region].filter(Boolean).join(', ')}`,
  ].join('\n');
  return sendEmail({ to, subject, html, text, replyTo: application.owner_email });
}

async function sendResumeEmail(email, token) {
  const link = `${siteUrl()}/partners/list-your-property.html?resume=${encodeURIComponent(token)}`;
  const html = layout('Finish your property application', `
<p style="margin:0 0 12px;font-size:15px;line-height:1.6;">You asked us to save your Bonsai Stays listing application. Use the link below to pick up where you left off. It expires in 7 days.</p>
<p style="margin:24px 0;"><a href="${esc(link)}" style="display:inline-block;background:#2C4A1E;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:13px 26px;border-radius:8px;">Continue application</a></p>
<p style="margin:0;font-size:13px;color:#6B6B66;">If you did not request this, you can ignore the email.</p>`);
  return sendEmail({
    to: email,
    subject: 'Continue your Bonsai Stays property application',
    html,
    text: `Continue your application: ${link}`,
  });
}

async function postToHub(payload) {
  const secret = hubIngestSecret();
  const url = hubIngestUrl();
  if (!secret) return { ok: false, error: 'Hub ingest is not configured' };
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${secret}`,
      'X-Bonsai-Ingest-Secret': secret,
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let body = {};
  try { body = JSON.parse(text); } catch { body = { error: text.slice(0, 200) }; }
  if (!res.ok) return { ok: false, error: body.error || `Hub returned ${res.status}` };
  return { ok: true, body };
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: json(204, {}).headers, body: '' };

  const sb = adminClient();
  if (!sb) return json(500, { error: 'Server not configured' });

  if (event.httpMethod === 'GET') {
    const token = event.queryStringParameters?.resume || '';
    const payload = verifyToken(token);
    if (!payload?.draft_id) return json(400, { error: 'This resume link is invalid or has expired' });
    const { data, error } = await sb.from('property_application_drafts').select('id, answers, updated_at').eq('id', payload.draft_id).maybeSingle();
    if (error || !data) return json(404, { error: 'Draft not found' });
    return json(200, { draft_id: data.id, answers: data.answers || {}, updated_at: data.updated_at });
  }

  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });

  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch { return json(400, { error: 'Invalid JSON' }); }

  if (body.action === 'sign_photos') {
    const provided = (event.headers?.authorization || event.headers?.Authorization || '').replace(/^Bearer\s+/i, '')
      || event.headers?.['x-bonsai-ingest-secret']
      || event.headers?.['X-Bonsai-Ingest-Secret']
      || '';
    if (!secretsEqual(provided, hubIngestSecret())) return json(401, { error: 'Unauthorized' });
    try {
      const photos = await signedPhotoUrls(sb, body.paths || []);
      return json(200, { photos });
    } catch (err) {
      return json(500, { error: 'Could not sign photo URLs' });
    }
  }

  if (honeypotTripped(body)) return json(200, { ok: true, skipped: true });

  const ip = clientIp(event);
  const draftId = safeDraftId(body.draft_id);
  if (!draftId) return json(400, { error: 'Missing draft id' });

  if (body.action === 'save_draft') {
    if (!rateLimit(ip, 'application-draft', 80, 60 * 60 * 1000)) {
      return json(429, { error: 'Too many saves. Please wait and try again.' });
    }
    const { application } = validateApplication(body.answers || {}, { partial: true });
    const { error } = await sb.from('property_application_drafts').upsert({
      id: draftId,
      owner_email: application.owner_email || null,
      answers: application,
      updated_at: new Date().toISOString(),
    });
    if (error) return json(500, { error: 'Could not save draft' });
    return json(200, { ok: true, draft_id: draftId });
  }

  if (body.action === 'resume_email') {
    if (!rateLimit(ip, 'application-resume', 8, 60 * 60 * 1000)) {
      return json(429, { error: 'Too many resume emails. Please wait and try again.' });
    }
    const email = String(body.email || '').trim().toLowerCase();
    if (!email || email.indexOf('@') < 1) return json(400, { error: 'Enter a valid email' });
    const token = signToken({ draft_id: draftId, email });
    await sb.from('property_application_drafts').upsert({
      id: draftId,
      owner_email: email,
      answers: validateApplication(body.answers || {}, { partial: true }).application,
      updated_at: new Date().toISOString(),
    });
    try {
      await sendResumeEmail(email, token);
    } catch (err) {
      console.error('resume email failed', err.message);
      return json(500, { error: 'Could not send the resume email' });
    }
    return json(200, { ok: true });
  }

  if (body.action === 'submit') {
    if (!rateLimit(ip, 'application-submit', 8, 60 * 60 * 1000)) {
      return json(429, { error: 'Too many submissions. Please wait and try again.' });
    }
    const checked = validateApplication(body.answers || {});
    if (!checked.ok) return json(400, { error: checked.errors[0], errors: checked.errors });

    const photoPaths = [
      ...checked.application.photos.map((p) => p.path),
      checked.application.owner_photo_path,
    ].filter(Boolean);

    const { data: stored, error: storeErr } = await sb.from('property_application_submissions').insert({
      draft_id: draftId,
      owner_email: checked.application.owner_email,
      answers: checked.application,
      photo_paths: photoPaths,
      status: 'pending',
    }).select('id').single();
    if (storeErr) {
      console.error('submission store failed', storeErr.message);
      return json(500, { error: 'Could not save the application' });
    }

    const hub = await postToHub({
      source: 'bonsaistays-portal',
      portal_submission_id: stored.id,
      draft_id: draftId,
      application: checked.application,
      photo_paths: photoPaths,
      photo_bucket: BUCKET,
      photo_sign_url: `${siteUrl()}/.netlify/functions/property-application`,
    });

    if (!hub.ok) {
      await sb.from('property_application_submissions').update({
        hub_error: hub.error,
        updated_at: new Date().toISOString(),
      }).eq('id', stored.id);
      return json(502, { error: 'We saved your answers but could not send them to the review team. Please try again.' });
    }

    await sb.from('property_application_submissions').update({
      hub_application_id: hub.body?.id || hub.body?.application?.id || null,
      updated_at: new Date().toISOString(),
    }).eq('id', stored.id);

    try {
      await notifyStaff(checked.application, hub.body?.id || stored.id);
    } catch (err) {
      console.error('staff notify failed', err.message);
    }

    return json(200, { ok: true, id: stored.id });
  }

  return json(400, { error: 'Unknown action' });
};

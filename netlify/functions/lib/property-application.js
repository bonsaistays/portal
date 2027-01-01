/**
 * Owner property-application validation, image checks, tokens, and hub mapping.
 * Never accept door codes, Wi-Fi passwords, or alarm codes on the public form.
 */

const crypto = require('crypto');

const MAX_PHOTOS = 30;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const BUCKET = 'listing-uploads';
const DRAFT_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const RESUME_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SIGNED_UPLOAD_TTL_SEC = 60 * 10;

const SECRET_KEYS = [
  'door_code', 'doorCode', 'entry_code', 'entryCode',
  'wifi_password', 'wifiPassword', 'wifi_pass',
  'alarm_code', 'alarmCode', 'lock_code', 'lockCode',
  'guesty_client_secret', 'hostaway_client_secret', 'hospitable_api_key',
];

const AMENITIES = [
  'Wi-Fi', 'Air Conditioning', 'Heating', 'Washer & Dryer', 'TV', 'Free Parking',
  'Full Kitchen', 'Coffee Maker', 'Espresso Machine', 'Microwave', 'Dishwasher', 'BBQ Grill', 'Wine Fridge',
  'Hot Tub', 'Private Pool', 'Sauna', 'Fire Pit', 'Outdoor Shower', 'Private Deck / Patio', 'Outdoor Furniture', 'Hammock',
  'Private Dock', 'Lake Access', 'Beach Access', 'Kayaks', 'Canoe', 'Paddleboard', 'Fishing Gear', 'Rowboat', 'Life Jackets',
  'Fireplace', 'Board Games', 'Books', 'Ping Pong Table', 'Game Room', 'Movie Projector', 'Pool Table',
  'High Chair', "Pack n' Play / Crib", 'Baby Bath', 'Baby Gate',
  'Pets Allowed',
];

const PROPERTY_TYPES = [
  'Cottage / Cabin', 'Chalet / Ski property', 'Lakehouse', 'House / Bungalow',
  'Condo / Apartment', 'Farmhouse / Estate', 'Luxury Villa', 'Other',
];

const REGIONS = [
  'Muskoka', 'Cottage Country', 'Prince Edward County', 'Blue Mountain', 'Collingwood',
  'Niagara Region', 'Wasaga Beach', 'Toronto', 'Ottawa', 'Other',
];

const LOCK_TYPES = ['code', 'lockbox', 'smart_lock', 'august', 'schlage', 'yale', 'other'];
const BED_TYPES = ['king', 'queen', 'double', 'single', 'bunk'];
const STATUSES = ['pending', 'approved', 'denied', 'needs_info'];

function notifyAddress() {
  const raw = String(process.env.APPLICATION_NOTIFY_EMAIL || '').trim();
  return raw || 'info@bonsaistays.com';
}

function ownerEmailsEnabled() {
  return String(process.env.PROPERTY_APPLICATION_OWNER_EMAILS || '').toLowerCase() === 'true';
}

function tokenSecret() {
  return process.env.APPLICATION_TOKEN_SECRET
    || process.env.SUPABASE_SERVICE_KEY
    || process.env.SUPABASE_SERVICE_ROLE_KEY
    || '';
}

function hubIngestUrl() {
  return String(process.env.HUB_APPLICATION_INGEST_URL || 'https://housekeeping-hub.vercel.app/api/property-applications/ingest').trim();
}

function hubIngestSecret() {
  return String(process.env.HUB_APPLICATION_INGEST_SECRET || '').trim();
}

function stripSecrets(input) {
  if (!input || typeof input !== 'object') return {};
  const out = Array.isArray(input) ? [] : {};
  for (const [key, value] of Object.entries(input)) {
    if (SECRET_KEYS.includes(key)) continue;
    if (value && typeof value === 'object') out[key] = stripSecrets(value);
    else out[key] = value;
  }
  return out;
}

function asString(value, max = 500) {
  if (value == null) return '';
  return String(value).trim().slice(0, max);
}

function asInt(value, { min = 0, max = 100, allowNull = true } = {}) {
  if (value === '' || value == null) return allowNull ? null : min;
  const n = Number(value);
  if (!Number.isFinite(n)) return allowNull ? null : min;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function asBool(value) {
  if (value === true || value === 'true' || value === 'yes' || value === 'on' || value === 1 || value === '1') return true;
  if (value === false || value === 'false' || value === 'no' || value === 'off' || value === 0 || value === '0') return false;
  return null;
}

function asUrl(value) {
  const s = asString(value, 500);
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.toString();
  } catch {
    return '';
  }
}

function asEmail(value) {
  const s = asString(value, 200).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return '';
  return s;
}

function asStringArray(value, allowed) {
  const list = Array.isArray(value) ? value : (typeof value === 'string' && value ? value.split(',') : []);
  const cleaned = list.map((v) => asString(v, 80)).filter(Boolean);
  if (!allowed) return [...new Set(cleaned)];
  const set = new Set(allowed);
  return [...new Set(cleaned.filter((v) => set.has(v)))];
}

function detectImageType(buffer) {
  if (!buffer || buffer.length < 12) return null;
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

function mimeMatchesMagic(declaredMime, buffer) {
  const detected = detectImageType(buffer);
  if (!detected) return { ok: false, error: 'File is not a JPEG, PNG, or WebP image' };
  const declared = String(declaredMime || '').toLowerCase();
  if (declared && declared !== detected && !(declared === 'image/jpg' && detected === 'image/jpeg')) {
    return { ok: false, error: 'Declared type does not match file contents' };
  }
  if (!ALLOWED_MIME.has(detected)) return { ok: false, error: 'Unsupported image type' };
  return { ok: true, mime: detected };
}

function normalizeBeds(value) {
  const list = Array.isArray(value) ? value : [];
  return list.slice(0, 20).map((bed) => ({
    type: BED_TYPES.includes(bed?.type) ? bed.type : 'queen',
    count: asInt(bed?.count, { min: 1, max: 20, allowNull: false }) || 1,
  })).filter((bed) => bed.count > 0);
}

function normalizePhotos(value) {
  const list = Array.isArray(value) ? value : [];
  return list.slice(0, MAX_PHOTOS).map((photo, index) => ({
    path: asString(photo?.path, 300),
    caption: asString(photo?.caption, 200),
    cover: Boolean(photo?.cover),
    sort: asInt(photo?.sort, { min: 0, max: 99, allowNull: false }) ?? index,
    mime: ALLOWED_MIME.has(photo?.mime) ? photo.mime : '',
  })).filter((photo) => photo.path && !photo.path.includes('..') && photo.path.startsWith('applications/'));
}

function normalizeApplication(raw) {
  const src = stripSecrets(raw || {});
  const photos = normalizePhotos(src.photos);
  if (photos.length && !photos.some((p) => p.cover)) photos[0].cover = true;
  photos.sort((a, b) => a.sort - b.sort);

  return {
    owner_first_name: asString(src.owner_first_name, 80),
    owner_last_name: asString(src.owner_last_name, 80),
    owner_name: asString(src.owner_name, 160) || [asString(src.owner_first_name, 80), asString(src.owner_last_name, 80)].filter(Boolean).join(' '),
    owner_email: asEmail(src.owner_email),
    owner_phone: asString(src.owner_phone, 40),
    owner_preferred_contact: asString(src.owner_preferred_contact, 40),
    owner_mailing_address: asString(src.owner_mailing_address, 240),
    co_owner_name: asString(src.co_owner_name, 160),
    co_owner_email: asEmail(src.co_owner_email) || '',
    source: asString(src.source, 80),
    prop_name: asString(src.prop_name, 160),
    prop_type: PROPERTY_TYPES.includes(src.prop_type) ? src.prop_type : asString(src.prop_type, 80),
    address: asString(src.address, 240),
    city: asString(src.city || src.prop_city, 80),
    province: asString(src.province, 40) || 'ON',
    postal_code: asString(src.postal_code, 20),
    country: asString(src.country, 40) || 'Canada',
    region: REGIONS.includes(src.region || src.prop_region) ? (src.region || src.prop_region) : asString(src.region || src.prop_region, 80),
    waterfront: asBool(src.waterfront),
    waterfront_type: asString(src.waterfront_type, 80),
    seasonality: asString(src.seasonality, 80),
    winter_access: asString(src.winter_access, 240),
    description: asString(src.description, 4000),
    bedrooms: asInt(src.bedrooms ?? src.prop_bedrooms, { min: 0, max: 30 }),
    bathrooms: asInt(src.bathrooms ?? src.prop_bathrooms, { min: 0, max: 30 }),
    half_baths: asInt(src.half_baths, { min: 0, max: 20 }),
    max_guests: asInt(src.max_guests ?? src.prop_guests, { min: 1, max: 40 }),
    beds: normalizeBeds(src.beds),
    living_areas: asInt(src.living_areas, { min: 0, max: 20 }),
    kitchens: asInt(src.kitchens, { min: 0, max: 10 }),
    laundry_rooms: asInt(src.laundry_rooms, { min: 0, max: 10 }),
    decks: asInt(src.decks, { min: 0, max: 10 }),
    amenities: asStringArray(src.amenities, AMENITIES),
    wifi_capable: asBool(src.wifi_capable),
    wifi_name: asString(src.wifi_name, 80),
    parking_notes: asString(src.parking_notes, 500),
    parking_spaces: asInt(src.parking_spaces, { min: 0, max: 30 }),
    has_hot_tub: asBool(src.has_hot_tub),
    has_sauna: asBool(src.has_sauna),
    has_dock: asBool(src.has_dock),
    has_boat: asBool(src.has_boat),
    has_fireplace: asBool(src.has_fireplace),
    house_rules: asString(src.house_rules, 4000),
    pet_policy: asString(src.pet_policy, 80),
    pet_notes: asString(src.pet_notes, 500),
    smoking_policy: asString(src.smoking_policy, 80),
    parties_allowed: asBool(src.parties_allowed),
    quiet_hours: asString(src.quiet_hours, 80),
    cancellation_preference: asString(src.cancellation_preference, 500),
    check_in_time: asString(src.check_in_time, 20),
    check_out_time: asString(src.check_out_time, 20),
    accessibility: asString(src.accessibility, 1000),
    lock_type: LOCK_TYPES.includes(src.lock_type) ? src.lock_type : asString(src.lock_type, 40),
    smart_lock_model: asString(src.smart_lock_model, 80),
    access_notes: asString(src.access_notes, 1000),
    utilities: asString(src.utilities, 500),
    water_system: asString(src.water_system, 80),
    septic_or_well_notes: asString(src.septic_or_well_notes, 500),
    cleaning_needs: asString(src.cleaning_needs, 1000),
    linen_needs: asString(src.linen_needs, 1000),
    linen_notes: asString(src.linen_notes, 500),
    current_nightly_rate: asInt(src.current_nightly_rate ?? src.prop_price, { min: 0, max: 20000 }),
    current_occupancy: asString(src.current_occupancy, 40),
    platforms: asStringArray(src.platforms),
    airbnb_url: asUrl(src.airbnb_url),
    vrbo_url: asUrl(src.vrbo_url),
    guesty_url: asUrl(src.guesty_url || src.listing_url),
    other_listing_url: asUrl(src.other_listing_url),
    ical_url: asUrl(src.ical_url),
    cover_photo_url: asUrl(src.cover_photo_url || src.photo_url),
    str_licence: asString(src.str_licence || src.str_license, 80),
    municipality: asString(src.municipality, 80),
    insurance_in_place: asBool(src.insurance_in_place),
    insurance_notes: asString(src.insurance_notes, 500),
    permit_notes: asString(src.permit_notes, 500),
    story_why_love: asString(src.story_why_love, 2000),
    story_family_history: asString(src.story_family_history, 2000),
    story_local_spots: asString(src.story_local_spots, 2000),
    owner_favourite: asString(src.owner_favourite || src.owner_favorite, 1000),
    owner_photo_path: asString(src.owner_photo_path, 300),
    bonsai_truths: asString(src.bonsai_truths, 2000),
    notes: asString(src.notes, 2000),
    listing_agreement_accepted: src.listing_agreement_accepted === true,
    listing_agreement_accepted_at: asString(src.listing_agreement_accepted_at, 40),
    photos,
    extra: typeof src.extra === 'object' && src.extra ? stripSecrets(src.extra) : {},
  };
}

function validateApplication(raw, { partial = false } = {}) {
  const app = normalizeApplication(raw);
  const errors = [];
  if (!partial) {
    if (!app.owner_first_name && !app.owner_name) errors.push('Owner name is required');
    if (!app.owner_email) errors.push('A valid email is required');
    if (!app.owner_phone) errors.push('Phone number is required');
    if (!app.prop_name) errors.push('Property name is required');
    if (!app.address) errors.push('Street address is required');
    if (!app.city) errors.push('City is required');
    if (app.bedrooms == null) errors.push('Bedroom count is required');
    if (app.bathrooms == null) errors.push('Bathroom count is required');
    if (app.max_guests == null) errors.push('Max guests is required');
    if (!app.photos.length && !app.cover_photo_url) errors.push('Add at least one photo or a cover photo URL');
    if (!app.listing_agreement_accepted || !app.listing_agreement_accepted_at) errors.push('Property Listing Agreement acceptance is required');
  } else if (app.owner_email && !asEmail(app.owner_email)) {
    errors.push('A valid email is required');
  }
  if (app.photos.length > MAX_PHOTOS) errors.push('You can upload up to 30 photos');
  if (app.owner_photo_path && (!app.owner_photo_path.startsWith('applications/') || app.owner_photo_path.includes('..'))) {
    errors.push('Owner photo path is invalid');
  }
  return { ok: errors.length === 0, errors, application: app };
}

function canTransition(from, to) {
  const current = STATUSES.includes(from) ? from : 'pending';
  if (!STATUSES.includes(to)) return false;
  if (current === to) return true;
  if (current === 'approved') return false;
  if (to === 'pending') return current === 'needs_info';
  return ['approved', 'denied', 'needs_info'].includes(to);
}

function signToken(payload, ttlMs = RESUME_TTL_MS) {
  const secret = tokenSecret();
  if (!secret) throw new Error('Token secret is not configured');
  const body = {
    ...payload,
    exp: Date.now() + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(body)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token) {
  const secret = tokenSecret();
  if (!secret || !token || typeof token !== 'string' || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function honeypotTripped(body) {
  return Boolean(asString(body?.website, 200) || asString(body?.bot_field, 200) || asString(body?.botField, 200));
}

function linenConfigFromBeds(beds) {
  return {
    beds: (beds || []).map((bed) => ({ type: bed.type, sets: Math.max(1, bed.count) })),
    bath_towels: 0,
    hand_towels: 0,
    face_washers: 0,
    bath_mats: 0,
    robes: 0,
    pool_towels: 0,
    dish_towels: 0,
    notes: '',
  };
}

function roomsFromApplication(app) {
  return {
    bedrooms: app.bedrooms || 0,
    bathrooms: app.bathrooms || 0,
    half_baths: app.half_baths || 0,
    living_areas: app.living_areas || 0,
    kitchens: app.kitchens || 0,
    laundry: app.laundry_rooms || 0,
    decks: app.decks || 0,
    hot_tub: app.has_hot_tub ? 1 : 0,
    sauna: app.has_sauna ? 1 : 0,
  };
}

function hubPropertyDraft(app) {
  return {
    name: app.prop_name,
    address: app.address,
    city: app.city || null,
    state: app.province || null,
    zip: app.postal_code || null,
    country: app.country === 'Canada' ? 'CA' : (app.country || 'CA'),
    contact_name: app.owner_name || null,
    contact_email: app.owner_email || null,
    contact_phone: app.owner_phone || null,
    parking_notes: app.parking_notes || null,
    wifi_name: app.wifi_name || null,
    notes: [app.description, app.notes].filter(Boolean).join('\n\n') || null,
    special_requests: app.cleaning_needs || null,
    rooms: roomsFromApplication(app),
    linen_config: linenConfigFromBeds(app.beds),
    ical_url: app.ical_url || null,
    archived_at: new Date().toISOString(),
  };
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Bonsai-Ingest-Secret',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Content-Type': 'application/json',
  };
}

function json(statusCode, body) {
  return { statusCode, headers: corsHeaders(), body: JSON.stringify(body) };
}

function clientIp(event) {
  return (
    event.headers?.['x-nf-client-connection-ip']
    || event.headers?.['X-Nf-Client-Connection-Ip']
    || event.headers?.['x-forwarded-for']?.split(',')[0]?.trim()
    || event.headers?.['client-ip']
    || 'unknown'
  );
}

const rateBuckets = new Map();
function rateLimit(ip, scope, max, windowMs) {
  const key = `${scope}:${ip}`;
  const now = Date.now();
  const recent = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    rateBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(key, recent);
  return true;
}

function secretsEqual(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  if (!left.length || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

module.exports = {
  MAX_PHOTOS,
  MAX_PHOTO_BYTES,
  ALLOWED_MIME,
  BUCKET,
  DRAFT_TTL_MS,
  RESUME_TTL_MS,
  SIGNED_UPLOAD_TTL_SEC,
  AMENITIES,
  PROPERTY_TYPES,
  REGIONS,
  LOCK_TYPES,
  BED_TYPES,
  STATUSES,
  SECRET_KEYS,
  notifyAddress,
  ownerEmailsEnabled,
  tokenSecret,
  hubIngestUrl,
  hubIngestSecret,
  stripSecrets,
  detectImageType,
  mimeMatchesMagic,
  normalizeApplication,
  validateApplication,
  canTransition,
  signToken,
  verifyToken,
  honeypotTripped,
  linenConfigFromBeds,
  roomsFromApplication,
  hubPropertyDraft,
  corsHeaders,
  json,
  clientIp,
  rateLimit,
  secretsEqual,
};

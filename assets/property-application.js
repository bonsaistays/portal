(function () {
  const STEPS = [
    { id: 'owner', name: 'Owner & contact' },
    { id: 'basics', name: 'Property basics' },
    { id: 'rooms', name: 'Rooms & sleeping' },
    { id: 'amenities', name: 'Amenities' },
    { id: 'rules', name: 'Rules & policies' },
    { id: 'access', name: 'Access & operations' },
    { id: 'compliance', name: 'Compliance' },
    { id: 'photos', name: 'Photos' },
    { id: 'story', name: 'Owner story' },
    { id: 'review', name: 'Review & submit' },
  ];
  const STORAGE_KEY = 'bonsai_property_application_draft_v2';
  const FN = '/.netlify/functions';
  const AMENITY_GROUPS = [
    { group: 'Essentials', items: ['Wi-Fi', 'Air Conditioning', 'Heating', 'Washer & Dryer', 'TV', 'Free Parking'] },
    { group: 'Kitchen', items: ['Full Kitchen', 'Coffee Maker', 'Espresso Machine', 'Microwave', 'Dishwasher', 'BBQ Grill', 'Wine Fridge'] },
    { group: 'Outdoor', items: ['Hot Tub', 'Private Pool', 'Sauna', 'Fire Pit', 'Outdoor Shower', 'Private Deck / Patio', 'Outdoor Furniture', 'Hammock'] },
    { group: 'Water & recreation', items: ['Private Dock', 'Lake Access', 'Beach Access', 'Kayaks', 'Canoe', 'Paddleboard', 'Fishing Gear', 'Rowboat', 'Life Jackets'] },
    { group: 'Indoor', items: ['Fireplace', 'Board Games', 'Books', 'Ping Pong Table', 'Game Room', 'Movie Projector', 'Pool Table'] },
    { group: 'Family', items: ['High Chair', "Pack n' Play / Crib", 'Baby Bath', 'Baby Gate'] },
    { group: 'Pets', items: ['Pets Allowed'] },
  ];

  let step = 0;
  let draftId = '';
  let photos = [];
  let ownerPhoto = null;
  let saveTimer = null;

  function $(id) { return document.getElementById(id); }
  function val(id) { const el = $(id); return el ? String(el.value || '').trim() : ''; }
  function checked(id) { const el = $(id); return !!(el && el.checked); }
  function setVal(id, value) { const el = $(id); if (el && value != null) el.value = value; }

  function newDraftId() {
    return 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  function collectBeds() {
    return ['king', 'queen', 'double', 'single', 'bunk'].map((type) => ({
      type,
      count: parseInt(val('bed-' + type), 10) || 0,
    })).filter((b) => b.count > 0);
  }

  function collectAnswers() {
    const amenities = Array.from(document.querySelectorAll('input[name="amenity"]:checked')).map((el) => el.value);
    const platforms = Array.from(document.querySelectorAll('input[name="platform"]:checked')).map((el) => el.value);
    return {
      owner_first_name: val('owner-first'),
      owner_last_name: val('owner-last'),
      owner_email: val('owner-email'),
      owner_phone: val('owner-phone'),
      owner_preferred_contact: val('owner-contact-pref'),
      owner_mailing_address: val('owner-mailing'),
      co_owner_name: val('co-owner-name'),
      co_owner_email: val('co-owner-email'),
      source: val('owner-source'),
      prop_name: val('prop-name'),
      prop_type: val('prop-type'),
      address: val('prop-address'),
      city: val('prop-city'),
      province: val('prop-province'),
      postal_code: val('prop-postal'),
      country: val('prop-country') || 'Canada',
      region: val('prop-region'),
      waterfront: val('prop-waterfront'),
      waterfront_type: val('prop-waterfront-type'),
      seasonality: val('prop-seasonality'),
      winter_access: val('prop-winter'),
      description: val('prop-description'),
      bedrooms: val('prop-bedrooms'),
      bathrooms: val('prop-bathrooms'),
      half_baths: val('prop-half-baths'),
      max_guests: val('prop-guests'),
      beds: collectBeds(),
      living_areas: val('prop-living'),
      kitchens: val('prop-kitchens'),
      laundry_rooms: val('prop-laundry'),
      decks: val('prop-decks'),
      amenities,
      wifi_capable: val('wifi-capable'),
      wifi_name: val('wifi-name'),
      parking_notes: val('parking-notes'),
      parking_spaces: val('parking-spaces'),
      has_hot_tub: checked('flag-hot-tub') || amenities.includes('Hot Tub'),
      has_sauna: checked('flag-sauna') || amenities.includes('Sauna'),
      has_dock: checked('flag-dock') || amenities.includes('Private Dock'),
      has_boat: checked('flag-boat'),
      has_fireplace: checked('flag-fireplace') || amenities.includes('Fireplace'),
      house_rules: val('house-rules'),
      pet_policy: val('pet-policy'),
      pet_notes: val('pet-notes'),
      smoking_policy: val('smoking-policy'),
      parties_allowed: val('parties-allowed'),
      quiet_hours: val('quiet-hours'),
      cancellation_preference: val('cancellation'),
      check_in_time: val('check-in-time'),
      check_out_time: val('check-out-time'),
      accessibility: val('accessibility'),
      lock_type: val('lock-type'),
      smart_lock_model: val('smart-lock-model'),
      access_notes: val('access-notes'),
      utilities: val('utilities'),
      water_system: val('water-system'),
      septic_or_well_notes: val('septic-notes'),
      cleaning_needs: val('cleaning-needs'),
      linen_needs: val('linen-needs'),
      linen_notes: val('linen-notes'),
      current_nightly_rate: val('nightly-rate'),
      current_occupancy: val('occupancy'),
      platforms,
      airbnb_url: val('airbnb-url'),
      vrbo_url: val('vrbo-url'),
      guesty_url: val('guesty-url'),
      other_listing_url: val('other-listing-url'),
      ical_url: val('ical-url'),
      cover_photo_url: val('cover-photo-url'),
      str_licence: val('str-licence'),
      municipality: val('municipality'),
      insurance_in_place: val('insurance'),
      insurance_notes: val('insurance-notes'),
      permit_notes: val('permit-notes'),
      story_why_love: val('story-love'),
      story_family_history: val('story-history'),
      story_local_spots: val('story-local'),
      owner_favourite: val('story-favourite'),
      owner_photo_path: ownerPhoto && ownerPhoto.path,
      bonsai_truths: val('bonsai-truths'),
      notes: val('prop-notes'),
      listing_agreement_accepted: !!($('listing-agreement') && $('listing-agreement').checked),
      listing_agreement_accepted_at: ($('listing-agreement') && $('listing-agreement').checked)
        ? (($('listing-agreement').dataset.acceptedAt) || new Date().toISOString())
        : '',
      photos: photos.map((p, i) => ({ path: p.path, caption: p.caption || '', cover: !!p.cover, sort: i, mime: p.mime || '' })),
      website: val('website'),
    };
  }

  function applyAnswers(a) {
    if (!a) return;
    setVal('owner-first', a.owner_first_name);
    setVal('owner-last', a.owner_last_name);
    setVal('owner-email', a.owner_email);
    setVal('owner-phone', a.owner_phone);
    setVal('owner-contact-pref', a.owner_preferred_contact);
    setVal('owner-mailing', a.owner_mailing_address);
    setVal('co-owner-name', a.co_owner_name);
    setVal('co-owner-email', a.co_owner_email);
    setVal('owner-source', a.source);
    setVal('prop-name', a.prop_name);
    setVal('prop-type', a.prop_type);
    setVal('prop-address', a.address);
    setVal('prop-city', a.city);
    setVal('prop-province', a.province);
    setVal('prop-postal', a.postal_code);
    setVal('prop-country', a.country);
    setVal('prop-region', a.region);
    setVal('prop-waterfront', a.waterfront === true ? 'yes' : a.waterfront === false ? 'no' : a.waterfront);
    setVal('prop-waterfront-type', a.waterfront_type);
    setVal('prop-seasonality', a.seasonality);
    setVal('prop-winter', a.winter_access);
    setVal('prop-description', a.description);
    setVal('prop-bedrooms', a.bedrooms);
    setVal('prop-bathrooms', a.bathrooms);
    setVal('prop-half-baths', a.half_baths);
    setVal('prop-guests', a.max_guests);
    (a.beds || []).forEach((b) => setVal('bed-' + b.type, b.count));
    setVal('prop-living', a.living_areas);
    setVal('prop-kitchens', a.kitchens);
    setVal('prop-laundry', a.laundry_rooms);
    setVal('prop-decks', a.decks);
    (a.amenities || []).forEach((name) => {
      const el = document.querySelector('input[name="amenity"][value="' + CSS.escape(name) + '"]');
      if (el) el.checked = true;
    });
    setVal('wifi-capable', a.wifi_capable === true ? 'yes' : a.wifi_capable === false ? 'no' : a.wifi_capable);
    setVal('wifi-name', a.wifi_name);
    setVal('parking-notes', a.parking_notes);
    setVal('parking-spaces', a.parking_spaces);
    if ($('flag-hot-tub')) $('flag-hot-tub').checked = !!a.has_hot_tub;
    if ($('flag-sauna')) $('flag-sauna').checked = !!a.has_sauna;
    if ($('flag-dock')) $('flag-dock').checked = !!a.has_dock;
    if ($('flag-boat')) $('flag-boat').checked = !!a.has_boat;
    if ($('flag-fireplace')) $('flag-fireplace').checked = !!a.has_fireplace;
    setVal('house-rules', a.house_rules);
    setVal('pet-policy', a.pet_policy);
    setVal('pet-notes', a.pet_notes);
    setVal('smoking-policy', a.smoking_policy);
    setVal('parties-allowed', a.parties_allowed === true ? 'yes' : a.parties_allowed === false ? 'no' : a.parties_allowed);
    setVal('quiet-hours', a.quiet_hours);
    setVal('cancellation', a.cancellation_preference);
    setVal('check-in-time', a.check_in_time);
    setVal('check-out-time', a.check_out_time);
    setVal('accessibility', a.accessibility);
    setVal('lock-type', a.lock_type);
    setVal('smart-lock-model', a.smart_lock_model);
    setVal('access-notes', a.access_notes);
    setVal('utilities', a.utilities);
    setVal('water-system', a.water_system);
    setVal('septic-notes', a.septic_or_well_notes);
    setVal('cleaning-needs', a.cleaning_needs);
    setVal('linen-needs', a.linen_needs);
    setVal('linen-notes', a.linen_notes);
    setVal('nightly-rate', a.current_nightly_rate);
    setVal('occupancy', a.current_occupancy);
    (a.platforms || []).forEach((name) => {
      const el = document.querySelector('input[name="platform"][value="' + CSS.escape(name) + '"]');
      if (el) el.checked = true;
    });
    setVal('airbnb-url', a.airbnb_url);
    setVal('vrbo-url', a.vrbo_url);
    setVal('guesty-url', a.guesty_url);
    setVal('other-listing-url', a.other_listing_url);
    setVal('ical-url', a.ical_url);
    setVal('cover-photo-url', a.cover_photo_url);
    setVal('str-licence', a.str_licence);
    setVal('municipality', a.municipality);
    setVal('insurance', a.insurance_in_place === true ? 'yes' : a.insurance_in_place === false ? 'no' : a.insurance_in_place);
    setVal('insurance-notes', a.insurance_notes);
    setVal('permit-notes', a.permit_notes);
    setVal('story-love', a.story_why_love);
    setVal('story-history', a.story_family_history);
    setVal('story-local', a.story_local_spots);
    setVal('story-favourite', a.owner_favourite);
    setVal('bonsai-truths', a.bonsai_truths);
    setVal('prop-notes', a.notes);
    if ($('listing-agreement')) {
      $('listing-agreement').checked = a.listing_agreement_accepted === true;
      if (a.listing_agreement_accepted_at) $('listing-agreement').dataset.acceptedAt = a.listing_agreement_accepted_at;
    }
    photos = (a.photos || []).map((p) => ({ ...p, preview: p.preview || '' }));
    if (a.owner_photo_path) ownerPhoto = { path: a.owner_photo_path };
    renderPhotos();
  }

  function persistLocal() {
    const payload = { draftId, step, answers: collectAnswers(), photos, ownerPhoto };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  }

  async function saveDraftRemote() {
    persistLocal();
    try {
      await fetch(FN + '/property-application', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save_draft', draft_id: draftId, answers: collectAnswers(), website: val('website') }),
      });
    } catch (e) { /* local draft still kept */ }
  }

  function scheduleSave() {
    persistLocal();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveDraftRemote, 700);
  }

  function showError(msg) {
    const err = $('wizard-error');
    err.textContent = msg || '';
    err.style.display = msg ? 'block' : 'none';
  }

  function requiredForStep(index) {
    const id = STEPS[index].id;
    if (id === 'owner') return [['owner-first', 'First name'], ['owner-last', 'Last name'], ['owner-email', 'Email'], ['owner-phone', 'Phone']];
    if (id === 'basics') return [['prop-name', 'Property name'], ['prop-address', 'Street address'], ['prop-city', 'City']];
    if (id === 'rooms') return [['prop-bedrooms', 'Bedrooms'], ['prop-bathrooms', 'Bathrooms'], ['prop-guests', 'Max guests']];
    return [];
  }

  function validateStep(index) {
    for (const [id, label] of requiredForStep(index)) {
      if (!val(id)) {
        showError(label + ' is required.');
        $(id).focus();
        return false;
      }
    }
    if (STEPS[index].id === 'owner' && val('owner-email').indexOf('@') < 1) {
      showError('Please enter a valid email address.');
      $('owner-email').focus();
      return false;
    }
    if (STEPS[index].id === 'photos' && !photos.length && !val('cover-photo-url')) {
      showError('Add at least one photo, or paste a cover photo URL.');
      return false;
    }
    showError('');
    return true;
  }

  function fillReview() {
    const a = collectAnswers();
    const rows = [
      ['Owner', [a.owner_first_name, a.owner_last_name].filter(Boolean).join(' ')],
      ['Email', a.owner_email],
      ['Phone', a.owner_phone],
      ['Property', a.prop_name],
      ['Address', [a.address, a.city, a.region].filter(Boolean).join(', ')],
      ['Rooms', [a.bedrooms && a.bedrooms + ' bed', a.bathrooms && a.bathrooms + ' bath', a.max_guests && a.max_guests + ' guests'].filter(Boolean).join(' · ')],
      ['Amenities', (a.amenities || []).join(', ')],
      ['Pets', a.pet_policy],
      ['Lock', [a.lock_type, a.smart_lock_model].filter(Boolean).join(' · ')],
      ['Licence', a.str_licence],
      ['Photos', photos.length ? photos.length + ' uploaded' : (a.cover_photo_url || '—')],
      ['Story', a.story_why_love],
    ];
    $('review-list').innerHTML = STEPS.slice(0, -1).map((s, i) => {
      const slice = rows; // full summary plus edit links
      return '';
    }).join('') + rows.map(([k, v]) =>
      '<div class="review-row"><dt>' + k + '</dt><dd>' + (v || '—') + '</dd></div>'
    ).join('') + '<div class="review-edits">' + STEPS.slice(0, -1).map((s, i) =>
      '<button type="button" class="review-edit" data-goto="' + i + '">Edit ' + s.name + '</button>'
    ).join('') + '</div>';
    $('review-list').querySelectorAll('[data-goto]').forEach((btn) => {
      btn.addEventListener('click', () => { step = Number(btn.dataset.goto); render(); });
    });
  }

  function render() {
    document.querySelectorAll('.wizard-pane').forEach((pane) => {
      pane.classList.toggle('active', Number(pane.dataset.step) === step);
    });
    $('wizard-progress').hidden = false;
    $('wizard-back').hidden = step === 0;
    $('wizard-next').hidden = step === STEPS.length - 1;
    $('submit-btn').hidden = step !== STEPS.length - 1;
    $('wizard-step-label').textContent = 'Step ' + (step + 1) + ' of ' + STEPS.length;
    $('wizard-step-name').textContent = STEPS[step].name;
    $('wizard-bar-fill').style.width = (((step + 1) / STEPS.length) * 100) + '%';
    $('wizard-step-pills').innerHTML = STEPS.map((s, i) => {
      const cls = i === step ? 'current' : (i < step ? 'done' : '');
      return '<span class="' + cls + '">' + (i + 1) + '. ' + s.name + '</span>';
    }).join('');
    if (STEPS[step].id === 'review') fillReview();
    persistLocal();
  }

  function renderPhotos() {
    const grid = $('photo-grid');
    if (!grid) return;
    grid.innerHTML = photos.map((p, i) => `
      <div class="photo-card" draggable="true" data-index="${i}">
        <img src="${p.preview || ''}" alt="" />
        <label class="cover-pick"><input type="radio" name="cover-photo" ${p.cover ? 'checked' : ''} data-cover="${i}" /> Cover</label>
        <input type="text" data-caption="${i}" placeholder="Caption (optional)" value="${(p.caption || '').replace(/"/g, '&quot;')}" />
        <button type="button" data-remove="${i}">Remove</button>
      </div>`).join('');
    grid.querySelectorAll('[data-cover]').forEach((el) => el.addEventListener('change', () => {
      photos.forEach((p, i) => { p.cover = i === Number(el.dataset.cover); });
      scheduleSave();
    }));
    grid.querySelectorAll('[data-caption]').forEach((el) => el.addEventListener('input', () => {
      photos[Number(el.dataset.caption)].caption = el.value;
      scheduleSave();
    }));
    grid.querySelectorAll('[data-remove]').forEach((el) => el.addEventListener('click', () => {
      photos.splice(Number(el.dataset.remove), 1);
      if (photos.length && !photos.some((p) => p.cover)) photos[0].cover = true;
      renderPhotos();
      scheduleSave();
    }));
    let dragFrom = null;
    grid.querySelectorAll('.photo-card').forEach((card) => {
      card.addEventListener('dragstart', () => { dragFrom = Number(card.dataset.index); });
      card.addEventListener('dragover', (e) => e.preventDefault());
      card.addEventListener('drop', (e) => {
        e.preventDefault();
        const to = Number(card.dataset.index);
        if (dragFrom == null || dragFrom === to) return;
        const [moved] = photos.splice(dragFrom, 1);
        photos.splice(to, 0, moved);
        renderPhotos();
        scheduleSave();
      });
    });
    const ownerPrev = $('owner-photo-preview');
    if (ownerPrev) ownerPrev.innerHTML = ownerPhoto && ownerPhoto.preview ? '<img src="' + ownerPhoto.preview + '" alt="Owner photo preview" />' : '';
  }

  async function uploadFile(file, kind) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Photos must be JPEG, PNG, or WebP.');
    if (file.size > 10 * 1024 * 1024) throw new Error('Each photo must be 10 MB or smaller.');
    const sign = await fetch(FN + '/property-application-upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sign', draft_id: draftId, filename: file.name, mime: file.type, size: file.size, kind, website: val('website') }),
    }).then((r) => r.json().then((j) => ({ ok: r.ok, j })));
    if (!sign.ok) throw new Error(sign.j.error || 'Could not start upload');
    const put = await fetch(sign.j.signedUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
    if (!put.ok) throw new Error('Upload failed');
    const confirm = await fetch(FN + '/property-application-upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'confirm', draft_id: draftId, path: sign.j.path, mime: file.type, website: val('website') }),
    }).then((r) => r.json().then((j) => ({ ok: r.ok, j })));
    if (!confirm.ok) throw new Error(confirm.j.error || 'Photo was rejected');
    return { path: sign.j.path, mime: confirm.j.mime, preview: URL.createObjectURL(file), caption: '', cover: false };
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    if (photos.length + files.length > 30) { showError('You can upload up to 30 photos.'); return; }
    $('photo-status').textContent = 'Uploading…';
    try {
      for (const file of files) {
        const photo = await uploadFile(file, 'photo');
        if (!photos.length) photo.cover = true;
        photos.push(photo);
      }
      showError('');
      renderPhotos();
      scheduleSave();
      $('photo-status').textContent = photos.length + ' photo' + (photos.length === 1 ? '' : 's');
    } catch (err) {
      showError(err.message);
      $('photo-status').textContent = '';
    }
  }

  function renderAmenityChecks() {
    const root = $('amenity-groups');
    if (!root) return;
    root.innerHTML = AMENITY_GROUPS.map((g) => `
      <div class="amenity-group">
        <div class="amenity-group-title">${g.group}</div>
        <div class="platform-grid">${g.items.map((item) =>
          `<label class="platform-chip"><input type="checkbox" name="amenity" value="${item.replace(/"/g, '&quot;')}" /> ${item}</label>`
        ).join('')}</div>
      </div>`).join('');
  }

  async function boot() {
    renderAmenityChecks();
    const params = new URLSearchParams(location.search);
    const resume = params.get('resume');
    const local = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    draftId = (local && local.draftId) || newDraftId();
    if (resume) {
      try {
        const res = await fetch(FN + '/property-application?resume=' + encodeURIComponent(resume));
        const json = await res.json();
        if (res.ok) {
          draftId = json.draft_id;
          applyAnswers(json.answers);
        } else showError(json.error || 'Could not resume that application.');
      } catch (e) { showError('Could not resume that application.'); }
    } else if (local && local.answers) {
      applyAnswers(local.answers);
      photos = local.photos || photos;
      ownerPhoto = local.ownerPhoto || ownerPhoto;
      step = Math.min(local.step || 0, STEPS.length - 1);
      renderPhotos();
    }

    $('wizard-next').addEventListener('click', () => {
      if (!validateStep(step)) return;
      step = Math.min(step + 1, STEPS.length - 1);
      render();
      saveDraftRemote();
    });
    $('wizard-back').addEventListener('click', () => {
      step = Math.max(step - 1, 0);
      showError('');
      render();
    });
    $('application-form').addEventListener('input', scheduleSave);
    $('application-form').addEventListener('change', scheduleSave);
    $('photo-input').addEventListener('change', (e) => handleFiles(e.target.files));
    const drop = $('photo-drop');
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('drag'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('drag'); handleFiles(e.dataTransfer.files); });
    $('owner-photo-input').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        ownerPhoto = await uploadFile(file, 'owner');
        renderPhotos();
        scheduleSave();
      } catch (err) { showError(err.message); }
    });
    $('resume-btn').addEventListener('click', async () => {
      const email = val('owner-email');
      if (!email) { showError('Enter your email first so we can send the resume link.'); return; }
      $('resume-btn').disabled = true;
      try {
        const res = await fetch(FN + '/property-application', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'resume_email', draft_id: draftId, email, answers: collectAnswers(), website: val('website') }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not send the link');
        $('resume-status').textContent = 'Check your email for a link to finish later.';
      } catch (err) { showError(err.message); }
      $('resume-btn').disabled = false;
    });
    $('application-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!$('listing-agreement') || !$('listing-agreement').checked) {
        step = STEPS.length - 1;
        render();
        showError('Please agree to the Property Listing Agreement.');
        return;
      }
      if (!$('listing-agreement').dataset.acceptedAt) $('listing-agreement').dataset.acceptedAt = new Date().toISOString();
      if (!validateStep(0) || !validateStep(1) || !validateStep(2) || !validateStep(7)) {
        if (!val('owner-email')) step = 0;
        else if (!val('prop-name')) step = 1;
        else if (!val('prop-bedrooms')) step = 2;
        else step = 7;
        render();
        return;
      }
      const btn = $('submit-btn');
      btn.disabled = true;
      btn.textContent = 'Submitting…';
      try {
        const res = await fetch(FN + '/property-application', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'submit', draft_id: draftId, answers: collectAnswers(), website: val('website') }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not submit');
        localStorage.removeItem(STORAGE_KEY);
        $('form-wrap').style.display = 'none';
        $('success-card').classList.add('show');
        if (typeof gtag !== 'undefined') gtag('event', 'property_application', { prop_name: val('prop-name'), prop_city: val('prop-city') });
      } catch (err) {
        showError(err.message);
        btn.disabled = false;
        btn.textContent = 'Submit application';
      }
    });
    render();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

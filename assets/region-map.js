/* Lazy Leaflet map for the contact page service area. No API key. */
(function () {
  var section = document.getElementById('local-teams');
  var mapEl = document.getElementById('region-map');
  if (!section || !mapEl) return;

  var places = [
    { name: 'Huntsville', status: 'Active', lat: 45.3269, lng: -79.2168, soon: false },
    { name: 'Bracebridge', status: 'Active', lat: 45.0334, lng: -79.3163, soon: false },
    { name: 'Gravenhurst', status: 'Active', lat: 44.9168, lng: -79.3746, soon: false },
    { name: 'Port Carling / Muskoka Lakes', status: 'Active', lat: 45.1165, lng: -79.5786, soon: false },
    { name: 'Collingwood', status: 'Coming soon', lat: 44.5008, lng: -80.2169, soon: true },
    { name: 'Wasaga Beach', status: 'Coming soon', lat: 44.5206, lng: -80.0167, soon: true },
    { name: 'Toronto', status: 'Coming soon', lat: 43.6532, lng: -79.3832, soon: true }
  ];

  var started = false;

  function loadCss(href) {
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.appendChild(link);
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }

  function pinIcon(soon) {
    return L.divIcon({
      className: soon ? 'region-pin region-pin-soon' : 'region-pin',
      iconSize: [16, 16],
      iconAnchor: [8, 8]
    });
  }

  function startMap() {
    if (started || typeof L === 'undefined') return;
    started = true;
    mapEl.hidden = false;
    var fallback = document.getElementById('region-map-fallback');
    if (fallback) fallback.hidden = true;

    var map = L.map(mapEl, {
      scrollWheelZoom: false,
      zoomControl: true,
      attributionControl: true
    });
    // CARTO light tiles now watermark "API KEY REQUIRED" without a key.
    // OpenStreetMap raster tiles need no key and keep the light street style.
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 18
    }).addTo(map);

    var bounds = [];
    places.forEach(function (place) {
      bounds.push([place.lat, place.lng]);
      L.marker([place.lat, place.lng], { icon: pinIcon(place.soon), title: place.name })
        .addTo(map)
        .bindPopup('<strong>' + place.name + '</strong><br>' + place.status, { autoPan: true, autoPanPadding: [24, 24] });
    });
    map.fitBounds(bounds, { padding: [28, 28] });

    mapEl.addEventListener('click', function () { map.scrollWheelZoom.enable(); });
    mapEl.addEventListener('mouseleave', function () { map.scrollWheelZoom.disable(); });
    mapEl.addEventListener('wheel', function (event) {
      if (event.ctrlKey) map.scrollWheelZoom.enable();
      else map.scrollWheelZoom.disable();
    }, { passive: true });

    setTimeout(function () { map.invalidateSize(); }, 200);
  }

  function loadMap() {
    if (started) return;
    loadCss('https://unpkg.com/leaflet@1.9.4/dist/leaflet.css');
    loadScript('https://unpkg.com/leaflet@1.9.4/dist/leaflet.js').then(startMap).catch(function () {
      started = false;
    });
  }

  if ('IntersectionObserver' in window) {
    var observer = new IntersectionObserver(function (entries) {
      if (entries.some(function (entry) { return entry.isIntersecting; })) {
        observer.disconnect();
        loadMap();
      }
    }, { rootMargin: '200px' });
    observer.observe(section);
  } else {
    loadMap();
  }
})();

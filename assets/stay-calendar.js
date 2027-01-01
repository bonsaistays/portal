/**
 * Browser stay-calendar helpers. Keep in sync with
 * netlify/functions/lib/stay-dates.js.
 */
(function (root) {
  const LISTING_TIME_ZONE = 'America/Toronto';

  function dateOnly(value) {
    if (!value) return null;
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      return value.toISOString().slice(0, 10);
    }
    const s = String(value).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const parsed = new Date(s);
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed.toISOString().slice(0, 10);
  }

  function addDays(isoDate, days) {
    const start = dateOnly(isoDate);
    if (!start) return null;
    const d = new Date(start + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }

  function todayInToronto(now) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: LISTING_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now || new Date());
  }

  function nightsBetween(checkIn, checkOut) {
    const start = dateOnly(checkIn);
    const end = dateOnly(checkOut);
    if (!start || !end || end <= start) return 0;
    const ms = new Date(end + 'T12:00:00Z') - new Date(start + 'T12:00:00Z');
    return Math.round(ms / 86400000);
  }

  function eachNight(checkIn, checkOut) {
    const nights = [];
    let cursor = dateOnly(checkIn);
    const end = dateOnly(checkOut);
    if (!cursor || !end) return nights;
    while (cursor < end) {
      nights.push(cursor);
      cursor = addDays(cursor, 1);
      if (nights.length > 400) break;
    }
    return nights;
  }

  function expandBlockedRanges(ranges) {
    const blocked = new Set();
    for (const range of ranges || []) {
      const start = dateOnly(range && range.start);
      const end = dateOnly(range && range.end);
      if (!start || !end) continue;
      eachNight(start, end).forEach(function (night) { blocked.add(night); });
    }
    return blocked;
  }

  function mergeBlockedDates() {
    const blocked = new Set();
    for (let i = 0; i < arguments.length; i++) {
      const group = arguments[i];
      if (!group) continue;
      const values = group;
      for (const value of values) {
        const date = dateOnly(value);
        if (date) blocked.add(date);
      }
    }
    return blocked;
  }

  function evaluateStay(opts) {
    const start = dateOnly(opts && opts.checkIn);
    const end = dateOnly(opts && opts.checkOut);
    const blocked = opts && opts.blockedDates instanceof Set
      ? opts.blockedDates
      : mergeBlockedDates(opts && opts.blockedDates);
    if (!start || !end || end <= start) {
      return {
        available: false,
        reason: 'invalid_range',
        message: 'Check-out must be after check-in.',
      };
    }

    const nights = eachNight(start, end);
    const blockedNight = nights.find(function (night) { return blocked.has(night); });
    if (blockedNight) {
      return {
        available: false,
        reason: 'blocked',
        blocked_date: blockedNight,
        message: 'These dates include a booked night. Please choose different dates.',
      };
    }

    const min = Number(opts && opts.minNights);
    if (Number.isFinite(min) && min > 1 && nights.length < min) {
      return {
        available: false,
        reason: 'min_nights',
        min_nights: min,
        nights: nights.length,
        message: 'This home requires a minimum of ' + min + ' nights.',
      };
    }

    return { available: true, reason: null, nights: nights.length, message: null };
  }

  function nextSelection(state, dateStr, blockedDates) {
    const clicked = dateOnly(dateStr);
    const blocked = blockedDates instanceof Set ? blockedDates : mergeBlockedDates(blockedDates);
    const start = dateOnly(state && state.start);
    const end = dateOnly(state && state.end);
    if (!clicked) return { start: start, end: end };

    const nightOpen = !blocked.has(clicked);

    if (start && end) {
      return nightOpen ? { start: clicked, end: null } : { start: start, end: end };
    }

    if (!start) {
      return nightOpen ? { start: clicked, end: null } : { start: null, end: null };
    }

    if (clicked <= start) {
      return nightOpen ? { start: clicked, end: null } : { start: start, end: null };
    }

    const stay = evaluateStay({ checkIn: start, checkOut: clicked, blockedDates: blocked });
    if (stay.available) return { start: start, end: clicked };

    if (nightOpen) return { start: clicked, end: null };
    return { start: start, end: null };
  }

  function formatStartingFrom(amount) {
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) return 'Contact us';
    return 'Starting from $' + Math.round(n) + ' / night';
  }

  function startingFromHtml(amount) {
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) return 'Contact us';
    return 'Starting from $' + Math.round(n) + ' <span>/ night</span>';
  }

  async function fetchListingRates() {
    try {
      const res = await fetch('/.netlify/functions/listing-rates?all=1');
      if (!res.ok) return {};
      const json = await res.json();
      return json.by_property || {};
    } catch (e) {
      return {};
    }
  }

  function startingAmount(property, rates) {
    if (!property) return null;
    const fromApi = rates && rates[property.id];
    if (fromApi != null && Number.isFinite(Number(fromApi)) && Number(fromApi) > 0) {
      return Number(fromApi);
    }
    if (property.price != null && Number(property.price) > 0) return Number(property.price);
    return null;
  }

  root.StayCalendar = {
    LISTING_TIME_ZONE: LISTING_TIME_ZONE,
    dateOnly: dateOnly,
    addDays: addDays,
    todayInToronto: todayInToronto,
    nightsBetween: nightsBetween,
    eachNight: eachNight,
    expandBlockedRanges: expandBlockedRanges,
    mergeBlockedDates: mergeBlockedDates,
    evaluateStay: evaluateStay,
    nextSelection: nextSelection,
    formatStartingFrom: formatStartingFrom,
    startingFromHtml: startingFromHtml,
    fetchListingRates: fetchListingRates,
    startingAmount: startingAmount,
  };
})(typeof window !== 'undefined' ? window : globalThis);

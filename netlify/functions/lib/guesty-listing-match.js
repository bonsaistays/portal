/**
 * Match portal properties to Guesty listings.
 * Existing guesty_listing_id wins. Otherwise match by name, then address,
 * and only when the match is unique on both sides.
 */

function normalizeText(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function listingIdOf(listing) {
  return listing?._id || listing?.id || listing?.listingId || null;
}

function listingNames(listing) {
  return [listing?.title, listing?.nickname, listing?.name]
    .map(normalizeText)
    .filter(Boolean);
}

function listingAddresses(listing) {
  const address = listing?.address || {};
  return [
    address.full,
    address.street,
    [address.street, address.city, address.state, address.zipcode].filter(Boolean).join(' '),
    listing?.addressFull,
  ]
    .map(normalizeText)
    .filter(Boolean);
}

function propertyNames(property) {
  return [property?.name].map(normalizeText).filter(Boolean);
}

function propertyAddresses(property) {
  return [property?.address, [property?.address, property?.city].filter(Boolean).join(' ')]
    .map(normalizeText)
    .filter(Boolean);
}

function uniqueHits(candidates) {
  const ids = [...new Set(candidates.map(listingIdOf).filter(Boolean))];
  return ids;
}

function listingsMatchingName(property, listings) {
  const names = new Set(propertyNames(property));
  if (!names.size) return [];
  return (listings || []).filter((listing) => listingNames(listing).some((name) => names.has(name)));
}

function listingsMatchingAddress(property, listings) {
  const addresses = new Set(propertyAddresses(property));
  if (!addresses.size) return [];
  return (listings || []).filter((listing) => listingAddresses(listing).some((addr) => addresses.has(addr)));
}

/**
 * @returns {{
 *   propertyId: string,
 *   propertyName: string,
 *   listingId: string|null,
 *   status: 'linked'|'matched'|'unmatched'|'ambiguous',
 *   reason: string,
 * }}
 */
function matchPropertyToListing(property, listings, claimedIds) {
  const claimed = claimedIds || new Set();
  const existing = property?.guesty_listing_id ? String(property.guesty_listing_id).trim() : '';
  if (existing) {
    return {
      propertyId: property.id,
      propertyName: property.name || '',
      listingId: existing,
      status: 'linked',
      reason: 'existing_guesty_listing_id',
    };
  }

  const nameHits = uniqueHits(listingsMatchingName(property, listings)).filter((id) => !claimed.has(id));
  if (nameHits.length === 1) {
    return {
      propertyId: property.id,
      propertyName: property.name || '',
      listingId: nameHits[0],
      status: 'matched',
      reason: 'name',
    };
  }
  if (nameHits.length > 1) {
    return {
      propertyId: property.id,
      propertyName: property.name || '',
      listingId: null,
      status: 'ambiguous',
      reason: 'multiple_name_matches',
    };
  }

  const addressHits = uniqueHits(listingsMatchingAddress(property, listings)).filter((id) => !claimed.has(id));
  if (addressHits.length === 1) {
    return {
      propertyId: property.id,
      propertyName: property.name || '',
      listingId: addressHits[0],
      status: 'matched',
      reason: 'address',
    };
  }
  if (addressHits.length > 1) {
    return {
      propertyId: property.id,
      propertyName: property.name || '',
      listingId: null,
      status: 'ambiguous',
      reason: 'multiple_address_matches',
    };
  }

  return {
    propertyId: property.id,
    propertyName: property.name || '',
    listingId: null,
    status: 'unmatched',
    reason: 'no_unique_name_or_address',
  };
}

function matchPropertiesToListings(properties, listings) {
  const claimed = new Set(
    (properties || [])
      .map((p) => (p.guesty_listing_id ? String(p.guesty_listing_id).trim() : ''))
      .filter(Boolean),
  );

  const results = [];
  const pending = [];

  for (const property of properties || []) {
    const result = matchPropertyToListing(property, listings, claimed);
    if (result.status === 'linked') {
      results.push(result);
    } else {
      pending.push(property);
    }
  }

  const tentative = pending.map((property) => matchPropertyToListing(property, listings, claimed));
  const listingCounts = {};
  for (const row of tentative) {
    if (row.status === 'matched' && row.listingId) {
      listingCounts[row.listingId] = (listingCounts[row.listingId] || 0) + 1;
    }
  }

  for (const row of tentative) {
    if (row.status === 'matched' && listingCounts[row.listingId] > 1) {
      results.push({
        ...row,
        listingId: null,
        status: 'ambiguous',
        reason: 'listing_claimed_by_multiple_properties',
      });
      continue;
    }
    if (row.status === 'matched' && row.listingId) claimed.add(row.listingId);
    results.push(row);
  }

  return results;
}

function unmatchedReport(matches) {
  return (matches || [])
    .filter((row) => row.status === 'unmatched' || row.status === 'ambiguous')
    .map((row) => ({
      property_id: row.propertyId,
      name: row.propertyName,
      status: row.status,
      reason: row.reason,
    }));
}

module.exports = {
  normalizeText,
  listingIdOf,
  matchPropertyToListing,
  matchPropertiesToListings,
  unmatchedReport,
};

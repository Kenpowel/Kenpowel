// WEBZ FIND - Google Places API (New) text search.
// Docs: https://developers.google.com/maps/documentation/places/web-service/text-search
import config from '../config.js';

const FIELDS = [
  'places.id', 'places.displayName', 'places.formattedAddress', 'places.addressComponents',
  'places.nationalPhoneNumber', 'places.internationalPhoneNumber', 'places.websiteUri',
  'places.rating', 'places.userRatingCount', 'places.location', 'places.primaryType',
  'places.primaryTypeDisplayName', 'places.businessStatus', 'nextPageToken',
].join(',');

export async function searchPlaces(query, location, { maxPages = 3, fetchImpl = fetch } = {}) {
  if (!config.google.placesKey) throw new Error('GOOGLE_PLACES_API_KEY is not set');
  const out = [];
  let pageToken;
  for (let page = 0; page < maxPages; page++) {
    const res = await fetchImpl('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': config.google.placesKey,
        'X-Goog-FieldMask': FIELDS,
      },
      body: JSON.stringify({ textQuery: `${query} in ${location}`, pageSize: 20, ...(pageToken && { pageToken }) }),
    });
    if (!res.ok) throw new Error(`Places API ${res.status}: ${await res.text()}`);
    const json = await res.json();
    for (const p of json.places || []) out.push(normalizePlace(p, query));
    pageToken = json.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}

export function normalizePlace(p, query = '') {
  const comp = type => p.addressComponents?.find(c => c.types?.includes(type));
  return {
    source: 'google_places',
    source_id: p.id,
    name: p.displayName?.text || 'Unknown business',
    category: p.primaryTypeDisplayName?.text || p.primaryType || query,
    address: p.formattedAddress || '',
    city: comp('locality')?.longText || comp('administrative_area_level_1')?.longText || '',
    country: comp('country')?.shortText || '',
    phone: p.internationalPhoneNumber || p.nationalPhoneNumber || '',
    website: p.websiteUri || '',
    rating: p.rating ?? null,
    reviews: p.userRatingCount ?? 0,
    lat: p.location?.latitude ?? null,
    lng: p.location?.longitude ?? null,
    operational: (p.businessStatus || 'OPERATIONAL') === 'OPERATIONAL',
  };
}

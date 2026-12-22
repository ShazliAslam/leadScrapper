// OpenStreetMap connector - official Overpass API + Nominatim geocoding (open data, ODbL).
// This source works without any API key and is the default discovery source.
import { fetchText, isProbablyHtml } from '../http.js';
import { geocode } from '../geo.js';
import { result, baseLead } from './util.js';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

// Category keyword -> OSM tag filters. Anything not listed falls back to a name search.
const CATEGORY_TAGS = {
  plumber: [{ craft: 'plumber' }, { amenity: 'plumber' }],
  plumbing: [{ craft: 'plumber' }],
  electrician: [{ craft: 'electrician' }],
  hvac: [{ craft: 'hvac' }, { office: 'company' }],
  roofing: [{ craft: 'roofer' }],
  roofer: [{ craft: 'roofer' }],
  carpenter: [{ craft: 'carpenter' }],
  painter: [{ craft: 'painter' }],
  landscaping: [{ craft: 'gardener' }, { shop: 'garden_centre' }],
  restaurant: [{ amenity: 'restaurant' }],
  cafe: [{ amenity: 'cafe' }],
  coffee: [{ amenity: 'cafe' }],
  bakery: [{ shop: 'bakery' }],
  dentist: [{ amenity: 'dentist' }],
  doctor: [{ amenity: 'doctors' }, { amenity: 'clinic' }],
  clinic: [{ amenity: 'clinic' }],
  hospital: [{ amenity: 'hospital' }],
  pharmacy: [{ amenity: 'pharmacy' }],
  gym: [{ leisure: 'fitness_centre' }],
  fitness: [{ leisure: 'fitness_centre' }],
  hotel: [{ tourism: 'hotel' }],
  lawyer: [{ office: 'lawyer' }],
  attorney: [{ office: 'lawyer' }],
  accountant: [{ office: 'accountant' }],
  accounting: [{ office: 'accountant' }],
  'real estate': [{ office: 'estate_agent' }],
  realtor: [{ office: 'estate_agent' }],
  'marketing agency': [{ office: 'advertising_agency' }, { office: 'marketing' }],
  advertising: [{ office: 'advertising_agency' }],
  'software company': [{ office: 'it' }, { office: 'software' }],
  it: [{ office: 'it' }],
  construction: [{ office: 'construction_company' }, { craft: 'builder' }],
  builder: [{ craft: 'builder' }],
  architect: [{ office: 'architect' }],
  'auto repair': [{ shop: 'car_repair' }],
  mechanic: [{ shop: 'car_repair' }],
  'car dealer': [{ shop: 'car' }],
  salon: [{ shop: 'hairdresser' }, { shop: 'beauty' }],
  barber: [{ shop: 'hairdresser' }],
  spa: [{ shop: 'beauty' }, { leisure: 'spa' }],
  veterinarian: [{ amenity: 'veterinary' }],
  vet: [{ amenity: 'veterinary' }],
  florist: [{ shop: 'florist' }],
  'insurance agency': [{ office: 'insurance' }],
  'financial advisor': [{ office: 'financial_advisor' }],
  'travel agency': [{ shop: 'travel_agency' }],
  'cleaning service': [{ craft: 'cleaning' }],
  'pest control': [{ craft: 'pest_control' }],
  'web design': [{ office: 'it' }, { office: 'advertising_agency' }],
  'digital agency': [{ office: 'advertising_agency' }],
};

function sanitizeRegex(value) {
  return String(value || '').replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

function buildQuery({ lat, lon, radius, keyword, limit }) {
  const tags = CATEGORY_TAGS[String(keyword || '').toLowerCase().trim()] || [];
  const around = `(around:${radius},${lat},${lon})`;
  const parts = [];
  for (const tag of tags.slice(0, 3)) {
    const [[k, v]] = Object.entries(tag);
    parts.push(`node["${k}"="${v}"]${around};`);
    parts.push(`way["${k}"="${v}"]${around};`);
  }
  const safe = sanitizeRegex(keyword);
  if (safe) {
    parts.push(`node["name"~"${safe}",i]${around};`);
    parts.push(`way["name"~"${safe}",i]${around};`);
  }
  if (!parts.length) return null;
  return `[out:json][timeout:25];(${parts.join('')});out center tags ${Math.min(Number(limit) || 40, 120)};`;
}

export default {
  slug: 'osm_overpass',
  name: 'OpenStreetMap (Overpass API)',
  kind: 'open_data',
  requiresKey: false,
  keyLabel: null,
  docsUrl: 'https://wiki.openstreetmap.org/wiki/Overpass_API',
  notes:
    'Open data (ODbL) from OpenStreetMap via the official Overpass API, geocoded with Nominatim. No key required. Coverage depends on local mapping; emails are rarely present and are never invented - the company website is researched afterwards.',

  async search(params) {
    const keyword = params.category || params.keyword || params.industry;
    if (!keyword) return result('error', { message: 'A category, keyword or industry is required.' });
    if (!params.city && !params.state && !params.country) {
      return result('error', { message: 'A location (city, state or country) is required for OpenStreetMap search.' });
    }

    const geo = await geocode({ city: params.city, state: params.state, country: params.country });
    if (!geo.ok) {
      return result('error', { message: `Could not geocode "${[params.city, params.state, params.country].filter(Boolean).join(', ')}": ${geo.error}` });
    }

    const radius = Math.max(1000, Math.min(Number(params.radius_km || 10) * 1000, 50000));
    const query = buildQuery({
      lat: geo.lat,
      lon: geo.lon,
      radius,
      keyword,
      limit: Math.min(Number(params.limit) || 30, 120),
    });
    if (!query) return result('error', { message: 'Could not build an Overpass query for this search.' });

    const errors = [];
    for (const endpoint of OVERPASS_ENDPOINTS) {
      const res = await fetchText(endpoint, {
        method: 'POST',
        timeout: 30000,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        accept: 'application/json',
      });
      if (!res.ok) {
        errors.push(`${endpoint} → HTTP ${res.status}${res.error ? ` (${res.error})` : ''}`);
        continue;
      }
      if (isProbablyHtml(res.text)) {
        errors.push(`${endpoint} → returned HTML instead of JSON`);
        continue;
      }
      let json;
      try {
        json = JSON.parse(res.text);
      } catch {
        errors.push(`${endpoint} → invalid JSON`);
        continue;
      }
      const elements = (json.elements || []).filter((el) => el.tags && el.tags.name);
      if (!elements.length) {
        return result('no_results', {
          httpStatus: res.status,
          url: endpoint,
          message: `OpenStreetMap has no mapped "${keyword}" businesses within ${Math.round(radius / 1000)} km of ${geo.display_name}.`,
        });
      }

      const seen = new Set();
      const leads = [];
      for (const el of elements) {
        const tags = el.tags;
        const name = tags.name;
        const key = `${name.toLowerCase()}|${tags['addr:city'] || ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const lat = el.lat ?? el.center?.lat ?? null;
        const lon = el.lon ?? el.center?.lon ?? null;
        leads.push(
          baseLead(
            {
              company_name: name,
              website: tags.website || tags['contact:website'] || tags.url || null,
              phone: tags.phone || tags['contact:phone'] || tags['contact:mobile'] || null,
              email: tags.email || tags['contact:email'] || null,
              address: [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ') || null,
              city: tags['addr:city'] || params.city || null,
              state: tags['addr:state'] || params.state || null,
              country: tags['addr:country'] || params.country || null,
              postal_code: tags['addr:postcode'] || null,
              category: tags.amenity || tags.craft || tags.office || tags.shop || tags.tourism || tags.leisure || null,
              description: tags.description || null,
              keywords: [tags.cuisine, tags['service:area'], tags.brand].filter(Boolean),
              source_url: `https://www.openstreetmap.org/${el.type}/${el.id}`,
              external_id: `${el.type}/${el.id}`,
              latitude: lat,
              longitude: lon,
              raw: tags,
            },
            this,
            params
          )
        );
        if (leads.length >= (Number(params.limit) || 30)) break;
      }

      return result('ok', {
        leads,
        httpStatus: res.status,
        url: endpoint,
        message: `${leads.length} mapped businesses found within ${Math.round(radius / 1000)} km of ${geo.display_name} (OpenStreetMap contributors, ODbL).`,
      });
    }

    return result('error', {
      message: `All Overpass API endpoints failed: ${errors.join('; ')}. Overpass enforces strict rate limits - retry in a few minutes.`,
    });
  },
};
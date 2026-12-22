// Google Maps / Places connector - official Places API (New) Text Search.
import { fetchText } from '../http.js';
import { result, baseLead, locationLabel } from './util.js';

const ENDPOINT = 'https://places.googleapis.com/v1/places:searchText';
const FIELD_MASK =
  'places.id,places.displayName,places.formattedAddress,places.websiteUri,places.nationalPhoneNumber,places.internationalPhoneNumber,places.primaryType,places.types,places.addressComponents,places.rating,places.userRatingCount,places.businessStatus,places.editorialSummary';

function component(components, type, short = false) {
  const hit = (components || []).find((c) => (c.types || []).includes(type));
  if (!hit) return null;
  return short ? hit.shortText : hit.longText;
}

export default {
  slug: 'google_places',
  name: 'Google Maps / Places',
  kind: 'api',
  requiresKey: true,
  keyLabel: 'Google Places API key',
  docsUrl: 'https://developers.google.com/maps/documentation/places/web-service/text-search',
  notes:
    'Official Google Places API (New). Requires a Google Cloud project with "Places API (New)" enabled and billing. Public google.com/maps pages must not be scraped.',

  async search(params, ctx) {
    if (!ctx.apiKey) {
      return result('needs_key', {
        message: 'Google Places API key is not configured. Add one in Integrations → Discovery sources.',
      });
    }
    const keyword = params.category || params.keyword || params.industry;
    if (!keyword) return result('error', { message: 'A category, keyword or industry is required.' });
    const query = `${keyword} in ${locationLabel(params) || 'the selected area'}`;

    const res = await fetchText(ENDPOINT, {
      method: 'POST',
      timeout: 15000,
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': ctx.apiKey,
        'X-Goog-FieldMask': FIELD_MASK,
      },
      body: JSON.stringify({ textQuery: query, pageSize: Math.min(Number(params.limit) || 20, 20) }),
      accept: 'application/json',
    });

    if (res.status === 400 || res.status === 403) {
      let detail = '';
      try {
        detail = JSON.parse(res.text)?.error?.message || '';
      } catch {
        /* ignore */
      }
      return result('needs_key', {
        httpStatus: res.status,
        url: ENDPOINT,
        message: `Google Places API rejected the request (HTTP ${res.status}). ${detail}`.trim(),
      });
    }
    if (!res.ok) {
      return result('error', { httpStatus: res.status, url: ENDPOINT, message: res.error || `Places API returned HTTP ${res.status}` });
    }

    let json;
    try {
      json = JSON.parse(res.text);
    } catch {
      return result('error', { httpStatus: res.status, url: ENDPOINT, message: 'Places API returned a non-JSON response.' });
    }

    const places = json.places || [];
    if (!places.length) {
      return result('no_results', { httpStatus: res.status, url: ENDPOINT, message: `No places matched "${query}".` });
    }

    const leads = places.slice(0, params.limit || 20).map((place) => {
      const comps = place.addressComponents || [];
      return baseLead(
        {
          company_name: place.displayName?.text || null,
          website: place.websiteUri || null,
          phone: place.nationalPhoneNumber || place.internationalPhoneNumber || null,
          address: place.formattedAddress || null,
          city: component(comps, 'locality') || component(comps, 'postal_town') || params.city || null,
          state: component(comps, 'administrative_area_level_1', true) || params.state || null,
          country: component(comps, 'country') || params.country || null,
          postal_code: component(comps, 'postal_code') || null,
          category: place.primaryTypeDisplayName?.text || place.primaryType || null,
          description: place.editorialSummary?.text || null,
          keywords: place.types || [],
          source_url: `https://www.google.com/maps/place/?q=place_id:${place.id}`,
          external_id: place.id,
          raw: { rating: place.rating, userRatingCount: place.userRatingCount, businessStatus: place.businessStatus },
        },
        this,
        params
      );
    });

    return result('ok', {
      leads,
      httpStatus: res.status,
      url: ENDPOINT,
      message: `${leads.length} places returned by the Places API for "${query}".`,
    });
  },
};
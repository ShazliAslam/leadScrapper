// Foursquare connector - migrated to Foursquare Places API (places-api.foursquare.com).
import { fetchText } from '../http.js';
import { result, baseLead, locationLabel } from './util.js';

const ENDPOINT = 'https://places-api.foursquare.com/places/search';
const API_VERSION = '2025-06-17';
const FIELDS = 'fsq_place_id,name,categories,location,tel,website,link,description,email';

function buildAuthHeader(rawKey) {
  const key = String(rawKey || '').trim().replace(/^Bearer\s+/i, '');
  if (!key) return null;
  return `Bearer ${key}`;
}

export default {
  slug: 'foursquare',
  name: 'Foursquare (Places API)',
  kind: 'api',
  requiresKey: true,
  keyLabel: 'Foursquare Places API key',
  docsUrl: 'https://docs.foursquare.com/fsq-developers-places/reference/migration-guide',
  notes:
    'Official Foursquare Places API (places-api.foursquare.com). Uses Bearer auth and X-places-api-version header. Missing fields are stored as null.',

  async search(params, ctx) {
    const authHeader = buildAuthHeader(ctx.apiKey);
    if (!authHeader) {
      return result('needs_key', {
        message: 'Foursquare API key is not configured. Add one in Integrations → Discovery sources.',
      });
    }

    const query = String(params.category || params.keyword || params.industry || '').trim();
    const near = String(
      [params.city, params.state || params.country].filter(Boolean).join(', ') || locationLabel(params) || ''
    ).trim();

    if (!query || !near) {
      return result('error', { message: 'Foursquare requires both a search term and a location.' });
    }

    const limit = Math.max(1, Math.min(Number(params.limit) || 20, 50));
    const url = `${ENDPOINT}?query=${encodeURIComponent(query)}&near=${encodeURIComponent(near)}&limit=${limit}&fields=${encodeURIComponent(FIELDS)}`;

    const res = await fetchText(url, {
      timeout: 15000,
      headers: {
        Authorization: authHeader,
        Accept: 'application/json',
        'X-places-api-version': API_VERSION,
      },
      accept: 'application/json',
    });

    if (res.status === 401 || res.status === 403) {
      return result('needs_key', {
        httpStatus: res.status,
        url,
        message: `Foursquare rejected the API key (HTTP ${res.status}). Check FOURSQUARE_API_KEY in Vercel env.`,
      });
    }

    if (!res.ok) {
      let detail = '';
      try {
        const errJson = JSON.parse(res.text || '{}');
        detail = errJson?.message ? ` — ${errJson.message}` : '';
      } catch {
        // ignore non-JSON error body
      }
      return result('error', {
        httpStatus: res.status,
        url,
        message: `${res.error || `Foursquare API returned HTTP ${res.status}`}${detail}`,
      });
    }

    let json;
    try {
      json = JSON.parse(res.text);
    } catch {
      return result('error', { httpStatus: res.status, url, message: 'Foursquare API returned a non-JSON response.' });
    }

    const places = json.results || json.places || [];
    if (!places.length) {
      return result('no_results', {
        httpStatus: res.status,
        url,
        message: `Foursquare returned no places for "${query}" near ${near}.`,
      });
    }

    const leads = places.slice(0, limit).map((p) => {
      const loc = p.location || {};
      const placeId = p.fsq_place_id || p.fsq_id || null;
      return baseLead(
        {
          company_name: p.name || null,
          website: p.website || p.website_url || null,
          phone: p.tel || null,
          email: p.email || null,
          address:
            loc.formatted_address ||
            [loc.address, loc.locality, loc.region, loc.postcode].filter(Boolean).join(', ') ||
            null,
          city: loc.locality || params.city || null,
          state: loc.region || params.state || null,
          country: loc.country || params.country || null,
          postal_code: loc.postcode || null,
          category: (p.categories || []).map((c) => c.name).join(', ') || null,
          keywords: (p.categories || []).map((c) => c.name),
          description: p.description || null,
          source_url: p.link || (placeId ? `https://foursquare.com/v/${placeId}` : null),
          external_id: placeId,
          latitude: loc.latitude ?? p.latitude ?? null,
          longitude: loc.longitude ?? p.longitude ?? null,
        },
        this,
        params
      );
    });

    return result('ok', {
      leads,
      httpStatus: res.status,
      url,
      message: `${leads.length} places returned by the Foursquare Places API.`,
    });
  },
};

// Foursquare connector - official Foursquare Places API v3.
// foursquare.com/search is disallowed by robots.txt, so only the licensed API is used.
import { fetchText } from '../http.js';
import { result, baseLead, locationLabel } from './util.js';

const ENDPOINT = 'https://api.foursquare.com/v3/places/search';
const FIELDS = 'fsq_id,name,categories,location,tel,website,link,description,email';

function buildAuthHeader(rawKey) {
  const key = String(rawKey || '').trim().replace(/^Bearer\s+/i, '');
  if (!key) return null;
  // Legacy Foursquare v3 keys start with "fsq3" and expect the raw key in Authorization.
  // Newer Foursquare Service API keys work with "Bearer <key>".
  return key.startsWith('fsq3') ? key : `Bearer ${key}`;
}

export default {
  slug: 'foursquare',
  name: 'Foursquare (Places API)',
  kind: 'api',
  requiresKey: true,
  keyLabel: 'Foursquare Places API key',
  docsUrl: 'https://docs.foursquare.com/developer/reference/place-search',
  notes:
    'Official Foursquare Places API v3. The public site requires login and robots.txt disallows /search. Website/email fields depend on the Foursquare plan and may be absent - missing values are stored as null.',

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

    const places = json.results || [];
    if (!places.length) {
      return result('no_results', {
        httpStatus: res.status,
        url,
        message: `Foursquare returned no places for "${query}" near ${near}.`,
      });
    }

    const leads = places.slice(0, limit).map((p) => {
      const loc = p.location || {};
      return baseLead(
        {
          company_name: p.name || null,
          website: p.website || null,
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
          source_url: p.link || `https://foursquare.com/v/${p.fsq_id}`,
          external_id: p.fsq_id,
          latitude: loc.latitude ?? null,
          longitude: loc.longitude ?? null,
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

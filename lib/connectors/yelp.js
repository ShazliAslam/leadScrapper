// Yelp connector - official Yelp Fusion API. Yelp's public website disallows crawling (robots.txt: Disallow: /).
import { fetchText } from '../http.js';
import { result, baseLead, locationLabel } from './util.js';

const ENDPOINT = 'https://api.yelp.com/v3/businesses/search';

function cleanLocation(params) {
  // Prefer concise "City, State" or "City, Country" to avoid Yelp HTTP 400 LOCATION_NOT_FOUND
  const concise = [params.city, params.state || params.country].filter(Boolean).join(', ').trim();
  if (concise) return concise;
  return String(locationLabel(params) || '').trim();
}

export default {
  slug: 'yelp',
  name: 'Yelp (Fusion API)',
  kind: 'api',
  requiresKey: true,
  keyLabel: 'Yelp Fusion API key',
  docsUrl: 'https://docs.developer.yelp.com/reference/v3_business_search',
  notes:
    'Official Yelp Fusion API. yelp.com/search is disallowed by robots.txt, so only the licensed API is used. The API does not expose business websites - only the Yelp listing URL is preserved.',

  async search(params, ctx) {
    const apiKey = String(ctx.apiKey || '').trim().replace(/^Bearer\s+/i, '');
    if (!apiKey) {
      return result('needs_key', {
        message: 'Yelp Fusion API key is not configured. Add one in Integrations → Discovery sources.',
      });
    }

    const term = String(params.category || params.keyword || params.industry || '').trim();
    const location = cleanLocation(params);
    if (!term || !location) {
      return result('error', { message: 'Yelp requires both a search term and a location.' });
    }

    const limit = Math.max(1, Math.min(Number(params.limit) || 20, 50));
    const url = `${ENDPOINT}?term=${encodeURIComponent(term)}&location=${encodeURIComponent(location)}&limit=${limit}`;

    const res = await fetchText(url, {
      timeout: 15000,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      accept: 'application/json',
    });

    if (res.status === 401 || res.status === 403) {
      return result('needs_key', {
        httpStatus: res.status,
        url,
        message: `Yelp rejected the API key (HTTP ${res.status}). Check YELP_API_KEY in Vercel env.`,
      });
    }
    if (res.status === 429) {
      return result('error', { httpStatus: 429, url, message: 'Yelp API rate limit reached - retry later.' });
    }
    if (!res.ok) {
      let detail = '';
      try {
        const errJson = JSON.parse(res.text || '{}');
        const desc = errJson?.error?.description || errJson?.error?.code;
        if (desc) detail = ` — ${desc}`;
      } catch {
        // ignore non-JSON error body
      }
      return result('error', {
        httpStatus: res.status,
        url,
        message: `${res.error || `Yelp API returned HTTP ${res.status}`}${detail}`,
      });
    }

    let json;
    try {
      json = JSON.parse(res.text);
    } catch {
      return result('error', { httpStatus: res.status, url, message: 'Yelp API returned a non-JSON response.' });
    }

    const businesses = json.businesses || [];
    if (!businesses.length) {
      return result('no_results', {
        httpStatus: res.status,
        url,
        message: `Yelp returned no businesses for "${term}" in ${location}.`,
      });
    }

    const leads = businesses.slice(0, limit).map((b) =>
      baseLead(
        {
          company_name: b.name || null,
          phone: b.display_phone || b.phone || null,
          address: b.location?.display_address?.join(', ') || null,
          city: b.location?.city || params.city || null,
          state: b.location?.state || params.state || null,
          country: b.location?.country || params.country || null,
          postal_code: b.location?.zip_code || null,
          category: (b.categories || []).map((c) => c.title).join(', ') || null,
          keywords: (b.categories || []).map((c) => c.title),
          source_url: b.url || null,
          external_id: b.id,
          latitude: b.coordinates?.latitude ?? null,
          longitude: b.coordinates?.longitude ?? null,
          raw: { rating: b.rating, review_count: b.review_count, price: b.price, is_closed: b.is_closed },
        },
        this,
        params
      )
    );

    return result('ok', {
      leads,
      httpStatus: res.status,
      url,
      message: `${leads.length} businesses returned by the Yelp Fusion API.`,
    });
  },
};

// Yellow Pages connector - public directory.
// www.yellowpages.com refuses robots.txt (HTTP 403) and serves a Cloudflare challenge.
// LeadPilot treats an unreadable robots.txt as "disallowed" and never bypasses challenges.
import { loadHtml, cleanText } from '../htmlx.js';
import { guardedFetch, result, baseLead, parseAddressString } from './util.js';

function parseListings(html, pageUrl, connector, params) {
  const $ = loadHtml(html);
  const leads = [];
  $('.result, .srp-listing').each((_, el) => {
    const $el = $(el);
    const $name = $el.find('.business-name, h2 a').first();
    const name = cleanText($name.text(), 120);
    if (!name) return;
    const href = $name.attr('href') || $el.find('a.business-name').attr('href');
    const street = cleanText($el.find('.street-address').first().text(), 120);
    const locality = cleanText($el.find('.locality').first().text(), 120);
    const parsed = parseAddressString([street, locality].filter(Boolean).join(', '));
    leads.push(
      baseLead(
        {
          company_name: name,
          phone: cleanText($el.find('.phones, .phone').first().text(), 40) || null,
          address: street || null,
          city: parsed.city || params.city || null,
          state: parsed.state || params.state || null,
          postal_code: parsed.postal_code || null,
          category: cleanText($el.find('.categories').first().text(), 120) || null,
          website: $el.find('a.track-visit-website, a[class*="website"]').first().attr('href') || null,
          source_url: href ? new URL(href, pageUrl).toString() : pageUrl,
        },
        connector,
        params
      )
    );
  });
  return leads;
}

export default {
  slug: 'yellowpages',
  name: 'Yellow Pages',
  kind: 'public_web',
  requiresKey: false,
  keyLabel: null,
  docsUrl: 'https://www.yellowpages.com/',
  notes:
    'www.yellowpages.com blocks robots.txt itself (HTTP 403) and serves a Cloudflare challenge to automated clients. An unreadable robots.txt is treated as disallowed. Use an authorized data provider (e.g. Google Places API) for this coverage.',

  async search(params) {
    const keyword = params.category || params.keyword || params.industry;
    const location = [params.city, params.state].filter(Boolean).join(', ');
    if (!keyword) return result('error', { message: 'A category, keyword or industry is required.' });
    const url = `https://www.yellowpages.com/search?search_terms=${encodeURIComponent(keyword)}${
      location ? `&geo_location_terms=${encodeURIComponent(location)}` : ''
    }`;

    const res = await guardedFetch(url, { timeout: 15000 });
    if (res.blocked === 'robots') {
      return result('blocked_robots', {
        url,
        robots: res.robots,
        message: `robots.txt could not be read or disallows this path (${res.robots.reason}). LeadPilot treats this as disallowed.`,
      });
    }
    if (res.blocked) {
      return result(res.blocked === 'captcha' ? 'captcha' : 'blocked_access', {
        url,
        httpStatus: res.status,
        robots: res.robots,
        message: `Yellow Pages served a challenge (${res.hint || `HTTP ${res.status}`}). No bypass is attempted.`,
      });
    }
    if (!res.ok) {
      return result('error', { url, httpStatus: res.status, robots: res.robots, message: res.error || `Yellow Pages returned HTTP ${res.status}.` });
    }
    const leads = parseListings(res.text, res.url, this, params).slice(0, Number(params.limit) || 20);
    if (!leads.length) {
      return result('parse_error', { url: res.url, httpStatus: res.status, robots: res.robots, message: 'Yellow Pages page fetched but no listings matched the parser.' });
    }
    return result('ok', { leads, url: res.url, httpStatus: res.status, robots: res.robots, message: `${leads.length} listings parsed from Yellow Pages.` });
  },
};
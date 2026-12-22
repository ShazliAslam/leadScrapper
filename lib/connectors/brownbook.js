// Brownbook connector - public directory (global).
// www.brownbook.net answers automated clients with a Cloudflare challenge; robots.txt is unreadable.
import { loadHtml, cleanText } from '../htmlx.js';
import { guardedFetch, result, baseLead, slugify } from './util.js';

function parseListings(html, pageUrl, connector, params) {
  const $ = loadHtml(html);
  const leads = [];
  $('.listing, .listing-item, [class*="listing"]').each((_, el) => {
    const $el = $(el);
    const $name = $el.find('h2 a, h3 a, .listing-name a').first();
    const name = cleanText($name.text(), 120);
    if (!name) return;
    const href = $name.attr('href');
    leads.push(
      baseLead(
        {
          company_name: name,
          phone: cleanText($el.find('[class*="phone"]').first().text(), 40) || null,
          address: cleanText($el.find('[class*="address"]').first().text(), 200) || null,
          category: cleanText($el.find('[class*="category"]').first().text(), 120) || null,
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
  slug: 'brownbook',
  name: 'Brownbook',
  kind: 'public_web',
  requiresKey: false,
  keyLabel: null,
  docsUrl: 'https://www.brownbook.net/',
  notes:
    'www.brownbook.net returns HTTP 403 for robots.txt and serves a Cloudflare challenge. LeadPilot treats an unreadable robots.txt as disallowed and never bypasses challenges.',

  async search(params) {
    const keyword = slugify(params.category || params.keyword || params.industry);
    const location = slugify([params.city, params.state].filter(Boolean).join('-'));
    if (!keyword) return result('error', { message: 'A category, keyword or industry is required.' });
    const url = `https://www.brownbook.net/search/${encodeURIComponent(keyword)}${location ? `/${encodeURIComponent(location)}` : ''}`;

    const res = await guardedFetch(url, { timeout: 15000 });
    if (res.blocked === 'robots') {
      return result('blocked_robots', { url, robots: res.robots, message: `robots.txt unreadable or disallowing (${res.robots.reason}).` });
    }
    if (res.blocked) {
      return result(res.blocked === 'captcha' ? 'captcha' : 'blocked_access', {
        url,
        httpStatus: res.status,
        robots: res.robots,
        message: `Brownbook served a challenge (${res.hint || `HTTP ${res.status}`}). No bypass is attempted.`,
      });
    }
    if (!res.ok) {
      return result('error', { url, httpStatus: res.status, robots: res.robots, message: res.error || `Brownbook returned HTTP ${res.status}.` });
    }
    const leads = parseListings(res.text, res.url, this, params).slice(0, Number(params.limit) || 20);
    if (!leads.length) {
      return result('parse_error', { url: res.url, httpStatus: res.status, robots: res.robots, message: 'Brownbook page fetched but no listings matched the parser.' });
    }
    return result('ok', { leads, url: res.url, httpStatus: res.status, robots: res.robots, message: `${leads.length} listings parsed from Brownbook.` });
  },
};
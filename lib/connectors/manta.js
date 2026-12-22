// Manta connector - public directory.
// robots.txt contains both Allow: /search and Disallow: /search (tie → allow per RFC 9309),
// but manta.com serves a Cloudflare interstitial to automated clients. We stop and report.
import { loadHtml, cleanText } from '../htmlx.js';
import { guardedFetch, result, baseLead } from './util.js';

function parseListings(html, pageUrl, connector, params) {
  const $ = loadHtml(html);
  const leads = [];
  $('.search-results .card, .card').each((_, el) => {
    const $el = $(el);
    const $name = $el.find('.card-title a, h2 a, h3 a').first();
    const name = cleanText($name.text(), 120);
    if (!name) return;
    const href = $name.attr('href');
    leads.push(
      baseLead(
        {
          company_name: name,
          phone: cleanText($el.find('.card-phone, [class*="phone"]').first().text(), 40) || null,
          address: cleanText($el.find('.card-address, [class*="address"]').first().text(), 200) || null,
          description: cleanText($el.find('.card-description, p').first().text(), 400) || null,
          website: $el.find('a[href^="http"]').filter((_, a) => !/manta\.com/i.test($(a).attr('href') || '')).first().attr('href') || null,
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
  slug: 'manta',
  name: 'Manta',
  kind: 'public_web',
  requiresKey: false,
  keyLabel: null,
  docsUrl: 'https://www.manta.com/',
  notes:
    'robots.txt is contradictory for /search (Allow and Disallow of equal length - RFC 9309 resolves the tie in favour of Allow), but manta.com answers automated clients with a Cloudflare challenge. LeadPilot does not bypass challenges.',

  async search(params) {
    const keyword = params.category || params.keyword || params.industry;
    const location = [params.city, params.state].filter(Boolean).join(' ');
    if (!keyword) return result('error', { message: 'A category, keyword or industry is required.' });
    const url = `https://www.manta.com/search?search=${encodeURIComponent(keyword)}${
      location ? `&search_location=${encodeURIComponent(location)}` : ''
    }`;

    const res = await guardedFetch(url, { timeout: 15000 });
    if (res.blocked === 'robots') {
      return result('blocked_robots', { url, robots: res.robots, message: `robots.txt disallows this path (${res.robots.rule || res.robots.reason}).` });
    }
    if (res.blocked) {
      return result(res.blocked === 'captcha' ? 'captcha' : 'blocked_access', {
        url,
        httpStatus: res.status,
        robots: res.robots,
        message: `Manta served a Cloudflare challenge (${res.hint || `HTTP ${res.status}`}). Automation is blocked - no bypass is attempted.`,
      });
    }
    if (!res.ok) {
      return result('error', { url, httpStatus: res.status, robots: res.robots, message: res.error || `Manta returned HTTP ${res.status}.` });
    }
    const leads = parseListings(res.text, res.url, this, params).slice(0, Number(params.limit) || 20);
    if (!leads.length) {
      return result('parse_error', { url: res.url, httpStatus: res.status, robots: res.robots, message: 'Manta page fetched but no listings matched the parser.' });
    }
    return result('ok', { leads, url: res.url, httpStatus: res.status, robots: res.robots, message: `${leads.length} listings parsed from Manta.` });
  },
};
// Chamber of Commerce business directory connector.
// www.chamberofcommerce.com blocks robots.txt (HTTP 403) and serves a Cloudflare challenge.
import { loadHtml, cleanText } from '../htmlx.js';
import { guardedFetch, result, baseLead, slugify } from './util.js';

function parseListings(html, pageUrl, connector, params) {
  const $ = loadHtml(html);
  const leads = [];
  $('.business-card, [class*="business-card"], .directory-listing').each((_, el) => {
    const $el = $(el);
    const $name = $el.find('h2 a, h3 a, [class*="name"] a').first();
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
          website: $el.find('a[href^="http"]').filter((_, a) => !/chamberofcommerce\.com/i.test($(a).attr('href') || '')).first().attr('href') || null,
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
  slug: 'chamber',
  name: 'Chamber of Commerce directories',
  kind: 'public_web',
  requiresKey: false,
  keyLabel: null,
  docsUrl: 'https://www.chamberofcommerce.com/business-directory',
  notes:
    'www.chamberofcommerce.com returns HTTP 403 for robots.txt and serves a Cloudflare challenge. LeadPilot treats an unreadable robots.txt as disallowed. Individual local chambers often publish their own member directories - point a custom source at those where terms permit.',

  async search(params) {
    const keyword = params.category || params.keyword || params.industry;
    if (!keyword) return result('error', { message: 'A category, keyword or industry is required.' });
    const country = slugify(params.country || 'united-states');
    const state = slugify(params.state || '');
    const city = slugify(params.city || '');
    const path = [country, state, city].filter(Boolean).join('/');
    const url = `https://www.chamberofcommerce.com/business-directory/${path}?query=${encodeURIComponent(keyword)}`;

    const res = await guardedFetch(url, { timeout: 15000 });
    if (res.blocked === 'robots') {
      return result('blocked_robots', { url, robots: res.robots, message: `robots.txt unreadable or disallowing (${res.robots.reason}).` });
    }
    if (res.blocked) {
      return result(res.blocked === 'captcha' ? 'captcha' : 'blocked_access', {
        url,
        httpStatus: res.status,
        robots: res.robots,
        message: `Chamber directory served a challenge (${res.hint || `HTTP ${res.status}`}). No bypass is attempted.`,
      });
    }
    if (!res.ok) {
      return result('error', { url, httpStatus: res.status, robots: res.robots, message: res.error || `Chamber directory returned HTTP ${res.status}.` });
    }
    const leads = parseListings(res.text, res.url, this, params).slice(0, Number(params.limit) || 20);
    if (!leads.length) {
      return result('parse_error', { url: res.url, httpStatus: res.status, robots: res.robots, message: 'Chamber page fetched but no listings matched the parser.' });
    }
    return result('ok', { leads, url: res.url, httpStatus: res.status, robots: res.robots, message: `${leads.length} listings parsed from the Chamber directory.` });
  },
};
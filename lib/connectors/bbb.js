// BBB connector - public directory.
// bbb.org robots.txt disallows every URL containing a query string ("Disallow: /*?"),
// which covers the public search. LeadPilot therefore reports the block instead of scraping.
import { loadHtml, cleanText } from '../htmlx.js';
import { guardedFetch, result, baseLead } from './util.js';

function parseListings(html, pageUrl, connector, params) {
  const $ = loadHtml(html);
  const leads = [];
  $('.result-item, [class*="result-item"]').each((_, el) => {
    const $el = $(el);
    const $name = $el.find('h2 a, h3 a, [class*="bds-h2"] a').first();
    const name = cleanText($name.text(), 120);
    if (!name) return;
    const href = $name.attr('href');
    leads.push(
      baseLead(
        {
          company_name: name,
          phone: cleanText($el.find('[class*="phone"]').first().text(), 40) || null,
          address: cleanText($el.find('address, [class*="address"]').first().text(), 200) || null,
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
  slug: 'bbb',
  name: 'Better Business Bureau',
  kind: 'public_web',
  requiresKey: false,
  keyLabel: null,
  docsUrl: 'https://www.bbb.org/',
  notes:
    'bbb.org robots.txt disallows any URL with a query string (Disallow: /*?), which covers the public business search, and it publishes content-signal directives. LeadPilot honours robots.txt; BBB data requires a licensed feed.',

  async search(params) {
    const keyword = params.category || params.keyword || params.industry;
    const location = [params.city, params.state].filter(Boolean).join(', ');
    if (!keyword) return result('error', { message: 'A category, keyword or industry is required.' });
    const url = `https://www.bbb.org/search?find_country=USA&find_text=${encodeURIComponent(keyword)}${
      location ? `&find_loc=${encodeURIComponent(location)}` : ''
    }`;

    const res = await guardedFetch(url, { timeout: 15000 });
    if (res.blocked === 'robots') {
      return result('blocked_robots', {
        url,
        robots: res.robots,
        message: `robots.txt disallows this search URL (${res.robots.rule || res.robots.reason}). BBB search pages cannot be automated - use a licensed BBB feed.`,
      });
    }
    if (res.blocked) {
      return result(res.blocked === 'captcha' ? 'captcha' : 'blocked_access', {
        url,
        httpStatus: res.status,
        robots: res.robots,
        message: `BBB served a challenge (${res.hint || `HTTP ${res.status}`}). No bypass is attempted.`,
      });
    }
    if (!res.ok) {
      return result('error', { url, httpStatus: res.status, robots: res.robots, message: res.error || `BBB returned HTTP ${res.status}.` });
    }
    const leads = parseListings(res.text, res.url, this, params).slice(0, Number(params.limit) || 20);
    if (!leads.length) {
      return result('parse_error', { url: res.url, httpStatus: res.status, robots: res.robots, message: 'BBB page fetched but no listings matched the parser.' });
    }
    return result('ok', { leads, url: res.url, httpStatus: res.status, robots: res.robots, message: `${leads.length} listings parsed from BBB.` });
  },
};
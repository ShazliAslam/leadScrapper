// Yell (UK) connector - public directory.
// robots.txt allows crawling (User-agent: * → Allow: /, content-signal: search=yes),
// but the site is protected by a bot challenge. We respect it and report the block.
import { loadHtml, cleanText } from '../htmlx.js';
import { guardedFetch, result, baseLead, slugify } from './util.js';

function parseListings(html, pageUrl, connector, params) {
  const $ = loadHtml(html);
  const leads = [];
  const blocks = $('.businessCapsule, [class*="businessCapsule"]').toArray();
  for (const el of blocks) {
    const $el = $(el);
    const $name = $el.find('h2 a, [class*="businessCapsule--name"] a').first();
    const name = cleanText($name.text(), 120);
    if (!name) continue;
    const href = $name.attr('href');
    const tel = $el.find('a[href^="tel:"]').first().attr('href');
    const website = $el.find('a[class*="website"], a[data-tracking*="website"]').first().attr('href');
    leads.push(
      baseLead(
        {
          company_name: name,
          phone: tel ? tel.replace(/^tel:/i, '') : null,
          website: website && /^https?:/i.test(website) ? website : null,
          address: cleanText($el.find('[class*="address"]').first().text(), 200) || null,
          category: cleanText($el.find('[class*="category"], [class*="tags"]').first().text(), 120) || null,
          source_url: href ? new URL(href, pageUrl).toString() : pageUrl,
        },
        connector,
        params
      )
    );
  }
  return leads;
}

export default {
  slug: 'yell',
  name: 'Yell (UK)',
  kind: 'public_web',
  requiresKey: false,
  keyLabel: null,
  docsUrl: 'https://www.yell.com/',
  notes:
    'robots.txt allows crawling for all agents (Allow: /, content-signal: search=yes, ai-train=no), but www.yell.com serves a bot challenge to automated clients. LeadPilot does not bypass it - if you have an authorized Yell data feed, enable it through a licensed provider.',

  async search(params) {
    const keyword = slugify(params.category || params.keyword || params.industry);
    const location = slugify(params.city || params.state);
    if (!keyword) return result('error', { message: 'A category, keyword or industry is required.' });
    const url = location
      ? `https://www.yell.com/search/${encodeURIComponent(`${keyword}+${location}`)}`
      : `https://www.yell.com/search/${encodeURIComponent(keyword)}`;

    const res = await guardedFetch(url, { timeout: 15000 });
    if (res.blocked === 'robots') {
      return result('blocked_robots', { url, robots: res.robots, message: `robots.txt disallows this path (${res.robots.rule || res.robots.reason}).` });
    }
    if (res.blocked) {
      return result(res.blocked === 'captcha' ? 'captcha' : 'blocked_access', {
        url,
        httpStatus: res.status,
        robots: res.robots,
        message: `Yell served a bot challenge (${res.hint || `HTTP ${res.status}`}) although robots.txt permits the path. LeadPilot never bypasses access controls - automation for this source is blocked without an authorized provider.`,
      });
    }
    if (!res.ok) {
      return result('error', { url, httpStatus: res.status, robots: res.robots, message: res.error || `Yell returned HTTP ${res.status}.` });
    }

    const leads = parseListings(res.text, res.url, this, params).slice(0, Number(params.limit) || 20);
    if (!leads.length) {
      return result('parse_error', {
        url: res.url,
        httpStatus: res.status,
        robots: res.robots,
        message: 'Yell page fetched but no listing elements matched the parser (markup changed or no results).',
      });
    }
    return result('ok', { leads, url: res.url, httpStatus: res.status, robots: res.robots, message: `${leads.length} listings parsed from Yell.` });
  },
};
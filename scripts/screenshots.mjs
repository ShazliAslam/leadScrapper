import { chromium } from 'playwright';
const BASE = 'https://1zgs6f.vercel.app';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(2000);
await page.screenshot({ path: '/tmp/shots/01-login.png' });

await page.fill('input[type=email]', 'demo@example.com');
await page.fill('input[type=password]', 'password123');
await page.click('button[type=submit]');
await page.waitForURL(`${BASE}/`, { timeout: 20000 });
await page.waitForTimeout(2500);
await page.screenshot({ path: '/tmp/shots/02-overview.png' });

const routes = [
  ['/leads', '03-leads'],
  ['/research', '04-research'],
  ['/qualification', '05-qualification'],
  ['/campaigns', '06-campaigns'],
  ['/approvals', '07-approvals'],
  ['/follow-ups', '08-followups'],
  ['/inbox', '09-inbox'],
  ['/analytics', '10-analytics'],
  ['/automation', '11-automation'],
  ['/integrations', '12-integrations'],
  ['/settings', '13-settings'],
];
for (const [route, name] of routes) {
  await page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1800);
  await page.screenshot({ path: `/tmp/shots/${name}.png`, fullPage: false });
}
// lead detail
await page.goto(`${BASE}/leads`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1500);
const firstLead = page.locator('table tbody tr a').first();
if (await firstLead.count()) {
  await firstLead.click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: '/tmp/shots/14-lead-detail.png' });
}
// mobile
const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
await mobile.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await mobile.fill('input[type=email]', 'demo@example.com');
await mobile.fill('input[type=password]', 'password123');
await mobile.click('button[type=submit]');
await mobile.waitForURL(`${BASE}/`, { timeout: 20000 });
await mobile.waitForTimeout(2500);
await mobile.screenshot({ path: '/tmp/shots/15-mobile.png' });

console.log('console errors:', errors.length ? errors.slice(0, 8) : 'none');
await browser.close();

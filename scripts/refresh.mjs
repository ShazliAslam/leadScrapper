const BASE = 'https://1zgs6f.vercel.app';
let token = null;
async function api(method, path, body) {
  const res = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { ok: res.ok, status: res.status, json };
}
const auth = await api('POST', '/api/auth', { action: 'signin', email: 'demo@example.com', password: 'password123' });
token = auth.json.session.access_token;

const disc = await api('GET', '/api/discovery');
console.log('--- live connector status ---');
for (const s of disc.json.sources) {
  const r = await api('POST', '/api/discovery', { action: 'test', sourceSlug: s.slug, profileId: disc.json.profiles[0]?.id });
  console.log(`${s.slug.padEnd(15)} ${String(r.json.status).padEnd(15)} ${(r.json.message || '').slice(0, 80)}`);
}

console.log('\n--- refreshing research + emails ---');
const leads = await api('GET', '/api/leads?pageSize=50');
const withSite = leads.json.leads.filter((l) => l.website);
for (const lead of withSite.slice(0, 6)) {
  const r = await api('POST', '/api/research', { action: 'extract', leadIds: [lead.id] });
  const res = r.json.results?.[0];
  console.log(`${lead.company_name.padEnd(34)} ${res?.status} — ${res?.message || ''}`.slice(0, 130));
  if (lead.email) {
    await api('POST', '/api/research', { action: 'qualify', leadIds: [lead.id] });
    const g = await api('POST', '/api/research', { action: 'generate-email', leadIds: [lead.id], force: true });
    console.log(`   emails: ${g.json.results?.[0]?.ok ? 'regenerated' : g.json.results?.[0]?.reason}`);
  }
}

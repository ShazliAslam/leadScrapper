import fs from 'node:fs';
import path from 'node:path';
import supabase from '../lib/db.js';
import { runSourceDiscovery } from '../lib/discovery.js';

function loadSerials() {
  const fromEnv = String(process.env.USPTO_SERIALS || '')
    .split(/[\s,]+/)
    .map((s) => s.replace(/\D/g, ''))
    .filter((s) => s.length >= 7 && s.length <= 8);

  if (fromEnv.length) return [...new Set(fromEnv)];

  const seedPath = path.resolve(process.cwd(), 'data/uspto-seeds.json');
  if (!fs.existsSync(seedPath)) return [];

  try {
    const raw = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
    const list = Array.isArray(raw) ? raw : raw?.serials || [];
    return [...new Set(list.map((s) => String(s || '').replace(/\D/g, '')).filter((s) => s.length >= 7 && s.length <= 8))];
  } catch {
    return [];
  }
}

async function main() {
  const rawLimit = Number(process.env.DAILY_LEAD_LIMIT || 75);
  const dailyLimit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.round(rawLimit), 50), 100) : 75;

  const serials = loadSerials().slice(0, dailyLimit);
  if (!serials.length) {
    console.log('USPTO ingest skipped: no serials in USPTO_SERIALS or data/uspto-seeds.json.');
    return;
  }

  // Optional: attach the first active discovery profile if one exists
  const { data: profiles } = await supabase.from('profiles').select('*').limit(1);
  const profile = profiles?.[0] || null;

  const result = await runSourceDiscovery({
    sourceSlug: 'uspto',
    profile: profile ? { ...profile, daily_limit: dailyLimit, serials } : { name: 'USPTO Daily', daily_limit: dailyLimit, serials },
    limit: dailyLimit,
    ignoreEnabled: true,
  });

  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error('USPTO daily ingest failed:', err);
  process.exit(1);
});

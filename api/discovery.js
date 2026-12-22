// Discovery API: sources (enable/disable, keys, live status), profiles and discovery runs.
import supabase, { nowIso, logActivity, startRun, finishRun } from '../lib/db.js';
import { cors, serverError, badRequest } from '../lib/api.js';
import { authenticate } from '../lib/auth.js';
import { SOURCE_CATALOG, getConnector } from '../lib/connectors/index.js';
import { runSourceDiscovery, runProfileDiscovery, normalizeProfile } from '../lib/discovery.js';
import { encrypt } from '../lib/crypto.js';

export const config = { maxDuration: 60 };

function publicSource(row) {
  const { config: cfg, ...rest } = row;
  return {
    ...rest,
    has_key: !!(cfg && cfg.api_key_enc),
    config: cfg ? Object.fromEntries(Object.entries(cfg).filter(([k]) => k !== 'api_key_enc')) : {},
  };
}

export default async function handler(req, res) {
  if (cors(req, res)) return;
  const auth = await authenticate(req, res);
  if (!auth) return;

  try {
    if (req.method === 'GET') {
      const [{ data: sources }, { data: profiles }, { data: runs }, { data: leads }] = await Promise.all([
        supabase.from('sources').select('*').order('id'),
        supabase.from('discovery_profiles').select('*').order('created_at', { ascending: false }),
        supabase.from('automation_runs').select('*').eq('run_type', 'discovery').order('started_at', { ascending: false }).limit(20),
        supabase.from('leads').select('source_slug,source_name').limit(10000),
      ]);

      const perSource = {};
      for (const lead of leads || []) {
        const key = lead.source_slug || 'unknown';
        perSource[key] = (perSource[key] || 0) + 1;
      }

      const catalog = SOURCE_CATALOG.map((c) => {
        const row = (sources || []).find((s) => s.slug === c.slug);
        return row ? publicSource(row) : { ...c, id: null, total_leads: perSource[c.slug] || 0, not_seeded: true };
      });

      return res.status(200).json({
        sources: catalog,
        profiles: (profiles || []).map(normalizeProfile),
        runs: runs || [],
        leads_per_source: perSource,
      });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const action = body.action;

      if (action === 'run') {
        const { data: profile } = body.profileId
          ? await supabase.from('discovery_profiles').select('*').eq('id', body.profileId).maybeSingle()
          : { data: null };
        const run = await startRun('discovery', 'manual', auth.user.id);
        const result = await runSourceDiscovery({
          sourceSlug: body.sourceSlug,
          profile,
          limit: Number(body.limit) || 20,
          userId: auth.user.id,
          dryRun: !!body.dryRun,
        });
        if (result.status === 'ok' && !body.dryRun) {
          await supabase
            .from('discovery_profiles')
            .update({ last_run_at: nowIso() })
            .eq('id', body.profileId || 0);
        }
        await finishRun(run, {
          status: result.status === 'ok' ? 'success' : result.status === 'no_results' ? 'success' : 'failed',
          summary: `${result.name || body.sourceSlug}: ${result.message}`,
          leads_found: result.inserted || 0,
          leads_deduped: result.duplicates || 0,
          steps: [result],
          errors: result.status === 'ok' || result.status === 'no_results' ? [] : [result.message],
        });
        return res.status(200).json(result);
      }

      if (action === 'run-profile') {
        const { data: profile } = await supabase.from('discovery_profiles').select('*').eq('id', body.profileId).maybeSingle();
        if (!profile) return badRequest(res, 'Discovery profile not found.');
        const run = await startRun('discovery', 'manual', auth.user.id);
        const result = await runProfileDiscovery({
          profile,
          sourceSlugs: body.sourceSlugs,
          limitPerSource: Number(body.limitPerSource) || 15,
          userId: auth.user.id,
        });
        await supabase.from('discovery_profiles').update({ last_run_at: nowIso() }).eq('id', profile.id);
        await finishRun(run, {
          status: 'success',
          summary: `${profile.name}: ${result.totals.inserted} new leads, ${result.totals.duplicates} duplicates, ${result.totals.filtered} filtered out`,
          leads_found: result.totals.inserted,
          leads_deduped: result.totals.duplicates,
          steps: result.results,
        });
        return res.status(200).json(result);
      }

      if (action === 'test') {
        const { data: profile } = body.profileId
          ? await supabase.from('discovery_profiles').select('*').eq('id', body.profileId).maybeSingle()
          : { data: null };
        const testProfile = profile || {
          id: null,
          name: 'Connector test',
          industry: 'Home services',
          category: 'plumber',
          keywords: ['plumber'],
          city: 'Austin',
          state: 'TX',
          country: 'United States',
          radius_km: 10,
          daily_limit: 10,
          include_criteria: [],
          exclude_criteria: [],
        };
        const result = await runSourceDiscovery({
          sourceSlug: body.sourceSlug,
          profile: testProfile,
          limit: 5,
          userId: auth.user.id,
          dryRun: true,
          ignoreEnabled: true,
        });
        return res.status(200).json(result);
      }

      if (action === 'toggle') {
        const { data: source } = await supabase.from('sources').select('*').eq('slug', body.sourceSlug).maybeSingle();
        if (!source) return res.status(404).json({ error: 'Source not found.' });
        const { data } = await supabase
          .from('sources')
          .update({ enabled: !!body.enabled, last_status: body.enabled ? source.last_status : 'disabled' })
          .eq('id', source.id)
          .select()
          .single();
        await logActivity({
          userId: auth.user.id,
          entityType: 'source',
          entityId: source.id,
          action: body.enabled ? 'source_enabled' : 'source_disabled',
          detail: `${source.name} ${body.enabled ? 'enabled' : 'disabled'}`,
        });
        return res.status(200).json({ source: publicSource(data) });
      }

      if (action === 'create-profile' || action === 'update-profile') {
        const payload = {
          name: String(body.name || '').trim(),
          industry: body.industry || null,
          category: body.category || null,
          keywords: Array.isArray(body.keywords) ? body.keywords : [],
          country: body.country || null,
          state: body.state || null,
          city: body.city || null,
          radius_km: Number(body.radius_km) || 10,
          size: body.size || null,
          include_criteria: Array.isArray(body.include_criteria) ? body.include_criteria : [],
          exclude_criteria: Array.isArray(body.exclude_criteria) ? body.exclude_criteria : [],
          daily_limit: Number(body.daily_limit) || 20,
          sources: Array.isArray(body.sources) ? body.sources : [],
          enabled: body.enabled !== false,
        };
        if (!payload.name) return badRequest(res, 'A profile name is required.');
        if (!payload.category && !payload.industry && !payload.keywords.length) {
          return badRequest(res, 'Provide at least a category, an industry or one keyword.');
        }
        if (!payload.city && !payload.state && !payload.country) {
          return badRequest(res, 'Provide at least one location field (country, state or city).');
        }

        if (action === 'create-profile') {
          const { data, error } = await supabase
            .from('discovery_profiles')
            .insert({ ...payload, created_at: nowIso() })
            .select()
            .single();
          if (error) throw new Error(error.message);
          await logActivity({ userId: auth.user.id, entityType: 'profile', entityId: data.id, action: 'profile_created', detail: `Discovery profile "${data.name}" created` });
          return res.status(201).json({ profile: normalizeProfile(data) });
        }
        const { data, error } = await supabase
          .from('discovery_profiles')
          .update(payload)
          .eq('id', body.id)
          .select()
          .single();
        if (error) throw new Error(error.message);
        return res.status(200).json({ profile: normalizeProfile(data) });
      }

      if (action === 'delete-profile') {
        const { error } = await supabase.from('discovery_profiles').delete().eq('id', body.id);
        if (error) throw new Error(error.message);
        return res.status(200).json({ ok: true });
      }

      if (action === 'save-key') {
        const connector = getConnector(body.sourceSlug);
        if (!connector) return res.status(404).json({ error: 'Unknown source.' });
        if (!connector.requiresKey) return badRequest(res, 'This source does not use an API key.');
        const { data: source } = await supabase.from('sources').select('*').eq('slug', body.sourceSlug).maybeSingle();
        if (!source) return res.status(404).json({ error: 'Source not found.' });
        const config = { ...(source.config || {}) };
        if (body.apiKey) config.api_key_enc = encrypt(String(body.apiKey).trim());
        else if (body.clear) delete config.api_key_enc;
        const { data } = await supabase.from('sources').update({ config }).eq('id', source.id).select().single();
        return res.status(200).json({ source: publicSource(data) });
      }

      return badRequest(res, `Unknown discovery action "${action}".`);
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return serverError(res, err, 'discovery API');
  }
}
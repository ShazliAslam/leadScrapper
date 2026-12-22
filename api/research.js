// Research + AI API: website extraction, contact validation, qualification and email generation.
import supabase from '../lib/db.js';
import { cors, serverError, badRequest } from '../lib/api.js';
import { authenticate } from '../lib/auth.js';
import { researchLead, validateContacts } from '../lib/extraction.js';
import { qualifyLead } from '../lib/qualify.js';
import { generateEmailsForLead } from '../lib/emailgen.js';
import { getSettings } from '../lib/settings.js';
import { getAiConfig } from '../lib/ai.js';

export const config = { maxDuration: 60 };

async function loadLeadContext(leadId) {
  const [{ data: lead }, { data: research }, { data: contacts }, { data: scores }] = await Promise.all([
    supabase.from('leads').select('*').eq('id', leadId).maybeSingle(),
    supabase.from('research').select('*').eq('lead_id', leadId).order('created_at', { ascending: false }).limit(1),
    supabase.from('contacts').select('*').eq('lead_id', leadId),
    supabase.from('scores').select('*').eq('lead_id', leadId).order('created_at', { ascending: false }).limit(1),
  ]);
  return { lead, research: research?.[0] || null, contacts: contacts || [], score: scores?.[0] || null };
}

export default async function handler(req, res) {
  if (cors(req, res)) return;
  const auth = await authenticate(req, res);
  if (!auth) return;

  try {
    if (req.method === 'GET') {
      const { leadId, limit } = req.query || {};
      const ai = await getAiConfig();

      if (leadId) {
        const [{ data: research }, { data: scores }, { data: contacts }] = await Promise.all([
          supabase.from('research').select('*').eq('lead_id', leadId).order('created_at', { ascending: false }),
          supabase.from('scores').select('*').eq('lead_id', leadId).order('created_at', { ascending: false }),
          supabase.from('contacts').select('*').eq('lead_id', leadId),
        ]);
        return res.status(200).json({ research: research || [], scores: scores || [], contacts: contacts || [] });
      }

      const [{ data: research }, { data: leads }, { data: scores }, { data: contacts }] = await Promise.all([
        supabase.from('research').select('*').order('created_at', { ascending: false }).limit(Number(limit) || 40),
        supabase.from('leads').select('id,company_name,website,status,stage,score,tier,city,state,country,source_name,source_url,discovered_at,email,contact_name,contact_title,category,industry').limit(2000),
        supabase.from('scores').select('*').order('created_at', { ascending: false }).limit(200),
        supabase.from('contacts').select('*').limit(5000),
      ]);
      const leadMap = Object.fromEntries((leads || []).map((l) => [l.id, l]));

      return res.status(200).json({
        ai: ai ? { provider: ai.provider, model: ai.model, configured: true } : { configured: false },
        research: (research || []).map((r) => ({ ...r, lead: leadMap[r.lead_id] || null })),
        scores: (scores || []).map((s) => ({ ...s, lead: leadMap[s.lead_id] || null })),
        leads: leads || [],
        contacts: contacts || [],
      });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const action = body.action;
      const ids = Array.isArray(body.leadIds) ? body.leadIds : body.leadId ? [body.leadId] : [];
      const settings = await getSettings();

      if (action === 'extract') {
        if (!ids.length) return badRequest(res, 'Select at least one lead.');
        const results = [];
        for (const id of ids.slice(0, 3)) {
          const { data: lead } = await supabase.from('leads').select('*').eq('id', id).maybeSingle();
          if (!lead) continue;
          const r = await researchLead(lead, { userId: auth.user.id });
          results.push({ id, status: r.status, message: r.research?.message, emails: r.research?.emails?.length || 0 });
        }
        return res.status(200).json({ ok: true, results, limited: ids.length > 3 });
      }

      if (action === 'validate') {
        const result = await validateContacts({ limit: 25, leadIds: ids.length ? ids : null });
        return res.status(200).json({ ok: true, ...result });
      }

      if (action === 'qualify') {
        if (!ids.length) return badRequest(res, 'Select at least one lead.');
        const results = [];
        for (const id of ids.slice(0, 8)) {
          const ctx = await loadLeadContext(id);
          if (!ctx.lead) continue;
          const r = await qualifyLead({
            lead: ctx.lead,
            research: ctx.research,
            contacts: ctx.contacts,
            settings,
            engine: body.engine || 'auto',
            userId: auth.user.id,
          });
          results.push({
            id,
            ok: r.ok,
            score: r.score?.score,
            tier: r.score?.tier,
            engine: r.score?.engine,
            model: r.score?.model,
            error: r.error || r.llmError,
          });
        }
        return res.status(200).json({ ok: true, results, limited: ids.length > 8 });
      }

      if (action === 'generate-email') {
        if (!ids.length) return badRequest(res, 'Select at least one lead.');
        const { data: campaign } = body.campaignId
          ? await supabase.from('campaigns').select('*').eq('id', body.campaignId).maybeSingle()
          : { data: null };
        const results = [];
        for (const id of ids.slice(0, 4)) {
          const ctx = await loadLeadContext(id);
          if (!ctx.lead) continue;
          const r = await generateEmailsForLead({
            lead: ctx.lead,
            research: ctx.research,
            contacts: ctx.contacts,
            score: ctx.score,
            campaign,
            settings,
            engine: body.engine || 'auto',
            userId: auth.user.id,
            force: !!body.force,
          });
          if (r.ok && !r.skipped) {
            await supabase.from('leads').update({ stage: 'emails_ready' }).eq('id', id);
          }
          results.push({ id, ok: r.ok, skipped: r.skipped, reason: r.reason || r.error, engine: r.engine, llmError: r.llmError });
        }
        return res.status(200).json({ ok: true, results, limited: ids.length > 4 });
      }

      return badRequest(res, `Unknown research action "${action}".`);
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return serverError(res, err, 'research API');
  }
}
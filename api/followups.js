// Follow-ups API: sequences, scheduled steps and processing.
import supabase, { nowIso, logActivity } from '../lib/db.js';
import { cors, serverError, badRequest } from '../lib/api.js';
import { authenticate } from '../lib/auth.js';
import { ensureDefaultSequence, planFollowups, processDueFollowups, cancelFollowups } from '../lib/followups.js';
import { getSettings, followupDays } from '../lib/settings.js';

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  if (cors(req, res)) return;
  const auth = await authenticate(req, res);
  if (!auth) return;

  try {
    if (req.method === 'GET') {
      const settings = await getSettings();
      await ensureDefaultSequence();
      const [{ data: sequences }, { data: logs }, { data: campaigns }] = await Promise.all([
        supabase.from('followup_sequences').select('*').order('created_at', { ascending: true }),
        supabase.from('followup_logs').select('*').order('scheduled_at', { ascending: true }).limit(300),
        supabase.from('campaigns').select('id,name,status,followup_days'),
      ]);

      const leadIds = [...new Set((logs || []).map((l) => l.lead_id))];
      const { data: leads } = await supabase
        .from('leads')
        .select('id,company_name,email,contact_name,stage')
        .in('id', leadIds.length ? leadIds : ['00000000-0000-0000-0000-000000000000']);
      const leadMap = Object.fromEntries((leads || []).map((l) => [l.id, l]));
      const campaignMap = Object.fromEntries((campaigns || []).map((c) => [c.id, c]));

      const counts = { scheduled: 0, generated: 0, sent: 0, cancelled: 0, failed: 0 };
      for (const log of logs || []) counts[log.status] = (counts[log.status] || 0) + 1;
      const dueNow = (logs || []).filter((l) => l.status === 'scheduled' && new Date(l.scheduled_at) <= new Date()).length;

      return res.status(200).json({
        sequences: sequences || [],
        logs: (logs || []).map((l) => ({ ...l, lead: leadMap[l.lead_id] || null, campaign: campaignMap[l.campaign_id] || null })),
        counts: { ...counts, due_now: dueNow },
        settings: { followup_enabled: settings.followup_enabled, followup_days: followupDays(settings) },
        campaigns: campaigns || [],
      });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      if (body.action === 'plan') {
        const result = await planFollowups({ campaignId: body.campaignId || null, userId: auth.user.id });
        return res.status(200).json({ ok: true, ...result });
      }
      if (body.action === 'process') {
        const result = await processDueFollowups({ limit: Number(body.limit) || 5, userId: auth.user.id });
        return res.status(200).json({ ok: true, ...result });
      }
      if (body.action === 'save-sequence') {
        const steps = Array.isArray(body.steps) ? body.steps : null;
        if (!steps?.length) return badRequest(res, 'A sequence needs at least one step.');
        const payload = {
          name: String(body.name || 'Sequence').trim(),
          campaign_id: body.campaign_id || null,
          steps,
          active: body.active !== false,
        };
        if (body.id) {
          const { data, error } = await supabase.from('followup_sequences').update(payload).eq('id', body.id).select().single();
          if (error) throw new Error(error.message);
          return res.status(200).json({ sequence: data });
        }
        const { data, error } = await supabase
          .from('followup_sequences')
          .insert({ ...payload, created_at: nowIso() })
          .select()
          .single();
        if (error) throw new Error(error.message);
        await logActivity({ userId: auth.user.id, entityType: 'followup', entityId: data.id, action: 'sequence_created', detail: `Sequence "${data.name}" created` });
        return res.status(201).json({ sequence: data });
      }
      return badRequest(res, `Unknown follow-up action "${body.action}".`);
    }

    if (req.method === 'PUT') {
      const body = req.body || {};
      if (body.action === 'cancel' && body.id) {
        const { data } = await supabase.from('followup_logs').update({ status: 'cancelled', cancel_reason: 'cancelled manually' }).eq('id', body.id).select().single();
        return res.status(200).json({ ok: true, log: data });
      }
      if (body.action === 'cancel-lead' && body.leadId) {
        const result = await cancelFollowups({ leadId: body.leadId, reason: 'cancelled manually' });
        return res.status(200).json({ ok: true, ...result });
      }
      if (body.action === 'toggle') {
        const settings = await getSettings();
        const { data } = await supabase
          .from('automation_settings')
          .update({ followup_enabled: !!body.enabled, updated_at: nowIso() })
          .eq('id', settings.id)
          .select()
          .single();
        return res.status(200).json({ ok: true, settings: data });
      }
      return badRequest(res, 'Unknown follow-up update.');
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return serverError(res, err, 'followups API');
  }
}
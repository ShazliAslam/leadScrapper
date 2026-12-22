// Campaigns API: create / configure campaigns, attach leads, pause / resume / cancel.
import supabase, { nowIso, logActivity } from '../lib/db.js';
import { cors, serverError, badRequest, pick } from '../lib/api.js';
import { authenticate } from '../lib/auth.js';
import { cancelFollowups } from '../lib/followups.js';
import { getSettings } from '../lib/settings.js';
import { toArray, toNumber } from '../lib/util.js';

const EDITABLE = [
  'name', 'description', 'status', 'sender_account_id', 'service_offer', 'target_industry', 'target_country',
  'daily_limit', 'interval_seconds', 'window_start', 'window_end', 'timezone', 'followup_days',
  'approval_required', 'autonomous',
];

export default async function handler(req, res) {
  if (cors(req, res)) return;
  const auth = await authenticate(req, res);
  if (!auth) return;

  try {
    if (req.method === 'GET') {
      const { id } = req.query || {};
      const { data: campaigns } = await supabase.from('campaigns').select('*').order('created_at', { ascending: false });
      const [{ data: links }, { data: logs }, { data: replies }, { data: accounts }] = await Promise.all([
        supabase.from('campaign_leads').select('*').limit(10000),
        supabase.from('send_logs').select('campaign_id,status').limit(10000),
        supabase.from('replies').select('campaign_id,classification').limit(5000),
        supabase.from('email_accounts').select('id,name,from_email,type,active').limit(50),
      ]);

      const enriched = (campaigns || []).map((c) => {
        const cl = (links || []).filter((l) => l.campaign_id === c.id);
        const sent = (logs || []).filter((l) => l.campaign_id === c.id && l.status === 'sent').length;
        const failed = (logs || []).filter((l) => l.campaign_id === c.id && ['failed', 'bounced'].includes(l.status)).length;
        const rep = (replies || []).filter((r) => r.campaign_id === c.id);
        return {
          ...c,
          followup_days: toArray(c.followup_days).map((d) => toNumber(d, 0)),
          stats: {
            leads: cl.length,
            pending: cl.filter((l) => l.status === 'pending').length,
            sent,
            failed,
            replies: rep.filter((r) => r.classification !== 'bounce').length,
            interested: rep.filter((r) => r.classification === 'interested').length,
            bounced: cl.filter((l) => l.bounced).length,
            unsubscribed: cl.filter((l) => l.unsubscribed).length,
          },
          sender: (accounts || []).find((a) => a.id === c.sender_account_id) || null,
        };
      });

      if (id) {
        const campaign = enriched.find((c) => c.id === id);
        if (!campaign) return res.status(404).json({ error: 'Campaign not found.' });
        const { data: cl } = await supabase.from('campaign_leads').select('*').eq('campaign_id', id);
        const leadIds = (cl || []).map((l) => l.lead_id);
        const { data: leads } = await supabase
          .from('leads')
          .select('id,company_name,website,city,state,country,email,contact_name,contact_title,score,tier,status,stage')
          .in('id', leadIds.length ? leadIds : ['00000000-0000-0000-0000-000000000000']);
        const leadMap = Object.fromEntries((leads || []).map((l) => [l.id, l]));
        return res.status(200).json({
          campaign,
          leads: (cl || []).map((l) => ({ ...l, lead: leadMap[l.lead_id] || null })),
        });
      }

      return res.status(200).json({ campaigns: enriched, accounts: accounts || [] });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      if (body.action === 'add-leads') {
        const ids = Array.isArray(body.leadIds) ? body.leadIds : [];
        if (!body.campaignId || !ids.length) return badRequest(res, 'Choose a campaign and at least one lead.');
        const { data: existing } = await supabase
          .from('campaign_leads')
          .select('lead_id')
          .eq('campaign_id', body.campaignId)
          .in('lead_id', ids);
        const existingIds = new Set((existing || []).map((r) => r.lead_id));
        const rows = ids
          .filter((id) => !existingIds.has(id))
          .map((leadId) => ({ campaign_id: body.campaignId, lead_id: leadId, status: 'pending', current_step: 0, created_at: nowIso() }));
        if (rows.length) {
          const { error } = await supabase.from('campaign_leads').insert(rows);
          if (error) throw new Error(error.message);
        }
        await logActivity({ userId: auth.user.id, entityType: 'campaign', entityId: body.campaignId, action: 'leads_added', detail: `${rows.length} lead(s) added to campaign` });
        return res.status(200).json({ ok: true, added: rows.length, skipped: ids.length - rows.length });
      }

      const name = String(body.name || '').trim();
      if (!name) return badRequest(res, 'A campaign name is required.');
      const settings = await getSettings();
      const { data, error } = await supabase
        .from('campaigns')
        .insert({
          name,
          description: body.description || null,
          status: 'draft',
          sender_account_id: body.sender_account_id || null,
          service_offer: body.service_offer || null,
          target_industry: body.target_industry || null,
          target_country: body.target_country || null,
          daily_limit: Number(body.daily_limit) || settings.daily_send_limit || 25,
          interval_seconds: Number(body.interval_seconds) || settings.send_interval_seconds || 180,
          window_start: body.window_start || '09:00',
          window_end: body.window_end || '17:00',
          timezone: body.timezone || settings.timezone,
          followup_days: Array.isArray(body.followup_days) ? body.followup_days : [0, 4, 9, 15],
          approval_required: body.approval_required !== false,
          autonomous: false,
          created_at: nowIso(),
          updated_at: nowIso(),
        })
        .select()
        .single();
      if (error) throw new Error(error.message);
      await logActivity({ userId: auth.user.id, entityType: 'campaign', entityId: data.id, action: 'campaign_created', detail: `Campaign "${name}" created` });
      return res.status(201).json({ campaign: data });
    }

    if (req.method === 'PUT') {
      const body = req.body || {};
      if (!body.id) return badRequest(res, 'A campaign id is required.');

      if (body.action === 'remove-lead') {
        await supabase.from('campaign_leads').delete().eq('campaign_id', body.id).eq('lead_id', body.leadId);
        await cancelFollowups({ leadId: body.leadId, campaignId: body.id, reason: 'removed from campaign' });
        return res.status(200).json({ ok: true });
      }

      const patch = pick(body.patch || {}, EDITABLE);
      if (!Object.keys(patch).length) return badRequest(res, 'Nothing to update.');
      if (patch.autonomous === true) {
        const { data: current } = await supabase.from('campaigns').select('autonomous').eq('id', body.id).maybeSingle();
        if (!current?.autonomous) {
          patch.autonomous_activated_at = nowIso();
          await logActivity({
            userId: auth.user.id,
            entityType: 'campaign',
            entityId: body.id,
            action: 'autonomous_enabled',
            detail: 'Autonomous sending explicitly activated for this campaign',
          });
        }
      }
      if (patch.status === 'active') patch.started_at = nowIso();
      patch.updated_at = nowIso();

      const { data, error } = await supabase.from('campaigns').update(patch).eq('id', body.id).select().single();
      if (error) throw new Error(error.message);

      if (patch.status && ['cancelled', 'paused'].includes(patch.status)) {
        await cancelFollowups({ campaignId: body.id, reason: `campaign ${patch.status}` });
        if (patch.status === 'cancelled') {
          await supabase.from('send_queue').update({ status: 'cancelled', last_error: 'Campaign cancelled.' }).eq('campaign_id', body.id).in('status', ['queued', 'deferred']);
        }
      }
      await logActivity({ userId: auth.user.id, entityType: 'campaign', entityId: body.id, action: 'campaign_updated', detail: `Updated: ${Object.keys(patch).join(', ')}` });
      return res.status(200).json({ campaign: data });
    }

    if (req.method === 'DELETE') {
      const body = req.body || {};
      if (!body.id) return badRequest(res, 'A campaign id is required.');
      await cancelFollowups({ campaignId: body.id, reason: 'campaign deleted' });
      await supabase.from('campaign_leads').delete().eq('campaign_id', body.id);
      const { error } = await supabase.from('campaigns').delete().eq('id', body.id);
      if (error) throw new Error(error.message);
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return serverError(res, err, 'campaigns API');
  }
}
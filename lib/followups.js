// Follow-up sequences: configurable day offsets (default 0, 4, 9, 15), context aware,
// duplicate-safe, and cancelled automatically on reply, bounce, unsubscribe or campaign stop.
import supabase, { nowIso, logActivity } from './db.js';
import { getSettings, followupDays } from './settings.js';
import { toArray, toNumber } from './util.js';
import { pickPrimaryContact } from './leads.js';
import { generateFollowupEmail } from './emailgen.js';
import { queueEmail } from './sending.js';

export async function ensureDefaultSequence() {
  const { data } = await supabase.from('followup_sequences').select('*').limit(1);
  if (data?.length) return data[0];
  const { data: created } = await supabase
    .from('followup_sequences')
    .insert({
      name: 'Default sequence (day 0, 4, 9, 15)',
      campaign_id: null,
      steps: [
        { day: 0, kind: 'initial', note: 'Initial outreach email' },
        { day: 4, kind: 'followup', note: 'Short, polite follow-up referencing the first email' },
        { day: 9, kind: 'followup', note: 'Second follow-up with a single question' },
        { day: 15, kind: 'followup', note: 'Final follow-up and close-out' },
      ],
      active: true,
      created_at: nowIso(),
    })
    .select()
    .single();
  return created;
}

export async function getSequenceForCampaign(campaignId) {
  if (campaignId) {
    const { data } = await supabase.from('followup_sequences').select('*').eq('campaign_id', campaignId).limit(1);
    if (data?.length) return data[0];
  }
  return ensureDefaultSequence();
}

/** Create scheduled follow-up rows for campaign leads that have received the initial email. */
export async function planFollowups({ campaignId = null, userId = null } = {}) {
  const settings = await getSettings();
  const days = followupDays(settings).filter((d) => d > 0);
  if (!days.length) return { planned: 0, message: 'No follow-up days are configured.' };

  let query = supabase.from('campaign_leads').select('*, campaigns(*)').eq('status', 'sent');
  if (campaignId) query = query.eq('campaign_id', campaignId);
  const { data: campaignLeads } = await query;
  const rows = campaignLeads || [];
  let planned = 0;

  for (const cl of rows) {
    if (cl.replied || cl.bounced || cl.unsubscribed) continue;
    const campaign = cl.campaigns;
    if (!campaign || ['cancelled', 'paused'].includes(campaign.status)) continue;
    const offsets = toArray(campaign.followup_days).map((d) => toNumber(d, -1)).filter((d) => d >= 0);
    const stepDays = offsets.length ? offsets : days;
    const base = cl.last_sent_at ? new Date(cl.last_sent_at) : new Date();
    const sequence = await getSequenceForCampaign(campaign.id);

    for (let i = 0; i < stepDays.length; i += 1) {
      const day = Number(stepDays[i]);
      if (!day || day <= 0) continue;
      const stepIndex = i + 1;
      const { data: existing } = await supabase
        .from('followup_logs')
        .select('id')
        .eq('campaign_lead_id', cl.id)
        .eq('step_index', stepIndex)
        .limit(1);
      if (existing?.length) continue;
      const scheduled = new Date(base.getTime() + day * 86400000);
      await supabase.from('followup_logs').insert({
        sequence_id: sequence?.id || null,
        campaign_id: campaign.id,
        campaign_lead_id: cl.id,
        lead_id: cl.lead_id,
        step_index: stepIndex,
        day_offset: day,
        scheduled_at: scheduled.toISOString(),
        status: 'scheduled',
        created_at: nowIso(),
      });
      planned += 1;
    }
  }
  if (planned) {
    await logActivity({ userId, entityType: 'followup', action: 'followups_planned', detail: `${planned} follow-up step(s) scheduled` });
  }
  return { planned };
}

export async function cancelFollowups({ leadId = null, campaignId = null, campaignLeadId = null, reason = 'cancelled' }) {
  let query = supabase.from('followup_logs').update({ status: 'cancelled', cancel_reason: reason }).in('status', ['scheduled', 'generated']);
  if (campaignLeadId) query = query.eq('campaign_lead_id', campaignLeadId);
  else if (leadId) query = query.eq('lead_id', leadId);
  else if (campaignId) query = query.eq('campaign_id', campaignId);
  else return { cancelled: 0 };
  const { data } = await query.select('id');
  return { cancelled: (data || []).length };
}

/** Generate (and, in autonomous mode, queue) follow-ups that are due. */
export async function processDueFollowups({ limit = 5, userId = null } = {}) {
  const settings = await getSettings();
  if (!settings.followup_enabled) return { processed: 0, message: 'Follow-ups are disabled.' };
  const { data: due } = await supabase
    .from('followup_logs')
    .select('*')
    .eq('status', 'scheduled')
    .lte('scheduled_at', nowIso())
    .order('scheduled_at', { ascending: true })
    .limit(limit);

  const results = [];
  for (const log of due || []) {
    const [{ data: lead }, { data: campaign }, { data: cl }] = await Promise.all([
      supabase.from('leads').select('*').eq('id', log.lead_id).maybeSingle(),
      supabase.from('campaigns').select('*').eq('id', log.campaign_id).maybeSingle(),
      supabase.from('campaign_leads').select('*').eq('id', log.campaign_lead_id).maybeSingle(),
    ]);
    if (!lead || !campaign) {
      await supabase.from('followup_logs').update({ status: 'cancelled', cancel_reason: 'missing lead or campaign' }).eq('id', log.id);
      results.push({ id: log.id, status: 'cancelled' });
      continue;
    }
    if (campaign.status !== 'active') {
      await supabase.from('followup_logs').update({ status: 'cancelled', cancel_reason: `campaign ${campaign.status}` }).eq('id', log.id);
      results.push({ id: log.id, status: 'cancelled' });
      continue;
    }
    if (cl && (cl.replied || cl.bounced || cl.unsubscribed)) {
      await supabase.from('followup_logs').update({ status: 'cancelled', cancel_reason: 'lead replied, bounced or unsubscribed' }).eq('id', log.id);
      results.push({ id: log.id, status: 'cancelled' });
      continue;
    }

    const contact = await pickPrimaryContact(lead.id);
    if (!contact?.email) {
      await supabase.from('followup_logs').update({ status: 'cancelled', cancel_reason: 'no valid contact email' }).eq('id', log.id);
      results.push({ id: log.id, status: 'cancelled' });
      continue;
    }

    const { data: previous } = await supabase
      .from('generated_emails')
      .select('*')
      .eq('lead_id', lead.id)
      .eq('campaign_id', campaign.id)
      .order('created_at', { ascending: false })
      .limit(1);
    const { data: reply } = await supabase
      .from('replies')
      .select('*')
      .eq('lead_id', lead.id)
      .order('received_at', { ascending: false })
      .limit(1);

    const generated = await generateFollowupEmail({
      lead,
      contact,
      previousEmail: previous?.[0] || null,
      reply: reply?.[0] || null,
      stepIndex: log.step_index,
      settings,
      campaign,
      userId,
    });
    if (!generated.ok) {
      await supabase.from('followup_logs').update({ status: 'failed', cancel_reason: generated.error }).eq('id', log.id);
      results.push({ id: log.id, status: 'failed', error: generated.error });
      continue;
    }

    await supabase.from('followup_logs').update({ status: 'generated', email_id: generated.email.id }).eq('id', log.id);

    if (campaign.autonomous) {
      const queued = await queueEmail({ email: generated.email, contact, campaign });
      await supabase
        .from('followup_logs')
        .update({ status: queued.ok ? 'sent' : 'generated', sent_at: queued.ok ? nowIso() : null, cancel_reason: queued.ok ? null : queued.error })
        .eq('id', log.id);
      if (queued.ok) {
        await supabase.from('campaign_leads').update({ current_step: log.step_index, last_sent_at: nowIso() }).eq('id', cl.id);
      }
      results.push({ id: log.id, status: queued.ok ? 'queued' : 'generated', error: queued.error });
    } else {
      await supabase.from('campaign_leads').update({ next_action_at: null }).eq('id', cl.id);
      results.push({ id: log.id, status: 'awaiting_approval' });
    }
  }

  return {
    processed: results.length,
    queued: results.filter((r) => r.status === 'queued').length,
    awaiting_approval: results.filter((r) => r.status === 'awaiting_approval').length,
    cancelled: results.filter((r) => r.status === 'cancelled').length,
    results,
  };
}
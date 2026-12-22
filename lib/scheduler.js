// Persistent, database-backed automation workflow (the APScheduler-equivalent for this stack).
// Every stage writes an automation_runs row, so state survives restarts and can be inspected.
// A tick performs ONE bounded stage and reports what should run next.
import supabase, { nowIso, todayInTz, timeInTz, logActivity, startRun, finishRun } from './db.js';
import { getSettings } from './settings.js';
import { runSourceDiscovery, normalizeProfile } from './discovery.js';
import { researchLead, validateContacts } from './extraction.js';
import { qualifyLead } from './qualify.js';
import { generateEmailsForLead } from './emailgen.js';
import { processQueue } from './sending.js';
import { processDueFollowups, planFollowups } from './followups.js';
import { syncAccountReplies } from './replies.js';
import { collectData, buildDailyReport } from './analytics.js';
import { pickPrimaryContact } from './leads.js';

async function pendingCounts(settings) {
  const [newLeads, unverified, unscored, unsent, dueFollowups, queued] = await Promise.all([
    supabase.from('leads').select('id', { count: 'exact', head: true }).eq('status', 'new').not('website', 'is', null),
    supabase.from('contacts').select('id', { count: 'exact', head: true }).eq('email_status', 'unverified'),
    supabase.from('leads').select('id', { count: 'exact', head: true }).is('score', null).neq('status', 'new'),
    supabase.from('leads').select('id', { count: 'exact', head: true }).eq('status', 'qualified'),
    supabase.from('followup_logs').select('id', { count: 'exact', head: true }).eq('status', 'scheduled').lte('scheduled_at', nowIso()),
    supabase.from('send_queue').select('id', { count: 'exact', head: true }).in('status', ['queued', 'deferred']).lte('scheduled_at', nowIso()),
  ]);
  return {
    new_leads: newLeads.count || 0,
    unverified_contacts: unverified.count || 0,
    unscored_leads: unscored.count || 0,
    qualified_leads: unsent.count || 0,
    due_followups: dueFollowups.count || 0,
    queued_emails: queued.count || 0,
  };
}

async function lastRunOfType(type) {
  const { data } = await supabase
    .from('automation_runs')
    .select('*')
    .eq('run_type', type)
    .order('started_at', { ascending: false })
    .limit(1);
  return data?.[0] || null;
}

async function stageDiscovery(settings, userId) {
  const { data: profiles } = await supabase.from('discovery_profiles').select('*').eq('enabled', true).order('id');
  const due = (profiles || []).map(normalizeProfile).find((p) => !p.last_run_at || new Date(p.last_run_at).toISOString().slice(0, 10) !== todayInTz(settings.timezone)) || null;
  const profile = due;
  if (!profile) return { done: true, summary: 'No discovery profile is due today.' };

  const { data: sources } = await supabase.from('sources').select('*');
  const wanted = profile.sources.length ? sources.filter((s) => profile.sources.includes(s.slug)) : sources.filter((s) => s.enabled);
  const enabled = wanted.filter((s) => s.enabled);
  if (!enabled.length) return { done: true, summary: `Profile "${profile.name}" has no enabled sources.` };

  const source = enabled.find((s) => !s.last_run_at || new Date(s.last_run_at).toISOString().slice(0, 10) !== todayInTz(settings.timezone)) || enabled[0];
  const result = await runSourceDiscovery({
    sourceSlug: source.slug,
    profile,
    limit: Math.min(profile.daily_limit || 20, settings.max_leads_per_day || 20),
    userId,
  });
  const moreSources = enabled.filter((s) => s.slug !== source.slug).some(
    (s) => !s.last_run_at || new Date(s.last_run_at).toISOString().slice(0, 10) !== todayInTz(settings.timezone)
  );
  return {
    done: !moreSources,
    summary: `${profile.name} → ${source.name}: ${result.statusLabel || result.status} (${result.inserted} new, ${result.duplicates} duplicates)`,
    leads_found: result.inserted,
    leads_deduped: result.duplicates,
    detail: result,
  };
}

async function stageExtraction(settings, userId) {
  const { data: leads } = await supabase
    .from('leads')
    .select('*')
    .eq('status', 'new')
    .not('website', 'is', null)
    .order('created_at', { ascending: true })
    .limit(2);
  if (!leads?.length) return { done: true, summary: 'No new leads with a website to research.' };
  const results = [];
  for (const lead of leads) {
    const r = await researchLead(lead, { userId });
    results.push({ lead: lead.company_name, status: r.status });
  }
  return {
    done: false,
    summary: `Researched ${results.length} website(s): ${results.map((r) => `${r.lead} → ${r.status}`).join(', ')}`,
    leads_processed: results.length,
    detail: results,
  };
}

async function stageValidation() {
  const result = await validateContacts({ limit: 12 });
  return {
    done: result.checked === 0,
    summary: result.checked ? `Validated ${result.checked} contact address(es) (syntax + MX).` : 'No unverified contacts.',
    leads_processed: result.checked,
    detail: result.results.slice(0, 8),
  };
}

async function stageQualification(settings, userId) {
  const { data: leads } = await supabase
    .from('leads')
    .select('*')
    .is('score', null)
    .neq('status', 'new')
    .order('updated_at', { ascending: true })
    .limit(3);
  if (!leads?.length) return { done: true, summary: 'No researched leads are waiting for a score.' };
  const results = [];
  for (const lead of leads) {
    const [{ data: research }, { data: contacts }] = await Promise.all([
      supabase.from('research').select('*').eq('lead_id', lead.id).order('created_at', { ascending: false }).limit(1),
      supabase.from('contacts').select('*').eq('lead_id', lead.id),
    ]);
    const r = await qualifyLead({
      lead,
      research: research?.[0] || null,
      contacts: contacts || [],
      settings,
      engine: 'auto',
      userId,
    });
    results.push({ lead: lead.company_name, ok: r.ok, score: r.score?.score, tier: r.score?.tier, engine: r.score?.engine, error: r.error });
  }
  return {
    done: false,
    summary: `Scored ${results.filter((r) => r.ok).length} lead(s): ${results.map((r) => `${r.lead} ${r.score ?? '—'}`).join(', ')}`,
    leads_processed: results.length,
    detail: results,
  };
}

async function stageEmailGeneration(settings, userId) {
  if (!settings.generate_emails) return { done: true, summary: 'Email generation is disabled.' };
  const { data: leads } = await supabase
    .from('leads')
    .select('*')
    .eq('status', 'qualified')
    .not('score', 'is', null)
    .gte('score', settings.qualification_threshold || 60)
    .order('score', { ascending: false })
    .limit(2);
  if (!leads?.length) return { done: true, summary: 'No qualified leads are waiting for emails.' };

  const results = [];
  for (const lead of leads) {
    const [{ data: research }, { data: contacts }, { data: scores }, { data: links }] = await Promise.all([
      supabase.from('research').select('*').eq('lead_id', lead.id).order('created_at', { ascending: false }).limit(1),
      supabase.from('contacts').select('*').eq('lead_id', lead.id),
      supabase.from('scores').select('*').eq('lead_id', lead.id).order('created_at', { ascending: false }).limit(1),
      supabase.from('campaign_leads').select('*, campaigns(*)').eq('lead_id', lead.id),
    ]);
    const campaign = (links || []).map((l) => l.campaigns).find((c) => c && c.status === 'active') || null;
    const r = await generateEmailsForLead({
      lead,
      research: research?.[0] || null,
      contacts: contacts || [],
      score: scores?.[0] || null,
      campaign,
      settings,
      engine: 'auto',
      userId,
    });
    if (r.ok && !r.skipped) {
      await supabase.from('leads').update({ stage: 'emails_ready', updated_at: nowIso() }).eq('id', lead.id);
    }
    results.push({ lead: lead.company_name, ok: r.ok, skipped: r.skipped, reason: r.reason || r.error, engine: r.engine });
  }
  const generated = results.filter((r) => r.ok && !r.skipped).length;
  return {
    done: false,
    summary: `Generated emails for ${generated} lead(s). ${results.filter((r) => r.skipped).map((r) => `${r.lead}: ${r.reason}`).join(' ')}`.trim(),
    emails_generated: generated,
    leads_processed: results.length,
    detail: results,
  };
}

async function stageSending(settings, userId) {
  const result = await processQueue({ limit: 3, userId, settings });
  return {
    done: result.processed === 0,
    summary: result.processed
      ? `Processed ${result.processed} queued email(s): ${result.sent} sent, ${result.failed} failed, ${result.deferred} deferred, ${result.blocked} blocked.`
      : 'Nothing is queued for sending.',
    emails_sent: result.sent,
    detail: result.results,
  };
}

async function stageFollowups(settings, userId) {
  if (!settings.followup_enabled) return { done: true, summary: 'Follow-ups are disabled.' };
  const planned = await planFollowups({ userId });
  const processed = await processDueFollowups({ limit: 3, userId });
  return {
    done: processed.processed === 0,
    summary: `Planned ${planned.planned} follow-up step(s); processed ${processed.processed} due (${processed.queued} queued, ${processed.awaiting_approval} awaiting approval).`,
    emails_generated: processed.awaiting_approval || 0,
    detail: processed.results,
  };
}

async function stageReplySync() {
  const { data: accounts } = await supabase.from('email_accounts').select('*').eq('active', true);
  if (!accounts?.length) return { done: true, summary: 'No active sender account to sync replies from.' };
  const results = [];
  for (const account of accounts) {
    const r = await syncAccountReplies(account.id, { days: 7 });
    results.push({ account: account.from_email, ok: r.ok, scanned: r.scanned, newReplies: r.newReplies?.length || 0, error: r.error });
  }
  return {
    done: true,
    summary: results.map((r) => `${r.account}: ${r.ok ? `${r.newReplies} new of ${r.scanned} scanned` : r.error}`).join('; '),
    detail: results,
  };
}

async function stageDailyReport(settings) {
  const day = todayInTz(settings.timezone);
  const data = await collectData();
  const report = buildDailyReport(data, day);
  await supabase.from('automation_settings').update({ last_daily_run_date: day, updated_at: nowIso() }).not('id', 'is', null);
  return { done: true, summary: `Daily report for ${day}: ${report.leads_discovered} leads, ${report.emails_sent} sent, ${report.replies} replies.`, detail: report };
}

const STAGES = [
  { name: 'reply_sync', label: 'Reply tracking', run: stageReplySync, minIntervalMinutes: 15 },
  { name: 'followups', label: 'Follow-ups', run: stageFollowups, minIntervalMinutes: 5 },
  { name: 'discovery', label: 'Discovery', run: stageDiscovery, minIntervalMinutes: 1 },
  { name: 'extraction', label: 'Website research', run: stageExtraction, minIntervalMinutes: 0 },
  { name: 'validation', label: 'Email validation', run: stageValidation, minIntervalMinutes: 0 },
  { name: 'qualification', label: 'AI qualification', run: stageQualification, minIntervalMinutes: 0 },
  { name: 'email_generation', label: 'Email generation', run: stageEmailGeneration, minIntervalMinutes: 0 },
  { name: 'sending', label: 'Approval / send queue', run: stageSending, minIntervalMinutes: 0 },
  { name: 'daily_report', label: 'Daily report', run: stageDailyReport, minIntervalMinutes: 60 },
];

/**
 * Execute one automation tick.
 * @param {{trigger?:string, userId?:string, force?:boolean, stage?:string}} opts
 */
export async function runTick({ trigger = 'heartbeat', userId = null, force = false, stage = null } = {}) {
  const settings = await getSettings();
  if (!settings.enabled && !force) {
    return { status: 'disabled', message: 'Automation is switched off. Enable it in Automation.', pending: await pendingCounts(settings) };
  }
  if (settings.paused && !force) {
    return { status: 'paused', message: 'Automation is paused.', pending: await pendingCounts(settings) };
  }

  const today = todayInTz(settings.timezone);
  const now = timeInTz(settings.timezone);
  const dailyDue = force || (now >= settings.daily_time && settings.last_daily_run_date !== today);

  const order = stage ? STAGES.filter((s) => s.name === stage) : STAGES;
  for (const s of order) {
    if (s.name === 'discovery' && !dailyDue) continue;
    if (s.name === 'daily_report' && !dailyDue) continue;

    const last = await lastRunOfType(s.name);
    if (!force && last?.started_at && s.minIntervalMinutes > 0) {
      const ageMin = (Date.now() - new Date(last.started_at).getTime()) / 60000;
      if (ageMin < s.minIntervalMinutes) continue;
    }
    if (!force && s.name === 'daily_report' && settings.last_daily_run_date === today) continue;

    const run = await startRun(s.name, trigger, userId);
    const started = Date.now();
    try {
      const result = await s.run(settings, userId);
      await finishRun(run, {
        status: 'success',
        summary: result.summary,
        steps: [{ stage: s.name, label: s.label, ...result, duration_ms: Date.now() - started }],
        leads_found: result.leads_found || 0,
        leads_deduped: result.leads_deduped || 0,
        leads_processed: result.leads_processed || 0,
        emails_generated: result.emails_generated || 0,
        emails_sent: result.emails_sent || 0,
      });
      await logActivity({
        userId,
        entityType: 'automation',
        entityId: run?.id,
        action: `stage_${s.name}`,
        detail: `${s.label}: ${result.summary}`,
        meta: { trigger, duration_ms: Date.now() - started },
      });
      return {
        status: 'ok',
        stage: s.name,
        label: s.label,
        summary: result.summary,
        done: !!result.done,
        pending: await pendingCounts(settings),
        daily_due: dailyDue,
      };
    } catch (err) {
      const message = String(err.message || err);
      await finishRun(run, { status: 'failed', summary: `${s.label} failed: ${message}`, errors: [message] });
      await logActivity({ userId, entityType: 'automation', entityId: run?.id, action: `stage_${s.name}_failed`, detail: message });
      return { status: 'error', stage: s.name, label: s.label, summary: message, done: false, pending: await pendingCounts(settings) };
    }
  }

  return { status: 'idle', message: 'No stage is due right now.', pending: await pendingCounts(settings), daily_due: dailyDue };
}

export { STAGES, pendingCounts };
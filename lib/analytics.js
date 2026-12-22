// Analytics: every number is computed from the database. No placeholder metrics.
import supabase from './db.js';

function isoDay(value) {
  return value ? new Date(value).toISOString().slice(0, 10) : null;
}

function lastNDays(n) {
  const days = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - i);
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

function countBy(rows, keyFn) {
  const map = {};
  for (const row of rows) {
    const key = keyFn(row);
    if (key === null || key === undefined || key === '') continue;
    map[key] = (map[key] || 0) + 1;
  }
  return Object.entries(map)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
}

export async function collectData() {
  const [leads, contacts, emails, queue, logs, replies, followups, campaignLeads, campaigns, scores, sources, runs] = await Promise.all([
    supabase.from('leads').select('id,company_name,status,stage,score,tier,source_slug,source_name,industry,category,country,state,city,discovered_at,created_at,email,profile_id,converted_at').limit(10000),
    supabase.from('contacts').select('id,lead_id,email,email_status,is_decision_maker,name').limit(10000),
    supabase.from('generated_emails').select('id,lead_id,campaign_id,status,kind,engine,created_at').limit(10000),
    supabase.from('send_queue').select('id,status,created_at,sent_at').limit(10000),
    supabase.from('send_logs').select('id,status,to_email,campaign_id,lead_id,created_at,provider').limit(10000),
    supabase.from('replies').select('id,lead_id,classification,received_at,handled').limit(5000),
    supabase.from('followup_logs').select('id,status,step_index,scheduled_at,sent_at,cancel_reason').limit(5000),
    supabase.from('campaign_leads').select('id,campaign_id,lead_id,status,replied,bounced,unsubscribed').limit(10000),
    supabase.from('campaigns').select('id,name,status,created_at').limit(500),
    supabase.from('scores').select('id,lead_id,score,tier,engine,created_at').limit(10000),
    supabase.from('sources').select('slug,name,total_leads,last_status,last_run_at,enabled'),
    supabase.from('automation_runs').select('id,run_type,status,started_at,finished_at,summary,leads_found,emails_sent,emails_generated,errors').order('started_at', { ascending: false }).limit(40),
  ]);
  return {
    leads: leads.data || [],
    contacts: contacts.data || [],
    emails: emails.data || [],
    queue: queue.data || [],
    logs: logs.data || [],
    replies: replies.data || [],
    followups: followups.data || [],
    campaignLeads: campaignLeads.data || [],
    campaigns: campaigns.data || [],
    scores: scores.data || [],
    sources: sources.data || [],
    runs: runs.data || [],
  };
}

export function buildOverview(d) {
  const now = Date.now();
  const sevenDays = now - 7 * 86400000;
  const sentLogs = d.logs.filter((l) => l.status === 'sent');
  const failedLogs = d.logs.filter((l) => l.status === 'failed');
  const bouncedLogs = d.logs.filter((l) => l.status === 'bounced');
  const interested = d.replies.filter((r) => r.classification === 'interested');
  const converted = d.leads.filter((l) => l.stage === 'converted' || l.status === 'converted');

  return {
    total_leads: d.leads.length,
    new_leads: d.leads.filter((l) => new Date(l.discovered_at || l.created_at).getTime() >= sevenDays).length,
    qualified_leads: d.leads.filter((l) => l.status === 'qualified' || l.stage === 'qualified').length,
    hot_prospects: d.leads.filter((l) => l.tier === 'Hot').length,
    generated_emails: d.emails.length,
    pending_approvals: d.emails.filter((e) => e.status === 'pending_approval').length,
    sent_emails: sentLogs.length,
    failed_emails: failedLogs.length + bouncedLogs.length,
    bounced_emails: bouncedLogs.length,
    replies: d.replies.filter((r) => r.classification !== 'bounce').length,
    interested_prospects: interested.length,
    conversions: converted.length,
    contacts_with_email: d.contacts.filter((c) => c.email && c.email_status !== 'invalid').length,
    reply_rate: sentLogs.length ? Number(((d.replies.filter((r) => r.classification !== 'bounce').length / sentLogs.length) * 100).toFixed(1)) : 0,
    positive_rate: d.replies.length ? Number(((interested.length / d.replies.length) * 100).toFixed(1)) : 0,
  };
}

export function buildAnalytics(d) {
  const days = lastNDays(30);
  const discoverySeries = days.map((day) => ({
    date: day,
    leads: d.leads.filter((l) => isoDay(l.discovered_at || l.created_at) === day).length,
  }));
  const sentSeries = days.map((day) => ({
    date: day,
    sent: d.logs.filter((l) => l.status === 'sent' && isoDay(l.created_at) === day).length,
    failed: d.logs.filter((l) => ['failed', 'bounced'].includes(l.status) && isoDay(l.created_at) === day).length,
  }));
  const replySeries = days.map((day) => ({
    date: day,
    replies: d.replies.filter((r) => isoDay(r.received_at) === day && r.classification !== 'bounce').length,
    interested: d.replies.filter((r) => isoDay(r.received_at) === day && r.classification === 'interested').length,
  }));

  const sentCount = d.logs.filter((l) => l.status === 'sent').length;
  const realReplies = d.replies.filter((r) => r.classification !== 'bounce');

  return {
    discovery_over_time: discoverySeries,
    sends_over_time: sentSeries,
    replies_over_time: replySeries,
    by_industry: countBy(d.leads, (l) => l.industry).slice(0, 10),
    by_country: countBy(d.leads, (l) => l.country).slice(0, 10),
    by_source: countBy(d.leads, (l) => l.source_name || l.source_slug).slice(0, 12),
    by_stage: countBy(d.leads, (l) => l.stage || l.status),
    qualification: {
      tiers: ['Hot', 'Warm', 'Cold', 'Unqualified'].map((tier) => ({
        tier,
        count: d.leads.filter((l) => l.tier === tier).length,
      })),
      scored: d.leads.filter((l) => typeof l.score === 'number').length,
      unscored: d.leads.filter((l) => typeof l.score !== 'number').length,
      average_score: d.scores.length
        ? Math.round(d.scores.reduce((acc, s) => acc + (s.score || 0), 0) / d.scores.length)
        : 0,
      by_engine: countBy(d.scores, (s) => s.engine),
    },
    email_delivery: {
      sent: sentCount,
      failed: d.logs.filter((l) => l.status === 'failed').length,
      bounced: d.logs.filter((l) => l.status === 'bounced').length,
      blocked: d.logs.filter((l) => l.status === 'blocked').length,
      queued: d.queue.filter((q) => ['queued', 'deferred'].includes(q.status)).length,
      pending_approval: d.emails.filter((e) => e.status === 'pending_approval').length,
      by_provider: countBy(d.logs.filter((l) => l.status === 'sent'), (l) => l.provider),
    },
    replies: {
      total: realReplies.length,
      by_classification: countBy(d.replies, (r) => r.classification),
      reply_rate: sentCount ? Number(((realReplies.length / sentCount) * 100).toFixed(1)) : 0,
      positive_rate: d.replies.length
        ? Number(((d.replies.filter((r) => r.classification === 'interested').length / d.replies.length) * 100).toFixed(1))
        : 0,
      unhandled: d.replies.filter((r) => !r.handled).length,
    },
    followups: {
      by_status: countBy(d.followups, (f) => f.status),
      by_step: countBy(d.followups, (f) => `Step ${f.step_index}`),
      sent: d.followups.filter((f) => f.status === 'sent').length,
      cancelled: d.followups.filter((f) => f.status === 'cancelled').length,
      cancel_reasons: countBy(d.followups.filter((f) => f.cancel_reason), (f) => f.cancel_reason).slice(0, 6),
    },
    campaigns: d.campaigns.map((c) => {
      const cls = d.campaignLeads.filter((cl) => cl.campaign_id === c.id);
      const sent = d.logs.filter((l) => l.campaign_id === c.id && l.status === 'sent').length;
      const replies = d.replies.filter((r) => r.campaign_id === c.id && r.classification !== 'bounce').length;
      const interested = d.replies.filter((r) => r.campaign_id === c.id && r.classification === 'interested').length;
      return {
        id: c.id,
        name: c.name,
        status: c.status,
        leads: cls.length,
        sent,
        replies,
        interested,
        reply_rate: sent ? Number(((replies / sent) * 100).toFixed(1)) : 0,
        conversions: cls.filter((cl) => cl.status === 'converted').length,
      };
    }),
    conversions: d.leads.filter((l) => l.stage === 'converted' || l.status === 'converted').length,
    sources: d.sources,
  };
}

export function buildDailyReport(d, day) {
  const leadsToday = d.leads.filter((l) => isoDay(l.discovered_at || l.created_at) === day);
  const sentToday = d.logs.filter((l) => l.status === 'sent' && isoDay(l.created_at) === day);
  const repliesToday = d.replies.filter((r) => isoDay(r.received_at) === day);
  return {
    date: day,
    leads_discovered: leadsToday.length,
    by_source: countBy(leadsToday, (l) => l.source_name || l.source_slug),
    emails_generated: d.emails.filter((e) => isoDay(e.created_at) === day).length,
    emails_sent: sentToday.length,
    emails_failed: d.logs.filter((l) => ['failed', 'bounced'].includes(l.status) && isoDay(l.created_at) === day).length,
    replies: repliesToday.filter((r) => r.classification !== 'bounce').length,
    interested: repliesToday.filter((r) => r.classification === 'interested').length,
    unsubscribes: repliesToday.filter((r) => r.classification === 'unsubscribe').length,
    bounces: repliesToday.filter((r) => r.classification === 'bounce').length,
    followups_sent: d.followups.filter((f) => f.status === 'sent' && isoDay(f.sent_at) === day).length,
  };
}
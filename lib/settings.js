// Workspace settings (sender identity, services, automation + qualification configuration).
import supabase, { nowIso } from './db.js';
import { toArray, toNumber, toBool } from './util.js';

export const DEFAULT_SETTINGS = {
  enabled: false,
  paused: false,
  daily_time: '09:00',
  timezone: 'America/New_York',
  max_leads_per_day: 50,
  qualification_threshold: 60,
  hot_threshold: 80,
  cold_threshold: 35,
  generate_emails: true,
  approval_mode: 'approval',
  autonomous_activated_at: null,
  send_interval_seconds: 180,
  daily_send_limit: 25,
  followup_enabled: true,
  followup_days: [0, 4, 9, 15],
  reply_sync_enabled: true,
  sender_name: 'Shazli Aslam',
  sender_title: 'Founder',
  sender_company: 'Shazli Aslam',
  sender_email: null,
  services: 'Lead research and outbound systems\nAI-assisted qualification and outreach workflows\nCold email infrastructure and deliverability',
  value_proposition:
    'I help service businesses build a predictable pipeline by researching their market and running careful, personalised outreach.',
  signature: 'Best regards,\nShazli Aslam',
  physical_address: null,
  qualification_criteria: {
    weights: {
      contactability: 30,
      digital_presence: 15,
      industry_fit: 20,
      location_fit: 10,
      decision_maker: 15,
      service_fit: 10,
    },
    icp_industries: [],
    icp_locations: [],
    must_have_website: true,
    notes: 'Weights are used by the rule-based scorer and as guidance for the LLM scorer.',
  },
};

export function followupDays(settings) {
  const days = toArray(settings.followup_days)
    .map((d) => toNumber(d, -1))
    .filter((d) => d >= 0);
  return days.length ? [...new Set(days)].sort((a, b) => a - b) : [0, 4, 9, 15];
}

export function normalizeSettings(row) {
  const merged = { ...DEFAULT_SETTINGS, ...(row || {}) };
  const criteria = merged.qualification_criteria || {};
  const defaultWeights = DEFAULT_SETTINGS.qualification_criteria.weights;
  const weights = {};
  for (const [key, value] of Object.entries(criteria.weights || {})) {
    weights[key] = toNumber(value, defaultWeights[key] ?? 0);
  }
  merged.qualification_criteria = {
    ...DEFAULT_SETTINGS.qualification_criteria,
    ...criteria,
    weights: { ...defaultWeights, ...weights },
    icp_industries: toArray(criteria.icp_industries).map(String),
    icp_locations: toArray(criteria.icp_locations).map(String),
    must_have_website: toBool(criteria.must_have_website, true),
  };
  merged.followup_days = followupDays(merged);
  merged.max_leads_per_day = toNumber(merged.max_leads_per_day, 50);
  merged.qualification_threshold = toNumber(merged.qualification_threshold, 60);
  merged.hot_threshold = toNumber(merged.hot_threshold, 80);
  merged.cold_threshold = toNumber(merged.cold_threshold, 35);
  merged.send_interval_seconds = toNumber(merged.send_interval_seconds, 180);
  merged.daily_send_limit = toNumber(merged.daily_send_limit, 25);
  merged.enabled = toBool(merged.enabled, false);
  merged.paused = toBool(merged.paused, false);
  merged.generate_emails = toBool(merged.generate_emails, true);
  merged.followup_enabled = toBool(merged.followup_enabled, true);
  merged.reply_sync_enabled = toBool(merged.reply_sync_enabled, true);
  return merged;
}

export async function getSettings() {
  const { data, error } = await supabase.from('automation_settings').select('*').limit(1);
  if (error) throw new Error(error.message);
  if (data && data.length) return normalizeSettings(data[0]);
  return normalizeSettings({});
}

export async function ensureSettings(userId) {
  const { data } = await supabase.from('automation_settings').select('*').limit(1);
  if (data && data.length) return normalizeSettings(data[0]);
  const { data: created, error } = await supabase
    .from('automation_settings')
    .insert({ ...DEFAULT_SETTINGS, user_id: userId || null, created_at: nowIso(), updated_at: nowIso() })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return normalizeSettings(created);
}

export async function updateSettings(patch) {
  const current = await ensureSettings();
  const { data, error } = await supabase
    .from('automation_settings')
    .update({ ...patch, updated_at: nowIso() })
    .eq('id', current.id)
    .select()
    .single();
  if (error) throw new Error(error.message);
  return normalizeSettings(data);
}

export function servicesList(settings) {
  return String(settings.services || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}
// Shared database access + small helpers used by every backend module.
// The Supabase client itself lives in api/db-client.js (platform managed).
import { createClient } from '@supabase/supabase-js';
import baseSupabase from './db-client.js';

function createSafeSupabaseClient() {
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    '';
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    '';

  if (!url || !key) return baseSupabase;

  try {
    return createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
      realtime: {
        params: { eventsPerSecond: 0 },
      },
      global: {
        fetch: async (reqUrl, options) => {
          const res = await fetch(reqUrl, options);
          if (!res.ok && res.status >= 500) {
            // Keep server/CLI runs non-blocking on transient 5xx responses
          }
          return res;
        },
      },
    });
  } catch {
    return baseSupabase;
  }
}

const supabase =
  typeof window === 'undefined' && process.env.GITHUB_ACTIONS
    ? createSafeSupabaseClient()
    : baseSupabase;

export default supabase;

export const nowIso = () => new Date().toISOString();

export function todayInTz(timezone = 'UTC') {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function timeInTz(timezone = 'UTC') {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date()); // HH:mm
  } catch {
    return new Date().toISOString().slice(11, 16);
  }
}

export async function logActivity(entry) {
  try {
    await supabase.from('activity_logs').insert({
      user_id: entry.userId || null,
      lead_id: entry.leadId || null,
      entity_type: entry.entityType || null,
      entity_id: entry.entityId ? String(entry.entityId) : null,
      action: entry.action,
      detail: entry.detail || null,
      meta: entry.meta || {},
      created_at: nowIso(),
    });
  } catch (err) {
    console.error('logActivity failed:', err.message);
  }
}

export async function startRun(runType, trigger = 'manual', userId = null) {
  const { data, error } = await supabase
    .from('automation_runs')
    .insert({
      run_type: runType,
      trigger,
      status: 'running',
      started_at: nowIso(),
      steps: [],
      leads_found: 0,
      leads_deduped: 0,
      leads_processed: 0,
      emails_generated: 0,
      emails_sent: 0,
      errors: [],
      created_at: nowIso(),
    })
    .select()
    .single();
  if (error) {
    console.error('startRun failed:', error.message);
    return null;
  }
  return data;
}

export async function finishRun(run, patch = {}) {
  if (!run) return null;
  const errors = patch.errors || run.errors || [];
  const status =
    patch.status ||
    (errors.length ? (patch.partial ? 'partial' : 'failed') : 'success');
  const { data } = await supabase
    .from('automation_runs')
    .update({
      status,
      finished_at: nowIso(),
      summary: patch.summary || run.summary || null,
      steps: patch.steps || run.steps || [],
      leads_found: patch.leads_found ?? run.leads_found ?? 0,
      leads_deduped: patch.leads_deduped ?? run.leads_deduped ?? 0,
      leads_processed: patch.leads_processed ?? run.leads_processed ?? 0,
      emails_generated: patch.emails_generated ?? run.emails_generated ?? 0,
      emails_sent: patch.emails_sent ?? run.emails_sent ?? 0,
      errors,
    })
    .eq('id', run.id)
    .select()
    .single();
  return data || null;
}

export function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < (arr || []).length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

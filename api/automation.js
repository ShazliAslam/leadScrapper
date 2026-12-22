// Automation API: persistent scheduler settings, runs, pause/resume and the tick endpoint.
// Call POST {action:'tick'} from any cron service (or the in-app heartbeat) to advance the workflow.
import supabase, { nowIso, logActivity } from '../lib/db.js';
import { cors, serverError, badRequest, pick } from '../lib/api.js';
import { authenticate, requireAdmin } from '../lib/auth.js';
import { getSettings, ensureSettings, updateSettings, DEFAULT_SETTINGS } from '../lib/settings.js';
import { runTick, STAGES, pendingCounts } from '../lib/scheduler.js';

export const config = { maxDuration: 60 };

const EDITABLE = [
  'enabled', 'paused', 'daily_time', 'timezone', 'max_leads_per_day', 'qualification_threshold', 'hot_threshold',
  'cold_threshold', 'generate_emails', 'approval_mode', 'send_interval_seconds', 'daily_send_limit',
  'followup_enabled', 'followup_days', 'reply_sync_enabled', 'sender_name', 'sender_title', 'sender_company',
  'sender_email', 'services', 'value_proposition', 'signature', 'physical_address', 'qualification_criteria',
];

export default async function handler(req, res) {
  if (cors(req, res)) return;
  const auth = await authenticate(req, res);
  if (!auth) return;

  try {
    if (req.method === 'GET') {
      const settings = await ensureSettings(auth.user.id);
      const [{ data: runs }, { data: profiles }, { data: sources }] = await Promise.all([
        supabase.from('automation_runs').select('*').order('started_at', { ascending: false }).limit(40),
        supabase.from('discovery_profiles').select('*').order('id'),
        supabase.from('sources').select('slug,name,enabled,last_status,last_run_at,requires_key'),
      ]);
      const pending = await pendingCounts(settings);
      return res.status(200).json({
        settings,
        defaults: DEFAULT_SETTINGS,
        runs: runs || [],
        stages: STAGES.map((s) => ({ name: s.name, label: s.label })),
        pending,
        profiles: profiles || [],
        sources: sources || [],
      });
    }

    if (req.method === 'PUT') {
      if (!requireAdmin(auth, res)) return;
      const body = req.body || {};
      const patch = pick(body.patch || body, EDITABLE);
      if (!Object.keys(patch).length) return badRequest(res, 'Nothing to update.');

      if (patch.approval_mode === 'autonomous') {
        const current = await getSettings();
        if (current.approval_mode !== 'autonomous') {
          patch.autonomous_activated_at = nowIso();
          await logActivity({
            userId: auth.user.id,
            entityType: 'automation',
            action: 'autonomous_activated',
            detail: 'Autonomous sending explicitly activated - approved emails will be sent without per-email approval',
          });
        }
      }
      if (patch.enabled !== undefined) patch.paused = false;
      const settings = await updateSettings(patch);
      await logActivity({
        userId: auth.user.id,
        entityType: 'automation',
        action: 'settings_updated',
        detail: `Updated: ${Object.keys(patch).join(', ')}`,
      });
      return res.status(200).json({ settings });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const action = body.action;

      if (action === 'tick') {
        const result = await runTick({ trigger: body.trigger || 'heartbeat', userId: auth.user.id, force: !!body.force, stage: body.stage || null });
        await supabase.from('automation_settings').update({ last_tick_at: nowIso() }).not('id', 'is', null);
        return res.status(200).json(result);
      }

      if (action === 'pause' || action === 'resume') {
        if (!requireAdmin(auth, res)) return;
        const settings = await updateSettings({ paused: action === 'pause' });
        await logActivity({ userId: auth.user.id, entityType: 'automation', action: `automation_${action}d`, detail: `Automation ${action}d` });
        return res.status(200).json({ settings });
      }

      if (action === 'enable' || action === 'disable') {
        if (!requireAdmin(auth, res)) return;
        const settings = await updateSettings({ enabled: action === 'enable', paused: false });
        await logActivity({ userId: auth.user.id, entityType: 'automation', action: `automation_${action}d`, detail: `Automation ${action}d` });
        return res.status(200).json({ settings });
      }

      return badRequest(res, `Unknown automation action "${action}".`);
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return serverError(res, err, 'automation API');
  }
}
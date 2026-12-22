// Analytics API: overview metrics, charts, activity log and daily report - all from the database.
import supabase from '../lib/db.js';
import { cors, serverError } from '../lib/api.js';
import { authenticate } from '../lib/auth.js';
import { collectData, buildOverview, buildAnalytics, buildDailyReport } from '../lib/analytics.js';
import { getSettings } from '../lib/settings.js';
import { todayInTz } from '../lib/db.js';

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  if (cors(req, res)) return;
  const auth = await authenticate(req, res);
  if (!auth) return;

  try {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

    const data = await collectData();
    const settings = await getSettings();
    const overview = buildOverview(data);
    const analytics = buildAnalytics(data);
    const report = buildDailyReport(data, todayInTz(settings.timezone));

    const { data: activity } = await supabase
      .from('activity_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(80);

    return res.status(200).json({
      overview,
      analytics,
      daily_report: report,
      activity: activity || [],
      generated_at: new Date().toISOString(),
    });
  } catch (err) {
    return serverError(res, err, 'analytics API');
  }
}
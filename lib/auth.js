// Request authentication + workspace user record.
import supabase, { nowIso } from './db.js';

export async function authenticate(req, res) {
  const header = req.headers.authorization || req.headers.Authorization || '';
  const token = String(header).startsWith('Bearer ') ? String(header).slice(7).trim() : null;
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return null;
  }
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) {
    res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
    return null;
  }
  const u = data.user;
  const { data: rows } = await supabase.from('users').select('*').eq('id', u.id).limit(1);
  let profile = rows?.[0];
  if (!profile) {
    const { count } = await supabase.from('users').select('id', { count: 'exact', head: true });
    const { data: created } = await supabase
      .from('users')
      .insert({
        id: u.id,
        email: u.email,
        name: u.user_metadata?.full_name || u.user_metadata?.name || (u.email || '').split('@')[0],
        role: (count || 0) === 0 ? 'admin' : 'member',
        created_at: nowIso(),
        last_login_at: nowIso(),
      })
      .select()
      .single();
    profile = created || { id: u.id, email: u.email, name: u.email, role: 'member' };
  } else {
    await supabase.from('users').update({ last_login_at: nowIso() }).eq('id', u.id);
  }
  return { user: u, profile };
}

export function requireAdmin(auth, res) {
  if (auth.profile?.role !== 'admin') {
    res.status(403).json({ error: 'Administrator access is required for this action.' });
    return false;
  }
  return true;
}
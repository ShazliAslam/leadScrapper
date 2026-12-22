// Client-side session store. The Supabase publishable key is never shipped to the browser:
// all authentication goes through /api/auth, which uses the server-only service role key.
export interface AuthUser {
  id: string;
  email: string;
  user_metadata?: Record<string, unknown>;
}

export interface AuthSession {
  access_token: string;
  refresh_token: string | null;
  expires_at: number;
  user: AuthUser | null;
}

const STORAGE_KEY = 'leadpilot.session.v1';
const listeners = new Set<(session: AuthSession | null) => void>();

export function loadSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as AuthSession;
    return session?.access_token ? session : null;
  } catch {
    return null;
  }
}

function persist(session: AuthSession | null) {
  try {
    if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
  listeners.forEach((cb) => cb(session));
}

export function subscribe(cb: (session: AuthSession | null) => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) listeners.forEach((cb) => cb(loadSession()));
  });
}

async function post(action: string, body: Record<string, unknown> = {}) {
  const res = await fetch('/api/auth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...body }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Authentication failed.');
  return json;
}

export async function signIn(email: string, password: string) {
  const { session } = await post('signin', { email, password });
  persist(session);
  return session as AuthSession;
}

export async function signUp(email: string, password: string) {
  const result = await post('signup', { email, password });
  if (result.session) persist(result.session);
  return result as { session: AuthSession | null; confirmation_required: boolean };
}

export async function signOut() {
  const session = loadSession();
  try {
    if (session) await post('signout', { access_token: session.access_token });
  } catch {
    /* revoke server-side session best effort */
  }
  persist(null);
}

export async function setSessionFromTokens(accessToken: string, refreshToken: string | null) {
  const { user } = await post('me', { access_token: accessToken });
  const session: AuthSession = {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_at: Math.floor(Date.now() / 1000) + 3300,
    user,
  };
  persist(session);
  return session;
}

let refreshing: Promise<AuthSession | null> | null = null;

export async function getValidSession(): Promise<AuthSession | null> {
  const session = loadSession();
  if (!session) return null;
  if (session.expires_at && session.expires_at - 90 > Date.now() / 1000) return session;
  if (!session.refresh_token) {
    persist(null);
    return null;
  }
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const { session: next } = await post('refresh', { refresh_token: session.refresh_token });
        const merged = { ...next, user: next.user || session.user } as AuthSession;
        persist(merged);
        return merged;
      } catch {
        persist(null);
        return null;
      } finally {
        refreshing = null;
      }
    })();
  }
  return refreshing;
}

export async function getAccessToken(): Promise<string | null> {
  const session = await getValidSession();
  return session?.access_token || null;
}

export function clearSession() {
  persist(null);
}
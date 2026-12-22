import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  loadSession,
  getValidSession,
  subscribe,
  signOut as authSignOut,
  type AuthSession,
  type AuthUser,
} from '../lib/auth';

interface AuthValue {
  user: AuthUser | null;
  session: AuthSession | null;
  loading: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthValue>({ user: null, session: null, loading: true, signOut: async () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => loadSession());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    getValidSession().then((valid) => {
      if (active) {
        setSession(valid);
        setLoading(false);
      }
    });
    const unsubscribe = subscribe((next) => setSession(next));
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return (
    <AuthContext.Provider value={{ user: session?.user ?? null, session, loading, signOut: authSignOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowRight, Check, ShieldCheck, Sparkles, Target } from 'lucide-react';
import { signIn, signUp } from '../lib/auth';
import { signInWithGoogle } from '../lib/googleAuth';
import { useAuth } from '../contexts/AuthContext';
import { Button, Field, Input } from '../components/ui';

export default function Login() {
  const { user, loading } = useAuth();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = 'Sign in — AI LeadPilot';
  }, []);

  if (!loading && user) return <Navigate to="/" replace />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!email.trim() || !password) {
      setError('Enter your email address and password.');
      return;
    }
    if (password.length < 6) {
      setError('Passwords must be at least 6 characters.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'signin') {
        await signIn(email.trim(), password);
      } else {
        const result = await signUp(email.trim(), password);
        if (result.confirmation_required) {
          setInfo('Account created. Check your inbox to confirm your email address, then sign in.');
        }
      }
    } catch (err: any) {
      setError(err?.message || 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const fillDemo = () => {
    setMode('signin');
    setEmail('demo@example.com');
    setPassword('password123');
  };

  return (
    <div className="grid min-h-screen bg-bg lg:grid-cols-[1.05fr_1fr]">
      <div className="relative hidden flex-col justify-between overflow-hidden border-r border-line bg-[#0b0b0e] p-10 lg:flex">
        <div className="grid-bg pointer-events-none absolute inset-0 opacity-60" />
        <div className="pointer-events-none absolute -top-40 left-1/3 h-96 w-96 rounded-full bg-accent/20 blur-[120px]" />

        <div className="relative flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-[#8b5cf6] to-[#4f46e5] text-sm font-bold text-white">
            LP
          </div>
          <span className="text-sm font-semibold tracking-tight text-ink">Shazli Aslam — AI LeadPilot</span>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="relative max-w-lg"
        >
          <p className="text-xs font-medium tracking-widest text-accent-2 uppercase">Lead research &amp; outreach</p>
          <h1 className="mt-3 text-4xl leading-[1.1] font-semibold tracking-tight text-ink">
            Find real businesses. Research them properly. Write emails a human approves.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-muted">
            LeadPilot discovers genuine companies from permitted sources, visits their own websites for public contact
            details, scores them with evidence, and drafts two personalised emails per lead — with human approval on by
            default.
          </p>

          <div className="mt-8 space-y-3">
            {[
              { icon: Target, text: '11 individually tested directory connectors — blocked sources are reported, never faked' },
              { icon: Sparkles, text: 'Evidence-backed AI qualification with a transparent rule-based fallback' },
              { icon: ShieldCheck, text: 'robots.txt respected, suppression enforced, human approval by default' },
            ].map((item) => (
              <div key={item.text} className="flex items-start gap-3">
                <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent-2">
                  <Check className="h-3 w-3" />
                </div>
                <p className="text-[13px] leading-relaxed text-muted">{item.text}</p>
              </div>
            ))}
          </div>
        </motion.div>

        <p className="relative text-xs text-faint">
          All dashboard data comes from the live database and integrations. Nothing is simulated.
        </p>
      </div>

      <div className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-7">
            <h2 className="text-xl font-semibold tracking-tight text-ink">
              {mode === 'signin' ? 'Sign in to your workspace' : 'Create your workspace account'}
            </h2>
            <p className="mt-1.5 text-[13px] text-muted">
              {mode === 'signin' ? 'Use your email, or continue with Google.' : 'The first account created becomes the workspace administrator.'}
            </p>
          </div>

          <form onSubmit={submit} className="space-y-4">
            <Field label="Email" required>
              <Input
                type="email"
                autoComplete="email"
                placeholder="you@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <Field label="Password" required hint={mode === 'signup' ? 'At least 6 characters.' : undefined}>
              <Input
                type="password"
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>

            {error && <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</p>}
            {info && <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">{info}</p>}

            <Button type="submit" variant="primary" size="md" loading={busy} className="w-full" icon={<ArrowRight className="h-4 w-4" />}>
              {mode === 'signin' ? 'Sign in' : 'Create account'}
            </Button>
          </form>

          <div className="my-5 flex items-center gap-3">
            <span className="h-px flex-1 bg-line" />
            <span className="text-[11px] tracking-wide text-faint uppercase">or</span>
            <span className="h-px flex-1 bg-line" />
          </div>

          <Button variant="secondary" size="md" className="w-full" onClick={() => signInWithGoogle('Shazli Aslam — AI LeadPilot')}>
            <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.6 3.8-5.5 3.8-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.2.8 3.9 1.5l2.7-2.6C16.9 3.1 14.7 2.2 12 2.2 6.6 2.2 2.2 6.6 2.2 12S6.6 21.8 12 21.8c6.9 0 9.6-4.8 9.6-7.3 0-.5-.1-.9-.1-1.3H12z" />
            </svg>
            Continue with Google
          </Button>

          <div className="mt-6 flex items-center justify-between text-xs text-faint">
            <button onClick={() => setMode(mode === 'signin' ? 'signup' : 'signin')} className="hover:text-ink">
              {mode === 'signin' ? 'Need an account? Sign up' : 'Already have an account? Sign in'}
            </button>
            <button onClick={fillDemo} className="hover:text-ink">
              Use demo account
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
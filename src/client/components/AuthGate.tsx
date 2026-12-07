import React, { useMemo, useState } from 'react';
import { resolveApiUrl } from '../apiBase.ts';
import {
  ShieldCheck,
  Lock,
  ArrowRight,
  Sparkles,
  Eye,
  EyeOff,
  Check,
  AlertTriangle,
  Loader2,
  User,
  Building2,
  Mail,
  Globe,
  KeyRound,
  Fingerprint,
  MessagesSquare,
  CalendarClock,
} from 'lucide-react';

export interface AuthSession {
  token: string;
  user: {
    id: string;
    email: string;
    fullName: string;
    avatarUrl?: string | null;
  };
  workspace: {
    id: string;
    name: string;
    role: 'owner' | 'admin' | 'editor' | 'viewer';
  };
}

interface AuthGateProps {
  needsBootstrap: boolean;
  onAuthenticated: (session: AuthSession) => void;
}

type FieldErrors = Partial<Record<'fullName' | 'workspaceName' | 'email' | 'password' | 'confirmPassword' | 'timezone', string>>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getPasswordStrength(pw: string): { score: number; label: string; color: string } {
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  if (score <= 1) return { score, label: 'Weak', color: 'bg-red-500' };
  if (score <= 2) return { score, label: 'Fair', color: 'bg-amber-500' };
  if (score <= 3) return { score, label: 'Good', color: 'bg-yellow-400' };
  return { score, label: 'Strong', color: 'bg-emerald-500' };
}

function PasswordInput({
  id,
  label,
  value,
  onChange,
  placeholder,
  error,
  autoComplete,
  minLength,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  error?: string;
  autoComplete: string;
  minLength?: number;
}) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={show ? 'text' : 'password'}
          required
          minLength={minLength}
          autoComplete={autoComplete}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={`app-input w-full px-3.5 py-2.5 pr-10 rounded-lg text-sm ${error ? 'border-red-500/70' : ''}`}
        />
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          aria-label={show ? 'Hide password' : 'Show password'}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
        >
          {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
      {error && <p className="mt-1.5 text-xs text-red-400">{error}</p>}
    </div>
  );
}

export const AuthGate: React.FC<AuthGateProps> = ({ needsBootstrap, onAuthenticated }) => {
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('Meridian Command');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [timezone, setTimezone] = useState(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Los_Angeles';
    } catch {
      return 'America/Los_Angeles';
    }
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const timezones = useMemo(() => {
    try {
      const supported = (Intl as any).supportedValuesOf?.('timeZone');
      if (Array.isArray(supported) && supported.length > 0) return supported as string[];
    } catch {
      // fall through to curated list
    }
    return [
      'America/Los_Angeles',
      'America/Denver',
      'America/Chicago',
      'America/New_York',
      'America/Toronto',
      'America/Sao_Paulo',
      'Europe/London',
      'Europe/Berlin',
      'Europe/Paris',
      'Asia/Dubai',
      'Asia/Kolkata',
      'Asia/Singapore',
      'Asia/Tokyo',
      'Australia/Sydney',
      'Pacific/Auckland',
      'UTC',
    ];
  }, []);

  const strength = useMemo(() => getPasswordStrength(password), [password]);
  const passwordsMatch = !needsBootstrap || !confirmPassword || password === confirmPassword;

  const validate = (): FieldErrors => {
    const errs: FieldErrors = {};
    if (needsBootstrap) {
      if (!fullName.trim()) errs.fullName = 'Full name is required';
      if (!workspaceName.trim()) errs.workspaceName = 'Workspace name is required';
      if (timezone && !timezones.includes(timezone)) errs.timezone = 'Select a valid timezone';
    }
    if (!EMAIL_RE.test(email.trim())) errs.email = 'Enter a valid email address';
    if (password.length < 8) errs.password = 'Password must be at least 8 characters';
    if (needsBootstrap && password !== confirmPassword) {
      errs.confirmPassword = 'Passwords do not match';
    }
    return errs;
  };

  const clearFieldError = (field: keyof FieldErrors) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const errs = validate();
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setLoading(true);
    try {
      const endpoint = resolveApiUrl(needsBootstrap ? '/api/auth/bootstrap' : '/api/auth/login');
      const body = needsBootstrap
        ? { email, fullName, workspaceName, password, timezone }
        : { email, password };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Authentication failed');
      }
      onAuthenticated(data as AuthSession);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to authenticate');
    } finally {
      setLoading(false);
    }
  };

  const fieldClass = (hasError?: string) =>
    `app-input w-full px-3.5 py-2.5 rounded-lg text-sm ${hasError ? 'border-red-500/70' : ''}`;

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-[var(--bg-app)] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Brand / value panel */}
        <div className="lg:col-span-5 surface-elevated rounded-2xl p-8 flex flex-col justify-between relative overflow-hidden">
          <div className="absolute -top-24 -right-24 w-64 h-64 rounded-full bg-[var(--accent-cyan)] opacity-[0.07] blur-3xl pointer-events-none" />
          <div className="relative">
            <div className="flex items-center gap-2.5 text-[var(--accent-cyan)] text-sm font-medium mb-8">
              <div className="w-8 h-8 rounded-lg bg-[var(--accent-cyan)]/15 border border-[var(--accent-cyan)]/30 flex items-center justify-center">
                <Sparkles className="w-4 h-4" />
              </div>
              <span>Meridian Social AI</span>
            </div>
            <h1 className="text-2xl lg:text-3xl font-semibold text-[var(--text-primary)] leading-tight mb-4">
              Autonomous Facebook Page Operations &amp; Intelligence
            </h1>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              Coordinate multi-Page research, 300–400 word editorial drafting, hybrid approval publishing,
              autonomous comment triage, and lead capture in one isolated workspace.
            </p>

            <div className="mt-8 space-y-3">
              {[
                { icon: Fingerprint, text: 'AES-256-GCM encrypted Meta & Gemini key vault' },
                { icon: MessagesSquare, text: 'Autonomous comment triage & lead capture' },
                { icon: CalendarClock, text: 'Approval-first publishing with scheduling' },
                { icon: ShieldCheck, text: 'Strict per-Page data & knowledge isolation' },
              ].map(({ icon: Icon, text }) => (
                <div key={text} className="flex items-center gap-2.5 text-xs text-[var(--text-secondary)]">
                  <Icon className="w-4 h-4 text-[var(--accent-teal)] shrink-0" />
                  <span>{text}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-8 mt-8 border-t border-[var(--border-default)] relative">
            <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
              <Lock className="w-3.5 h-3.5" />
              <span>Single-tenant workspace · credentials never leave this server</span>
            </div>
          </div>
        </div>

        {/* Form panel */}
        <div className="lg:col-span-7 surface-card rounded-2xl p-8 flex flex-col">
          <div className="mb-6">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--accent-cyan)]/10 border border-[var(--accent-cyan)]/25 text-[11px] font-medium text-[var(--accent-cyan)] mb-3">
              <KeyRound className="w-3 h-3" />
              {needsBootstrap ? 'First-run setup' : 'Secure sign in'}
            </div>
            <h2 className="text-xl font-semibold text-[var(--text-primary)]">
              {needsBootstrap ? 'Claim Workspace Owner Access' : 'Sign In to Workspace'}
            </h2>
            <p className="text-sm text-[var(--text-muted)] mt-1">
              {needsBootstrap
                ? 'Create your owner credentials to initialize the encrypted workspace. This can only be done once.'
                : 'Enter your workspace credentials to resume operations.'}
            </p>
          </div>

          {error && (
            <div className="mb-5 px-4 py-3 rounded-lg banner-error text-sm flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4 flex-1">
            {needsBootstrap && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="auth-fullname" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                      Full Name
                    </label>
                    <div className="relative">
                      <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" />
                      <input
                        id="auth-fullname"
                        type="text"
                        required
                        autoComplete="name"
                        value={fullName}
                        onChange={(e) => {
                          setFullName(e.target.value);
                          clearFieldError('fullName');
                        }}
                        placeholder="Alex Mercer"
                        className={`app-input w-full pl-9 pr-3.5 py-2.5 rounded-lg text-sm ${fieldErrors.fullName ? 'border-red-500/70' : ''}`}
                      />
                    </div>
                    {fieldErrors.fullName && <p className="mt-1.5 text-xs text-red-400">{fieldErrors.fullName}</p>}
                  </div>
                  <div>
                    <label htmlFor="auth-workspace" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                      Workspace Name
                    </label>
                    <div className="relative">
                      <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" />
                      <input
                        id="auth-workspace"
                        type="text"
                        required
                        value={workspaceName}
                        onChange={(e) => {
                          setWorkspaceName(e.target.value);
                          clearFieldError('workspaceName');
                        }}
                        placeholder="Meridian Command"
                        className={`app-input w-full pl-9 pr-3.5 py-2.5 rounded-lg text-sm ${fieldErrors.workspaceName ? 'border-red-500/70' : ''}`}
                      />
                    </div>
                    {fieldErrors.workspaceName && <p className="mt-1.5 text-xs text-red-400">{fieldErrors.workspaceName}</p>}
                  </div>
                </div>

                <div>
                  <label htmlFor="auth-timezone" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                    Workspace Timezone
                  </label>
                  <div className="relative">
                    <Globe className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" />
                    <select
                      id="auth-timezone"
                      value={timezone}
                      onChange={(e) => {
                        setTimezone(e.target.value);
                        clearFieldError('timezone');
                      }}
                      className={`app-input w-full pl-9 pr-3.5 py-2.5 rounded-lg text-sm appearance-none cursor-pointer ${fieldErrors.timezone ? 'border-red-500/70' : ''}`}
                    >
                      {timezones.map((tz) => (
                        <option key={tz} value={tz}>
                          {tz.replace(/_/g, ' ')}
                        </option>
                      ))}
                    </select>
                  </div>
                  {fieldErrors.timezone && <p className="mt-1.5 text-xs text-red-400">{fieldErrors.timezone}</p>}
                  <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                    Used for scheduling windows, digests, and quiet hours.
                  </p>
                </div>
              </>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" />
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    clearFieldError('email');
                  }}
                  placeholder="operator@company.com"
                  className={`app-input w-full pl-9 pr-3.5 py-2.5 rounded-lg text-sm ${fieldErrors.email ? 'border-red-500/70' : ''}`}
                />
              </div>
              {fieldErrors.email && <p className="mt-1.5 text-xs text-red-400">{fieldErrors.email}</p>}
            </div>

            <PasswordInput
              id="auth-password"
              label={needsBootstrap ? 'Password (minimum 8 characters)' : 'Password'}
              value={password}
              onChange={(v) => {
                setPassword(v);
                clearFieldError('password');
              }}
              placeholder="••••••••••••"
              error={fieldErrors.password}
              autoComplete={needsBootstrap ? 'new-password' : 'current-password'}
              minLength={8}
            />

            {needsBootstrap && password.length > 0 && (
              <div className="-mt-2">
                <div className="flex gap-1 mb-1.5">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <div
                      key={i}
                      className={`h-1 flex-1 rounded-full transition-colors ${
                        i < strength.score ? strength.color : 'bg-[var(--border-default)]'
                      }`}
                    />
                  ))}
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Strength: <span className="text-[var(--text-secondary)]">{strength.label}</span>
                  {strength.score < 3 && ' — mix case, numbers & symbols for a stronger password'}
                </p>
              </div>
            )}

            {needsBootstrap && (
              <div>
                <label htmlFor="auth-confirm" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                  Confirm Password
                </label>
                <div className="relative">
                  <input
                    id="auth-confirm"
                    type={password === confirmPassword && confirmPassword.length > 0 ? 'text' : 'password'}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      clearFieldError('confirmPassword');
                    }}
                    placeholder="Re-enter your password"
                    className={`app-input w-full px-3.5 py-2.5 rounded-lg text-sm ${fieldErrors.confirmPassword ? 'border-red-500/70' : confirmPassword.length > 0 && passwordsMatch ? 'border-emerald-500/60' : ''}`}
                  />
                  {confirmPassword.length > 0 && (
                    <span className="absolute right-3 top-1/2 -translate-y-1/2">
                      {passwordsMatch ? (
                        <Check className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-red-400" />
                      )}
                    </span>
                  )}
                </div>
                {fieldErrors.confirmPassword && (
                  <p className="mt-1.5 text-xs text-red-400">{fieldErrors.confirmPassword}</p>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={loading || (needsBootstrap && !passwordsMatch && confirmPassword.length > 0)}
              className="btn-primary w-full mt-2 inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg text-sm cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{needsBootstrap ? 'Initializing Workspace...' : 'Signing In...'}</span>
                </>
              ) : (
                <>
                  <span>{needsBootstrap ? 'Initialize Workspace' : 'Sign In'}</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            {needsBootstrap && (
              <p className="text-[11px] text-center text-[var(--text-muted)] pt-1">
                Workspace ownership cannot be transferred or recovered if credentials are lost — store them safely.
              </p>
            )}
          </form>
        </div>
      </div>
    </div>
  );
};

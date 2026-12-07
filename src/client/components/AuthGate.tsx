import React, { useState } from 'react';
import { ShieldCheck, Lock, ArrowRight, Sparkles } from 'lucide-react';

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

export const AuthGate: React.FC<AuthGateProps> = ({ needsBootstrap, onAuthenticated }) => {
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('Meridian Command');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = needsBootstrap ? '/api/auth/bootstrap' : '/api/auth/login';
      const body = needsBootstrap
        ? { email, fullName, workspaceName, password }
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

  return (
    <div className="min-h-screen bg-[var(--bg-app)] flex items-center justify-center p-6">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-5 surface-elevated rounded-2xl p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2.5 text-[var(--accent-cyan)] text-sm font-medium mb-6">
              <Sparkles className="w-4 h-4" />
              <span>Meridian Social AI</span>
            </div>
            <h1 className="text-2xl lg:text-3xl font-semibold text-[var(--text-primary)] leading-tight mb-4">
              Autonomous Facebook Page Operations &amp; Intelligence
            </h1>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              Coordinate multi-Page research, 300–400 word editorial drafting, hybrid approval publishing,
              autonomous comment triage, and lead capture in one isolated workspace.
            </p>
          </div>

          <div className="pt-8 border-t border-[var(--border-default)] space-y-3 text-xs text-[var(--text-secondary)]">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[var(--accent-teal)] shrink-0" />
              <span>AES-256-GCM encrypted Meta &amp; Gemini key vault</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Lock className="w-4 h-4 text-[var(--accent-cyan)] shrink-0" />
              <span>Strict per-Page data &amp; knowledge isolation</span>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 surface-card rounded-2xl p-8">
          <div className="mb-6">
            <h2 className="text-xl font-semibold text-[var(--text-primary)]">
              {needsBootstrap ? 'Claim Workspace Owner Access' : 'Sign In to Workspace'}
            </h2>
            <p className="text-sm text-[var(--text-muted)] mt-1">
              {needsBootstrap
                ? 'First-run setup: create your owner credentials to initialize the encrypted workspace.'
                : 'Enter your workspace credentials to resume operations.'}
            </p>
          </div>

          {error && (
            <div className="mb-5 px-4 py-3 rounded-lg banner-error text-sm">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {needsBootstrap && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Full Name</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Alex Mercer"
                    className="app-input w-full px-3.5 py-2.5 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Workspace Name</label>
                  <input
                    type="text"
                    required
                    value={workspaceName}
                    onChange={(e) => setWorkspaceName(e.target.value)}
                    placeholder="Meridian Command"
                    className="app-input w-full px-3.5 py-2.5 rounded-lg text-sm"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Email Address</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="operator@company.com"
                className="app-input w-full px-3.5 py-2.5 rounded-lg text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                Password {needsBootstrap && '(minimum 8 characters)'}
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="app-input w-full px-3.5 py-2.5 rounded-lg text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="btn-primary w-full mt-2 inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg text-sm cursor-pointer"
            >
              <span>{loading ? 'Authenticating...' : needsBootstrap ? 'Initialize Workspace' : 'Sign In'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};

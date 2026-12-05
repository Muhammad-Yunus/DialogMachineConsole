import { useState, type FormEvent } from 'react';
import { AlertCircle, ArrowRight, Lock, Mail, User as UserIcon } from 'lucide-react';
import { apiRequest } from '../lib/api.ts';
import type { User } from '../types.ts';

interface AuthScreenProps {
  dbConfigured: boolean;
  dbError: string | null;
  storageConfigured: boolean;
  hasUsers: boolean;
  onAuthenticated: (user: User, token: string) => void;
}

export function AuthScreen({
  dbConfigured,
  dbError,
  storageConfigured,
  hasUsers,
  onAuthenticated,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>(hasUsers ? 'login' : 'register');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const payload =
        mode === 'register' ? { email, name, password } : { email, password };
      const data = await apiRequest<{ user: User; token: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onAuthenticated(data.user, data.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F7FA] dark:bg-[#0B0F17] flex flex-col justify-between px-4 py-8">
      <div className="max-w-md w-full mx-auto my-auto">
        <div className="flex items-center justify-center gap-2.5 mb-6">
          <span className="w-9 h-9 rounded-xl bg-[#EFF6FF] dark:bg-[#1E3A8A]/40 flex items-center justify-center">
            <svg
              viewBox="0 0 24 24"
              className="w-5 h-5 text-[#1677FF]"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="4" y="7" width="16" height="12" rx="4" />
              <path d="M12 3v4" />
              <circle cx="9.5" cy="13" r="1" fill="currentColor" />
              <circle cx="14.5" cy="13" r="1" fill="currentColor" />
              <path d="M2 12h2M20 12h2" />
            </svg>
          </span>
          <span className="font-display text-lg font-semibold text-[#111827] dark:text-white">
            DialogMachine Console
          </span>
        </div>

        {!dbConfigured && (
          <div className="mb-4 rounded-xl border border-[#F59E0B]/40 bg-[#FFFBEB] dark:bg-[#451A03]/40 p-4 text-[13px] text-[#92400E] dark:text-[#FDE68A] flex items-start gap-3">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium">PostgreSQL Connection Required</p>
              <p className="mt-1 text-[12px] leading-relaxed">
                Set <code className="font-mono font-medium">DB_HOST</code>,{' '}
                <code className="font-mono font-medium">DB_PORT</code>,{' '}
                <code className="font-mono font-medium">DB_NAME</code>,{' '}
                <code className="font-mono font-medium">DB_USER</code>, and{' '}
                <code className="font-mono font-medium">DB_PASSWORD</code> in{' '}
                <strong>Settings &gt; Secrets</strong> to connect to the{' '}
                <code className="font-mono">dialogmachine</code> schema.
                {dbError ? ` (${dbError})` : ''}
              </p>
            </div>
          </div>
        )}

        {!storageConfigured && (
          <div className="mb-4 rounded-xl border border-[#F59E0B]/40 bg-[#FFFBEB] dark:bg-[#451A03]/40 p-4 text-[13px] text-[#92400E] dark:text-[#FDE68A] flex items-start gap-3">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium">RustFS Object Storage Required for Assets</p>
              <p className="mt-1 text-[12px] leading-relaxed">
                Set <code className="font-mono font-medium">RUSTFS_ENDPOINT</code>,{' '}
                <code className="font-mono font-medium">RUSTFS_BUCKET</code>,{' '}
                <code className="font-mono font-medium">RUSTFS_REGION</code>,{' '}
                <code className="font-mono font-medium">RUSTFS_ACCESS_KEY</code>, and{' '}
                <code className="font-mono font-medium">RUSTFS_SECRET_KEY</code> in{' '}
                <strong>Settings &gt; Secrets</strong> to store documents, voice samples, and firmware bundles.
              </p>
            </div>
          </div>
        )}

        <div className="bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] rounded-2xl p-6 sm:p-7 shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
          <div className="mb-5">
            <h1 className="font-display text-[19px] font-semibold text-[#111827] dark:text-white">
              {mode === 'register'
                ? hasUsers
                  ? 'Create Console Account'
                  : 'Initialize Admin Workspace'
                : 'Sign in to DialogMachine'}
            </h1>
            <p className="mt-1 text-[13px] text-[#6B7280] dark:text-[#94A3B8]">
              {mode === 'register'
                ? 'Manage embedded AI agents, voice clones, knowledge bases, and device firmware.'
                : 'Enter your operator credentials to access your embedded device fleet.'}
            </p>
          </div>

          <div className="grid grid-cols-2 bg-[#F3F4F6] dark:bg-[#1F2937] p-1 rounded-lg mb-5">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`py-1.5 text-[13px] rounded-md transition-colors ${
                mode === 'login'
                  ? 'bg-white dark:bg-[#111827] text-[#111827] dark:text-white font-medium shadow-xs'
                  : 'text-[#6B7280] dark:text-[#94A3B8]'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`py-1.5 text-[13px] rounded-md transition-colors ${
                mode === 'register'
                  ? 'bg-white dark:bg-[#111827] text-[#111827] dark:text-white font-medium shadow-xs'
                  : 'text-[#6B7280] dark:text-[#94A3B8]'
              }`}
            >
              Create account
            </button>
          </div>

          {error && (
            <div className="mb-4 rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] dark:bg-[#7F1D1D]/20 px-3.5 py-2.5 text-[12.5px] text-[#DC2626] dark:text-[#FCA5A5]">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label className="block text-[12.5px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1.5">
                  Operator Name
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Alex Engineering"
                    className="w-full h-10 pl-9 pr-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px] text-[#111827] dark:text-white focus:outline-none focus:border-[#1677FF]"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-[12.5px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="operator@domain.com"
                  className="w-full h-10 pl-9 pr-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px] text-[#111827] dark:text-white focus:outline-none focus:border-[#1677FF]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[12.5px] font-medium text-[#374151] dark:text-[#CBD5E1] mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full h-10 pl-9 pr-3 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[13px] text-[#111827] dark:text-white focus:outline-none focus:border-[#1677FF]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || !dbConfigured}
              className="w-full h-10 rounded-lg bg-[#1677FF] hover:bg-[#1668E3] disabled:opacity-50 text-white text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
            >
              <span>{loading ? 'Authenticating...' : mode === 'register' ? 'Create Workspace' : 'Sign in'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>

      <footer className="text-center text-[11px] text-[#6B7280] dark:text-[#64748B]">
        © 2026 DialogMachine Control Panel 2.0 · Separated User &amp; Embedded Device JWT Auth
      </footer>
    </div>
  );
}

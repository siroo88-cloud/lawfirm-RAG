import { useState, type FormEvent } from 'react';
import { ArrowRight, BookOpen, Lock, Scale } from 'lucide-react';
import { apiFetch, setAuthToken } from '../api';
import type { UserProfile } from '../types';

interface Props {
  onAuthenticated: (user: UserProfile, defaultCaseId?: string) => void;
  supabaseConfigured: boolean;
  geminiConfigured: boolean;
}

type AuthMode = 'login' | 'register' | 'reset';

export function AuthScreen({ onAuthenticated, supabaseConfigured, geminiConfigured }: Props) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<'lawyer' | 'student' | 'researcher'>('lawyer');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      if (mode === 'reset') {
        const res = await apiFetch<{ message: string }>('/api/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        setNotice(res.message);
        setLoading(false);
        return;
      }
      if (mode === 'register') {
        const res = await apiFetch<{ token: string; user: UserProfile; defaultCaseId?: string }>(
          '/api/auth/register',
          {
            method: 'POST',
            body: JSON.stringify({ email, password, fullName, role }),
          }
        );
        setAuthToken(res.token);
        onAuthenticated(res.user, res.defaultCaseId);
        return;
      }
      const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleDemo = async () => {
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/demo', {
        method: 'POST',
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open sample workspace.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-[1.08fr_0.92fr] bg-[#FBFBF9]">
      {/* Editorial chambers image panel */}
      <div className="relative hidden lg:flex flex-col justify-between p-12 bg-[#143326] text-white overflow-hidden">
        <img
          src="/src/assets/images/caseleaf_chambers_bg_1798292312818.jpg"
          alt="Quiet Indian advocate chambers with bound law reporters and forest green lamp"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0E241B]/95 via-[#143326]/55 to-[#0E241B]/70" />

        <div className="relative z-10 flex items-center gap-2.5">
          <Scale className="w-5 h-5 text-[#DEC98C]" />
          <span className="font-display text-2xl font-semibold tracking-tight text-white">
            Caseleaf AI
          </span>
        </div>

        <div className="relative z-10 max-w-lg space-y-5">
          <h1 className="font-display text-4xl leading-[1.15] font-semibold text-white text-balance">
            Verified legal research built for Indian chambers and classrooms.
          </h1>
          <p className="text-[15px] leading-relaxed text-[#E5EEE8]">
            Review agreements, noisy scans, transcripts, and statutory notes inside isolated case
            workspaces. Every citation is checked against the exact page before it reaches your brief.
          </p>
          <div className="pt-4 border-t border-white/20 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#D5E2DA]">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-[#DEC98C]" />
              Isolated cases & private links
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5 text-[#DEC98C]" />
              English, Hindi & Hinglish
            </span>
          </div>
        </div>
      </div>

      {/* Form panel */}
      <div className="flex flex-col justify-center px-6 py-10 sm:px-12 lg:px-16">
        <div className="w-full max-w-[420px] mx-auto">
          <div className="flex lg:hidden items-center gap-2 mb-8">
            <Scale className="w-5 h-5 text-[#1B4332]" />
            <span className="font-display text-2xl font-semibold text-[#16241C]">Caseleaf AI</span>
          </div>

          <h2 className="font-display text-[28px] font-semibold text-[#16241C] tracking-tight">
            {mode === 'login' && 'Sign in to your workspace'}
            {mode === 'register' && 'Create your research account'}
            {mode === 'reset' && 'Reset your password'}
          </h2>
          <p className="mt-1.5 text-sm text-[#4A5A50]">
            {mode === 'login' && 'Access your isolated cases, uploaded records, and verified citations.'}
            {mode === 'register' && 'Your new account includes a fictional Indian arbitration sample case.'}
            {mode === 'reset' && 'Enter your email address to request a password reset link.'}
          </p>

          {/* Segmented mode switcher */}
          <div className="mt-6 flex items-center gap-1 p-1 bg-[#F2F6F3] rounded-lg border border-[#DFE5E0]">
            {(['login', 'register', 'reset'] as AuthMode[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setMode(tab);
                  setError(null);
                  setNotice(null);
                }}
                className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === tab
                    ? 'bg-white text-[#16241C] shadow-xs border border-[#DFE5E0]'
                    : 'text-[#4A5A50] hover:text-[#16241C]'
                }`}
              >
                {tab === 'login' ? 'Sign In' : tab === 'register' ? 'Register' : 'Reset'}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label htmlFor="full-name" className="block text-xs font-medium text-[#16241C] mb-1.5">
                    Full Name
                  </label>
                  <input
                    id="full-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g., Adv. Ananya Kulkarni"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#CFD8D1] rounded-lg focus:border-[#1B4332] outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="user-role" className="block text-xs font-medium text-[#16241C] mb-1.5">
                    Primary Role
                  </label>
                  <select
                    id="user-role"
                    value={role}
                    onChange={(e) => setRole(e.target.value as 'lawyer' | 'student' | 'researcher')}
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#CFD8D1] rounded-lg focus:border-[#1B4332] outline-none"
                  >
                    <option value="lawyer">Advocate / Legal Practitioner</option>
                    <option value="student">Law Student</option>
                    <option value="researcher">Legal Researcher / Academic</option>
                  </select>
                </div>
              </>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-[#16241C] mb-1.5">
                Email Address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@chambers.in"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#CFD8D1] rounded-lg focus:border-[#1B4332] outline-none"
              />
            </div>

            {mode !== 'reset' && (
              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium text-[#16241C] mb-1.5">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#CFD8D1] rounded-lg focus:border-[#1B4332] outline-none"
                />
              </div>
            )}

            {error && (
              <div className="p-3 text-xs text-[#A61C1C] bg-[#FDF2F2] border border-[#F2C6C6] rounded-lg">
                {error}
              </div>
            )}

            {notice && (
              <div className="p-3 text-xs text-[#1B4332] bg-[#EAF1EC] border border-[#C5D8CB] rounded-lg">
                {notice}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 bg-[#1B4332] hover:bg-[#143326] disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading
                ? 'Please wait...'
                : mode === 'login'
                ? 'Sign In'
                : mode === 'register'
                ? 'Create Account'
                : 'Send Reset Link'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="my-6 flex items-center gap-3 text-xs text-[#708076]">
            <span className="flex-1 h-px bg-[#DFE5E0]" />
            <span>or explore immediately</span>
            <span className="flex-1 h-px bg-[#DFE5E0]" />
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={handleDemo}
            className="w-full py-2.5 px-4 bg-white hover:bg-[#F2F6F3] text-[#1B4332] border border-[#1B4332]/30 text-sm font-medium rounded-lg transition-colors cursor-pointer"
          >
            Open Fictional Sample Case Workspace
          </button>

          <p className="mt-6 text-[12px] leading-relaxed text-[#708076]">
            {supabaseConfigured
              ? 'Connected to Supabase Auth & Storage.'
              : 'Preview mode stores isolated accounts locally on this server. Run SETUP.sql with Supabase variables to deploy on Vercel.'}{' '}
            {geminiConfigured
              ? 'Gemini AI is available on the server.'
              : 'Local document search is active while GEMINI_API_KEY is unset.'}
          </p>
        </div>
      </div>
    </div>
  );
}

import React, { useState, useEffect } from 'react';
import { ShieldCheck, Lock, LogOut, AlertTriangle, Loader2 } from 'lucide-react';
import { authApi } from '../utils/apiClient';
import AdminBookDashboard from './AdminBookDashboard';

export default function AdminPortal() {
  const [status, setStatus] = useState('checking'); // checking | unauthenticated | forbidden | authorized
  const [adminUser, setAdminUser] = useState(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loginError, setLoginError] = useState('');

  const verifySession = async () => {
    setStatus('checking');
    try {
      const user = await authApi.getMe();
      if (!user) {
        setStatus('unauthenticated');
        return;
      }
      if (user.role !== 'admin') {
        setAdminUser(user);
        setStatus('forbidden');
        return;
      }
      setAdminUser(user);
      setStatus('authorized');
    } catch {
      setAdminUser(null);
      setStatus('unauthenticated');
    }
  };

  useEffect(() => {
    verifySession();
    const onExpired = () => {
      setAdminUser(null);
      setStatus('unauthenticated');
    };
    window.addEventListener('neuroread:auth:expired', onExpired);
    return () => window.removeEventListener('neuroread:auth:expired', onExpired);
  }, []);

  const handleLogin = async (e) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setSubmitting(true);
    setLoginError('');
    try {
      const user = await authApi.login({ email: email.trim(), password });
      if (user?.role !== 'admin') {
        setAdminUser(user);
        setStatus('forbidden');
      } else {
        setAdminUser(user);
        setStatus('authorized');
      }
      setPassword('');
    } catch (err) {
      setLoginError(err?.message || 'Invalid administrator credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    try {
      await authApi.logout();
    } catch {
      // ignore logout errors
    }
    setAdminUser(null);
    setEmail('');
    setPassword('');
    setStatus('unauthenticated');
  };

  if (status === 'checking') {
    return (
      <div className="min-h-screen bg-[#0D0F14] text-white flex items-center justify-center">
        <div className="flex items-center gap-3 text-sm text-neutral-300">
          <Loader2 className="w-5 h-5 animate-spin text-[#7C6CF6]" />
          <span>Verifying administrator session...</span>
        </div>
      </div>
    );
  }

  if (status === 'unauthenticated') {
    return (
      <div className="min-h-screen bg-[#0D0F14] text-white flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-[#151821] border border-[#262B38] rounded-3xl p-8 shadow-2xl space-y-6">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#4B3AE8] flex items-center justify-center shadow-lg">
              <ShieldCheck className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold tracking-tight">NeuroReader Admin</h1>
              <p className="text-xs text-neutral-400">Restricted console — authorized staff only</p>
            </div>
          </div>

          {loginError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
              {loginError}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-neutral-300 mb-1.5">Admin Email</label>
              <input
                type="email"
                required
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@neuroread.app"
                className="w-full px-4 py-2.5 rounded-xl bg-[#0D0F14] border border-[#2A3040] text-sm text-white focus:outline-none focus:border-[#7C6CF6]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-300 mb-1.5">Password</label>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full px-4 py-2.5 rounded-xl bg-[#0D0F14] border border-[#2A3040] text-sm text-white focus:outline-none focus:border-[#7C6CF6]"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-xl bg-[#4B3AE8] hover:bg-[#5E4DF5] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Lock className="w-4 h-4" />
              <span>{submitting ? 'Authenticating...' : 'Sign In to Admin Console'}</span>
            </button>
          </form>

          <p className="text-[11px] text-neutral-500 text-center">
            All admin actions are authenticated via RS256 JWT and logged for audit compliance.
          </p>
        </div>
      </div>
    );
  }

  if (status === 'forbidden') {
    return (
      <div className="min-h-screen bg-[#0D0F14] text-white flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-[#151821] border border-rose-500/30 rounded-3xl p-8 text-center space-y-4 shadow-2xl">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/15 text-rose-400 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-extrabold">403 — Access Denied</h1>
          <p className="text-sm text-neutral-400">
            Signed in as <strong className="text-white">{adminUser?.email}</strong>, which does not have administrator privileges.
          </p>
          <div className="flex justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={handleLogout}
              className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold"
            >
              Sign Out
            </button>
            <a
              href="/"
              className="px-5 py-2.5 rounded-xl border border-[#2A3040] text-neutral-200 hover:bg-[#1E222E] text-sm font-semibold"
            >
              Return to Site
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F5F6FA] flex flex-col">
      {/* Dedicated Admin Header (zero user site UI) */}
      <header className="sticky top-0 z-40 bg-[#0D0F14] text-white border-b border-[#232836]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#4B3AE8] flex items-center justify-center">
              <ShieldCheck className="w-5 h-5 text-white" />
            </div>
            <div>
              <span className="font-extrabold text-sm tracking-tight block leading-tight">
                NeuroReader Admin Console
              </span>
              <span className="text-[11px] text-neutral-400">Isolated Staff Workspace</span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden sm:inline text-xs text-neutral-300 bg-[#1A1E29] border border-[#2A3040] px-3 py-1.5 rounded-full">
              {adminUser?.email}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 py-2 rounded-full bg-[#1E222E] hover:bg-rose-600/90 text-white border border-[#2E3446] transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <AdminBookDashboard />
      </main>
    </div>
  );
}

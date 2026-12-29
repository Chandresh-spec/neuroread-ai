import React, { useState, useEffect } from 'react';
import { authApi } from '../utils/apiClient';
import AdminBookDashboard from './AdminBookDashboard';
import AdminUserDashboard from './AdminUserDashboard';

const ADMIN_FONT = {
  fontFamily: "'Instrument Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
};

export default function AdminPortal() {
  const [status, setStatus] = useState('checking'); // checking | unauthenticated | forbidden | authorized
  const [adminUser, setAdminUser] = useState(null);
  const [section, setSection] = useState('users'); // users | books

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
      <div
        className="min-h-screen bg-[#F5F5F5] text-[#0A0A0A] flex items-center justify-center p-4"
        style={ADMIN_FONT}
      >
        <p className="text-[14px] text-[#5C5C5C]">Verifying administrator session...</p>
      </div>
    );
  }

  if (status === 'unauthenticated') {
    return (
      <div
        className="min-h-screen bg-[#F5F5F5] text-[#0A0A0A] flex flex-col"
        style={ADMIN_FONT}
      >
        <header className="bg-white border-b border-[#DEDEDE]">
          <div className="max-w-[1120px] mx-auto px-6 py-3.5 flex items-baseline gap-2 text-[15px]">
            <span className="font-bold text-[#0A0A0A]">NeuroReader</span>
            <span className="text-[#5C5C5C]">Admin Console</span>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-[400px] bg-white border border-[#DEDEDE] rounded-[10px] p-7 space-y-5">
            <div>
              <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-[#0A0A0A]">
                Sign in
              </h1>
              <p className="text-[14px] text-[#5C5C5C] mt-1">
                Authorized bookstore staff only.
              </p>
            </div>

            {loginError && (
              <div className="p-3 rounded-[6px] bg-white border border-[#0A0A0A] text-[#0A0A0A] text-[13px]">
                {loginError}
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-[13px] text-[#5C5C5C] mb-1.5">
                  Admin email
                </label>
                <input
                  type="email"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@neuroread.app"
                  className="w-full px-3 py-[9px] rounded-[6px] bg-white border border-[#DEDEDE] text-[14px] text-[#0A0A0A] placeholder-[#5C5C5C] hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]"
                />
              </div>
              <div>
                <label className="block text-[13px] text-[#5C5C5C] mb-1.5">
                  Password
                </label>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full px-3 py-[9px] rounded-[6px] bg-white border border-[#DEDEDE] text-[14px] text-[#0A0A0A] placeholder-[#5C5C5C] hover:border-[#5C5C5C] focus:outline-none focus:border-[#0A0A0A]"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-[9px] px-4 rounded-[6px] bg-[#0A0A0A] hover:opacity-85 disabled:opacity-50 text-white text-[14px] font-medium transition-opacity"
              >
                {submitting ? 'Signing in...' : 'Sign in'}
              </button>
            </form>
          </div>
        </main>
      </div>
    );
  }

  if (status === 'forbidden') {
    return (
      <div
        className="min-h-screen bg-[#F5F5F5] text-[#0A0A0A] flex flex-col"
        style={ADMIN_FONT}
      >
        <header className="bg-white border-b border-[#DEDEDE]">
          <div className="max-w-[1120px] mx-auto px-6 py-3.5 flex items-baseline gap-2 text-[15px]">
            <span className="font-bold text-[#0A0A0A]">NeuroReader</span>
            <span className="text-[#5C5C5C]">Admin Console</span>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-[420px] bg-white border border-[#DEDEDE] rounded-[10px] p-7 space-y-4">
            <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-[#0A0A0A]">
              Access denied
            </h1>
            <p className="text-[14px] text-[#5C5C5C]">
              Signed in as <strong className="font-semibold text-[#0A0A0A]">{adminUser?.email}</strong>, which does not have administrator privileges.
            </p>
            <div className="flex items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={handleLogout}
                className="px-4 py-[9px] rounded-[6px] bg-[#0A0A0A] hover:opacity-85 text-white text-[14px] font-medium"
              >
                Sign out
              </button>
              <a
                href="/"
                className="px-4 py-[9px] rounded-[6px] border border-[#DEDEDE] bg-white hover:border-[#0A0A0A] text-[#0A0A0A] text-[14px] font-medium"
              >
                Return to site
              </a>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen bg-[#F5F5F5] text-[#0A0A0A] flex flex-col"
      style={{ fontFamily: "'Instrument Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" }}
    >
      {/* Top Bar */}
      <header className="bg-white border-b border-[#DEDEDE]">
        <div className="max-w-[1120px] mx-auto px-6 py-3.5 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-6 flex-wrap">
            <div className="flex items-baseline gap-2 text-[15px]">
              <span className="font-bold text-[#0A0A0A]">NeuroReader</span>
              <span className="text-[#5C5C5C]">Admin Console</span>
            </div>

            <nav className="flex items-center gap-4 text-[14px]">
              <button
                type="button"
                onClick={() => setSection('users')}
                className={`py-0.5 border-b-2 transition-colors ${
                  section === 'users'
                    ? 'border-[#0A0A0A] text-[#0A0A0A] font-semibold'
                    : 'border-transparent text-[#5C5C5C] hover:text-[#0A0A0A]'
                }`}
              >
                Users &amp; activity
              </button>
              <button
                type="button"
                onClick={() => setSection('books')}
                className={`py-0.5 border-b-2 transition-colors ${
                  section === 'books'
                    ? 'border-[#0A0A0A] text-[#0A0A0A] font-semibold'
                    : 'border-transparent text-[#5C5C5C] hover:text-[#0A0A0A]'
                }`}
              >
                Books
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-4 text-[13px]">
            <span className="text-[#5C5C5C]">{adminUser?.email}</span>
            <button
              type="button"
              onClick={handleLogout}
              className="text-[13px] text-[#0A0A0A] underline underline-offset-[3px] hover:opacity-70 transition-opacity"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1120px] w-full mx-auto px-6 pt-8 pb-16">
        {section === 'users' ? (
          <AdminUserDashboard currentAdminId={adminUser?.id} />
        ) : (
          <AdminBookDashboard />
        )}
      </main>
    </div>
  );
}

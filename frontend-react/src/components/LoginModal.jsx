import React, { useState, useEffect, useRef } from 'react';
import { X, ChevronLeft, Mail, ArrowRight, Loader2, Lock, User, KeyRound } from 'lucide-react';
import { authApi } from '../utils/apiClient';

export default function LoginModal({ isOpen, onClose, onAuthSuccess }) {
  // 'method' | 'otp' | 'email' | 'forgot' | 'reset'
  const [step, setStep] = useState('method');
  const [emailInput, setEmailInput] = useState('');
  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const [secondsLeft, setSecondsLeft] = useState(45);
  const [error, setError] = useState('');
  const [infoNotice, setInfoNotice] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  // Email & password flow state
  const [isRegister, setIsRegister] = useState(false);
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const otpRefs = useRef([]);
  const emailInputRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    setStep('method');
    setEmailInput('');
    setOtp(['', '', '', '', '', '']);
    setSecondsLeft(45);
    setError('');
    setInfoNotice('');
    setIsRegister(false);
    setFullName('');
    setPassword('');
    setIsLoading(false);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || (step !== 'otp' && step !== 'reset') || secondsLeft <= 0) return;
    const timer = setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [isOpen, step, secondsLeft]);

  useEffect(() => {
    if (isOpen && step === 'otp') {
      requestAnimationFrame(() => {
        otpRefs.current[0]?.focus();
      });
    }
  }, [isOpen, step]);

  if (!isOpen) return null;

  const isEmailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput.trim());
  const isOtpComplete = otp.every((d) => d.length === 1);

  // ── Step 1: Quick Email OTP Flow ──────────────────────────────────────────
  const handleStartEmailOtp = async (e) => {
    e?.preventDefault();
    const cleanEmail = emailInput.trim().toLowerCase();
    if (!isEmailValid) {
      setError('Please enter a valid email address.');
      emailInputRef.current?.focus();
      return;
    }
    setError('');
    setIsLoading(true);
    try {
      await authApi.resendOtp({ email: cleanEmail, purpose: 'verification' });
      setOtp(['', '', '', '', '', '']);
      setSecondsLeft(45);
      setStep('otp');
    } catch (err) {
      // If user doesn't exist yet, register a quick account or show message
      try {
        await authApi.register({
          email: cleanEmail,
          password: `NR!_${Math.random().toString(36).slice(2, 10)}A1#`,
          firstName: cleanEmail.split('@')[0],
        });
        setOtp(['', '', '', '', '', '']);
        setSecondsLeft(45);
        setStep('otp');
      } catch (regErr) {
        setError(regErr.message || 'Could not send verification code.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleOtpChange = (index, value) => {
    const digit = value.replace(/\D/g, '').slice(-1);
    const nextOtp = [...otp];
    nextOtp[index] = digit;
    setOtp(nextOtp);
    setError('');

    if (digit && index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index, e) => {
    if (e.key === 'Backspace') {
      if (otp[index]) {
        const nextOtp = [...otp];
        nextOtp[index] = '';
        setOtp(nextOtp);
      } else if (index > 0) {
        otpRefs.current[index - 1]?.focus();
        const nextOtp = [...otp];
        nextOtp[index - 1] = '';
        setOtp(nextOtp);
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      otpRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpPaste = (e) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    const nextOtp = ['', '', '', '', '', ''];
    for (let i = 0; i < pasted.length; i += 1) {
      nextOtp[i] = pasted[i];
    }
    setOtp(nextOtp);
    const nextFocus = Math.min(pasted.length, 5);
    otpRefs.current[nextFocus]?.focus();
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (!isOtpComplete) return;
    const code = otp.join('');
    const cleanEmail = emailInput.trim().toLowerCase();
    setIsLoading(true);
    setError('');

    try {
      const user = await authApi.verifyEmail({ email: cleanEmail, otp: code });
      onAuthSuccess?.({
        method: 'email_otp',
        displayName: user?.full_name || cleanEmail.split('@')[0],
        email: user?.email || cleanEmail,
      });
      onClose();
    } catch (err) {
      setError(err.message || 'Invalid or expired code.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (secondsLeft > 0) return;
    setError('');
    setIsLoading(true);
    try {
      await authApi.resendOtp({ email: emailInput.trim().toLowerCase(), purpose: 'verification' });
      setSecondsLeft(45);
      setInfoNotice('New code sent to your email.');
      setTimeout(() => setInfoNotice(''), 3000);
    } catch (err) {
      setError(err.message || 'Could not resend code.');
    } finally {
      setIsLoading(false);
    }
  };

  // ── Step 2: Email & Password Flow ─────────────────────────────────────────
  const handleEmailPasswordSubmit = async (e) => {
    e.preventDefault();
    const cleanEmail = emailInput.trim().toLowerCase();
    if (!cleanEmail || !password.trim()) {
      setError('Please enter both email and password.');
      return;
    }
    if (isRegister && !fullName.trim()) {
      setError('Please enter your full name.');
      return;
    }

    setError('');
    setIsLoading(true);

    try {
      if (isRegister) {
        const parts = fullName.trim().split(/\s+/);
        const firstName = parts[0] || '';
        const lastName = parts.slice(1).join(' ') || '';
        await authApi.register({
          email: cleanEmail,
          password: password.trim(),
          firstName,
          lastName,
        });
        setOtp(['', '', '', '', '', '']);
        setSecondsLeft(45);
        setStep('otp');
      } else {
        const user = await authApi.login({
          email: cleanEmail,
          password: password.trim(),
        });
        onAuthSuccess?.({
          method: 'email_password',
          displayName: user?.full_name || cleanEmail.split('@')[0],
          email: user?.email || cleanEmail,
        });
        onClose();
      }
    } catch (err) {
      if (err.message && err.message.toLowerCase().includes('verify')) {
        // Unverified account -> move to OTP step automatically
        setOtp(['', '', '', '', '', '']);
        setSecondsLeft(45);
        setStep('otp');
      } else {
        setError(err.message || 'Authentication failed. Please check your credentials.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleOAuthLogin = (provider) => {
    if (provider === 'google') {
      window.location.href = '/api/auth/v1/google/login';
      return;
    }
    // Apple preview fallback
    onAuthSuccess?.({
      method: 'apple',
      displayName: 'Alex Morgan',
      email: 'alex.morgan@icloud.com',
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={step === 'otp' ? 'Verify your Email' : 'Get Started'}
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-[420px] bg-white rounded-2xl shadow-2xl overflow-hidden flex flex-col justify-between min-h-[500px]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ── METHOD VIEW (Home of LoginModal) ─────────────────────────────── */}
        {step === 'method' && (
          <div className="p-6 sm:p-7 flex-1 flex flex-col justify-between">
            <div>
              <div className="relative flex items-center justify-center mb-7">
                <h2 className="text-[17px] font-bold text-[#141416] tracking-tight">
                  Get Started
                </h2>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close login modal"
                  className="absolute right-0 w-9 h-9 rounded-full flex items-center justify-center text-[#52525B] hover:text-[#141416] hover:bg-[#F4F4F5] transition-colors"
                >
                  <X className="w-5 h-5 stroke-[1.75]" />
                </button>
              </div>

              {/* OAuth & Email Action Stack */}
              <div className="space-y-3.5">
                {/* Google OAuth Button */}
                <button
                  type="button"
                  onClick={() => handleOAuthLogin('google')}
                  className="relative w-full h-11 rounded-md border border-[#D4D4D8] hover:border-[#A1A1AA] hover:bg-[#FAFAFA] bg-white flex items-center justify-center px-4 text-sm font-medium text-[#27272A] transition-colors cursor-pointer"
                >
                  <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] absolute left-4" aria-hidden="true">
                    <path fill="#4285F4" d="M23.745 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-8.97z" />
                    <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z" />
                    <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z" />
                    <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z" />
                  </svg>
                  <span>Continue with Google</span>
                </button>

                {/* Continue with Email & Password */}
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setStep('email');
                  }}
                  className="relative w-full h-11 rounded-md border border-[#D4D4D8] hover:border-[#A1A1AA] hover:bg-[#FAFAFA] bg-white flex items-center justify-center px-4 text-sm font-medium text-[#27272A] transition-colors cursor-pointer"
                >
                  <Lock className="w-[18px] h-[18px] text-[#52525B] absolute left-4 stroke-[1.75]" />
                  <span>Continue with Password</span>
                </button>

                {/* Apple */}
                <button
                  type="button"
                  onClick={() => handleOAuthLogin('apple')}
                  className="relative w-full h-11 rounded-md border border-[#D4D4D8] hover:border-[#A1A1AA] hover:bg-[#FAFAFA] bg-white flex items-center justify-center px-4 text-sm font-medium text-[#27272A] transition-colors cursor-pointer"
                >
                  <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] absolute left-4 fill-[#141416]" aria-hidden="true">
                    <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
                  </svg>
                  <span>Continue with Apple</span>
                </button>
              </div>

              {/* OR Divider */}
              <div className="my-6 text-center">
                <span className="text-xs font-medium text-[#71717A] tracking-wider">OR</span>
              </div>

              {/* Underline Email Input Row (Replacing mobile number) */}
              <form onSubmit={handleStartEmailOtp} className="space-y-4">
                <div className="flex items-center gap-2.5 border-b border-[#D4D4D8] focus-within:border-[#4B3AE8] transition-colors py-1.5">
                  <Mail className="w-4 h-4 text-[#71717A] flex-shrink-0" />
                  <input
                    ref={emailInputRef}
                    type="email"
                    value={emailInput}
                    onChange={(e) => {
                      setEmailInput(e.target.value);
                      setError('');
                    }}
                    placeholder="Continue with email address"
                    aria-label="Email address"
                    className="flex-1 min-w-0 py-1 text-sm text-[#141416] placeholder-[#71717A] focus:outline-none bg-transparent"
                  />
                </div>

                {error && <p className="text-xs text-rose-600">{error}</p>}

                {emailInput.trim().length > 0 && (
                  <button
                    type="submit"
                    disabled={isLoading}
                    className={`w-full py-2.5 rounded-lg text-sm font-semibold transition-all flex items-center justify-center gap-2 ${
                      isEmailValid
                        ? 'bg-[#4B3AE8] hover:bg-[#3826C7] text-white shadow-xs'
                        : 'bg-[#EBE9FC] text-white cursor-not-allowed'
                    }`}
                  >
                    {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Continue with Code</span>}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}
              </form>
            </div>

            <p className="mt-8 text-[11px] text-[#71717A] text-center leading-relaxed">
              By continuing, you agree to our{' '}
              <button type="button" onClick={() => alert('NeuroRead Terms')} className="underline hover:text-[#141416]">
                Terms &amp; Conditions
              </button>{' '}
              and{' '}
              <button type="button" onClick={() => alert('NeuroRead Privacy Policy')} className="underline hover:text-[#141416]">
                Privacy Policy
              </button>
            </p>
          </div>
        )}

        {/* ── OTP VERIFICATION VIEW ───────────────────────────────────────── */}
        {step === 'otp' && (
          <form onSubmit={handleVerifyOtp} className="p-6 sm:p-7 flex-1 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between -mx-2 mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setStep('method');
                  }}
                  aria-label="Back"
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[#141416] hover:bg-[#F4F4F5] transition-colors"
                >
                  <ChevronLeft className="w-5 h-5 stroke-[1.9]" />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close"
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[#71717A] hover:text-[#141416] hover:bg-[#F4F4F5] transition-colors"
                >
                  <X className="w-5 h-5 stroke-[1.75]" />
                </button>
              </div>

              <h2 className="text-xl sm:text-[22px] font-bold text-[#141416] tracking-tight">
                Verify your Email
              </h2>
              <p className="text-[13px] text-[#52525B] mt-1.5 leading-relaxed">
                Enter the 6-digit verification code sent to <span className="font-semibold text-[#141416]">{emailInput}</span>
              </p>

              {/* 6-Digit OTP Boxes */}
              <div className="flex items-center justify-between gap-2 sm:gap-2.5 mt-8 mb-4" onPaste={handleOtpPaste}>
                {otp.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => (otpRefs.current[idx] = el)}
                    type="text"
                    inputMode="numeric"
                    maxLength={1}
                    value={digit}
                    onChange={(e) => handleOtpChange(idx, e.target.value)}
                    onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                    aria-label={`Digit ${idx + 1}`}
                    className={`w-11 h-12 sm:w-12 sm:h-13 text-center text-lg sm:text-xl font-bold rounded-xl border transition-all focus:outline-none ${
                      digit
                        ? 'border-[#4B3AE8] text-[#141416] bg-[#F9F8FF]'
                        : 'border-[#E4E4E7] text-[#141416] bg-white focus:border-[#4B3AE8] focus:ring-2 focus:ring-[#4B3AE8]/15'
                    }`}
                  />
                ))}
              </div>

              {error && <p className="text-xs text-rose-600 mt-2">{error}</p>}
              {infoNotice && <p className="text-xs text-emerald-600 mt-2">{infoNotice}</p>}

              {/* Resend Timer */}
              <div className="mt-5 text-center">
                {secondsLeft > 0 ? (
                  <p className="text-xs text-[#71717A]">
                    Resend code in <span className="font-semibold text-[#141416]">{secondsLeft}s</span>
                  </p>
                ) : (
                  <button
                    type="button"
                    onClick={handleResendOtp}
                    disabled={isLoading}
                    className="text-xs font-semibold text-[#4B3AE8] hover:text-[#3826C7] transition-colors"
                  >
                    Resend verification code
                  </button>
                )}
              </div>
            </div>

            <button
              type="submit"
              disabled={!isOtpComplete || isLoading}
              className={`w-full py-3 rounded-xl text-sm font-semibold transition-all flex items-center justify-center gap-2 ${
                isOtpComplete && !isLoading
                  ? 'bg-[#4B3AE8] hover:bg-[#3826C7] text-white shadow-xs'
                  : 'bg-[#EBE9FC] text-white cursor-not-allowed'
              }`}
            >
              {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Verify &amp; Continue</span>
            </button>
          </form>
        )}

        {/* ── EMAIL & PASSWORD VIEW ───────────────────────────────────────── */}
        {step === 'email' && (
          <form onSubmit={handleEmailPasswordSubmit} className="p-6 sm:p-7 flex-1 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between -mx-2 mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setStep('method');
                  }}
                  aria-label="Back"
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[#141416] hover:bg-[#F4F4F5] transition-colors"
                >
                  <ChevronLeft className="w-5 h-5 stroke-[1.9]" />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close"
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[#71717A] hover:text-[#141416] hover:bg-[#F4F4F5] transition-colors"
                >
                  <X className="w-5 h-5 stroke-[1.75]" />
                </button>
              </div>

              <h2 className="text-xl sm:text-[22px] font-bold text-[#141416] tracking-tight">
                {isRegister ? 'Create an account' : 'Sign in with password'}
              </h2>
              <p className="text-[13px] text-[#52525B] mt-1">
                {isRegister ? 'Join NeuroReader for accessible reading.' : 'Enter your credentials to continue.'}
              </p>

              <div className="space-y-4 mt-6">
                {isRegister && (
                  <div>
                    <label className="block text-xs font-semibold text-[#52525B] mb-1">Full Name</label>
                    <div className="relative">
                      <input
                        type="text"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Alex Morgan"
                        className="w-full h-11 px-3.5 pl-10 text-sm border border-[#D4D4D8] rounded-xl focus:outline-none focus:border-[#4B3AE8] focus:ring-2 focus:ring-[#4B3AE8]/15"
                      />
                      <User className="w-4 h-4 text-[#71717A] absolute left-3.5 top-3.5" />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-[#52525B] mb-1">Email</label>
                  <div className="relative">
                    <input
                      type="email"
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="alex.morgan@example.com"
                      className="w-full h-11 px-3.5 pl-10 text-sm border border-[#D4D4D8] rounded-xl focus:outline-none focus:border-[#4B3AE8] focus:ring-2 focus:ring-[#4B3AE8]/15"
                    />
                    <Mail className="w-4 h-4 text-[#71717A] absolute left-3.5 top-3.5" />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-[#52525B]">Password</label>
                    {!isRegister && (
                      <button
                        type="button"
                        onClick={() => {
                          setError('');
                          setStep('forgot');
                        }}
                        className="text-xs font-semibold text-[#4B3AE8] hover:underline"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full h-11 px-3.5 pl-10 text-sm border border-[#D4D4D8] rounded-xl focus:outline-none focus:border-[#4B3AE8] focus:ring-2 focus:ring-[#4B3AE8]/15"
                    />
                    <Lock className="w-4 h-4 text-[#71717A] absolute left-3.5 top-3.5" />
                  </div>
                </div>
              </div>

              {error && <p className="text-xs text-rose-600 mt-3">{error}</p>}

              <div className="mt-5 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setIsRegister(!isRegister);
                    setError('');
                  }}
                  className="text-xs text-[#52525B] hover:text-[#141416]"
                >
                  {isRegister ? (
                    <>Already have an account? <span className="font-semibold text-[#4B3AE8]">Sign in</span></>
                  ) : (
                    <>Don't have an account? <span className="font-semibold text-[#4B3AE8]">Sign up</span></>
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-3 rounded-xl bg-[#4B3AE8] hover:bg-[#3826C7] text-white text-sm font-semibold transition-all shadow-xs flex items-center justify-center gap-2"
            >
              {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{isRegister ? 'Create Account' : 'Sign In'}</span>
            </button>
          </form>
        )}

        {/* ── FORGOT PASSWORD VIEW ────────────────────────────────────────── */}
        {step === 'forgot' && (
          <div className="p-6 sm:p-7 flex-1 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between -mx-2 mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setStep('email');
                  }}
                  aria-label="Back"
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[#141416] hover:bg-[#F4F4F5] transition-colors"
                >
                  <ChevronLeft className="w-5 h-5 stroke-[1.9]" />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close"
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[#71717A] hover:text-[#141416] hover:bg-[#F4F4F5] transition-colors"
                >
                  <X className="w-5 h-5 stroke-[1.75]" />
                </button>
              </div>

              <h2 className="text-xl font-bold text-[#141416]">Reset your password</h2>
              <p className="text-xs text-[#52525B] mt-1.5 leading-relaxed">
                Enter your account email and we'll send a 6-digit reset code.
              </p>

              <div className="mt-6">
                <label className="block text-xs font-semibold text-[#52525B] mb-1">Email</label>
                <input
                  type="email"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="alex.morgan@example.com"
                  className="w-full h-11 px-3.5 text-sm border border-[#D4D4D8] rounded-xl focus:border-[#4B3AE8] focus:outline-none"
                />
              </div>

              {error && <p className="text-xs text-rose-600 mt-2">{error}</p>}
            </div>

            <button
              type="button"
              disabled={isLoading || !isEmailValid}
              onClick={async () => {
                setIsLoading(true);
                setError('');
                try {
                  await authApi.forgotPassword(emailInput.trim().toLowerCase());
                  setOtp(['', '', '', '', '', '']);
                  setSecondsLeft(45);
                  setStep('reset');
                } catch (err) {
                  setError(err.message || 'Could not send reset code.');
                } finally {
                  setIsLoading(false);
                }
              }}
              className="w-full py-3 rounded-xl bg-[#4B3AE8] hover:bg-[#3826C7] text-white text-sm font-semibold transition-all flex items-center justify-center gap-2 disabled:opacity-40"
            >
              {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Send Reset Code</span>
            </button>
          </div>
        )}

        {/* ── RESET CODE & NEW PASSWORD VIEW ──────────────────────────────── */}
        {step === 'reset' && (
          <div className="p-6 sm:p-7 flex-1 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between -mx-2 mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setStep('forgot');
                  }}
                  aria-label="Back"
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[#141416] hover:bg-[#F4F4F5] transition-colors"
                >
                  <ChevronLeft className="w-5 h-5 stroke-[1.9]" />
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close"
                  className="w-9 h-9 rounded-full flex items-center justify-center text-[#71717A] hover:text-[#141416] hover:bg-[#F4F4F5] transition-colors"
                >
                  <X className="w-5 h-5 stroke-[1.75]" />
                </button>
              </div>

              <h2 className="text-xl font-bold text-[#141416]">Set New Password</h2>
              <p className="text-xs text-[#52525B] mt-1.5">
                Enter code sent to {emailInput} and your new password.
              </p>

              <div className="space-y-4 mt-6">
                <div className="flex items-center justify-between gap-2" onPaste={handleOtpPaste}>
                  {otp.map((digit, idx) => (
                    <input
                      key={idx}
                      ref={(el) => (otpRefs.current[idx] = el)}
                      type="text"
                      inputMode="numeric"
                      maxLength={1}
                      value={digit}
                      onChange={(e) => handleOtpChange(idx, e.target.value)}
                      onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                      className="w-10 h-11 text-center font-bold border rounded-lg border-[#D4D4D8] focus:border-[#4B3AE8] focus:outline-none"
                    />
                  ))}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#52525B] mb-1">New Password</label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 8 characters"
                    className="w-full h-11 px-3.5 text-sm border border-[#D4D4D8] rounded-xl focus:border-[#4B3AE8] focus:outline-none"
                  />
                </div>
              </div>

              {error && <p className="text-xs text-rose-600 mt-2">{error}</p>}
            </div>

            <button
              type="button"
              disabled={isLoading || !isOtpComplete || newPassword.length < 8}
              onClick={async () => {
                setIsLoading(true);
                setError('');
                try {
                  const verified = await authApi.verifyResetOtp({
                    email: emailInput.trim().toLowerCase(),
                    otp: otp.join(''),
                  });
                  await authApi.resetPassword({
                    resetToken: verified.reset_token,
                    newPassword: newPassword.trim(),
                  });
                  setStep('email');
                  setIsRegister(false);
                  setPassword('');
                  setError('');
                } catch (err) {
                  setError(err.message || 'Could not reset password.');
                } finally {
                  setIsLoading(false);
                }
              }}
              className="w-full py-3 rounded-xl bg-[#4B3AE8] hover:bg-[#3826C7] text-white text-sm font-semibold transition-all flex items-center justify-center gap-2 disabled:opacity-40"
            >
              {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Save New Password</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

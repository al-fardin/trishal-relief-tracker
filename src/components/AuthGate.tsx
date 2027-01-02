import React, { useState } from 'react';
import { ArrowRight, Eye, EyeOff, KeyRound, Lock, Mail, MapPin, ShieldCheck, User } from 'lucide-react';
import { api, setAuthToken } from '../lib/api';
import { useI18n } from '../lib/i18n';
import type { AuthUser, FieldSession } from '../types';

interface Props {
  onAuthenticated: (user: AuthUser, activeSession: FieldSession | null) => void;
}

type Mode = 'login' | 'register' | 'forgot';

export function AuthGate({ onAuthenticated }: Props) {
  const { t } = useI18n();
  const [mode, setMode] = useState<Mode>('login');

  // Sign In state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);

  // Create Account state
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirm, setRegConfirm] = useState('');
  const [regRecovery, setRegRecovery] = useState('');

  // Forgot / Reset Password state
  const [forgotStep, setForgotStep] = useState<1 | 2>(1);
  const [forgotEmail, setForgotEmail] = useState('');
  const [resetMethod, setResetMethod] = useState<'code' | 'recovery'>('code');
  const [resetCode, setResetCode] = useState('');
  const [resetRecovery, setResetRecovery] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setNotice(null);
    if (next === 'forgot') setForgotStep(1);
  };

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await api.login(email.trim(), password);
      setAuthToken(res.token);
      onAuthenticated(res.user, res.activeSession);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (regPassword !== regConfirm) {
      setError(t('পাসওয়ার্ড দুটি মেলেনি।', 'Passwords do not match.'));
      return;
    }
    setBusy(true);
    try {
      const res = await api.register({
        name: regName.trim(),
        email: regEmail.trim(),
        password: regPassword,
        recovery_answer: regRecovery.trim()
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.activeSession);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleForgotRequest(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await api.forgotPassword(forgotEmail.trim());
      setNotice(t(res.message_bn, res.message_en));
      if (res.has_recovery && !res.email_sent) setResetMethod('recovery');
      else setResetMethod('code');
      setForgotStep(2);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleResetSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await api.resetPassword({
        email: forgotEmail.trim(),
        code: resetMethod === 'code' ? resetCode.trim() : undefined,
        recovery_answer: resetMethod === 'recovery' ? resetRecovery.trim() : undefined,
        new_password: newPassword
      });
      setEmail(forgotEmail.trim());
      setPassword('');
      setResetCode('');
      setResetRecovery('');
      setNewPassword('');
      setMode('login');
      setNotice(t(res.message_bn, res.message_en));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-[calc(100vh-76px)] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-[400px]">
        {/* Editorial Minimalist Header */}
        <div className="mb-7 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#14161F] text-[#E9B424] shadow-sm">
            <MapPin className="h-5 w-5" strokeWidth={2} />
          </div>
          <h1 className="text-[24px] font-bold tracking-tight text-[#14161F] leading-snug">
            {t('ত্রিশাল সহায়তা জরিপ', 'Trishal Field Survey')}
          </h1>
          <p className="mt-1 text-[13px] text-[#6E7280]">
            {mode === 'login'
              ? t('আপনার অনুমোদিত ইমেইল ও পাসওয়ার্ড দিয়ে প্রবেশ করুন', 'Sign in with your authorized email & password')
              : mode === 'register'
              ? t('নতুন অ্যাকাউন্ট তৈরি করুন', 'Create your personal account')
              : t('পাসওয়ার্ড পুনরুদ্ধার করুন', 'Recover access to your account')}
          </p>
        </div>

        {/* Clean Elevated Paper Card */}
        <div className="soft-card p-6 sm:p-7">
          {mode !== 'forgot' && (
            <div className="grid grid-cols-2 rounded-full bg-[#F4F3EF] p-1 mb-6 border border-[#14161F]/[0.05]">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`rounded-full py-2 text-[13px] font-semibold transition ${
                  mode === 'login' ? 'bg-[#14161F] text-white shadow-sm' : 'text-[#6E7280] hover:text-[#14161F]'
                }`}
              >
                {t('লগইন', 'Sign In')}
              </button>
              <button
                type="button"
                onClick={() => switchMode('register')}
                className={`rounded-full py-2 text-[13px] font-semibold transition ${
                  mode === 'register' ? 'bg-[#14161F] text-white shadow-sm' : 'text-[#6E7280] hover:text-[#14161F]'
                }`}
              >
                {t('অ্যাকাউন্ট তৈরি', 'Create Account')}
              </button>
            </div>
          )}

          {error && (
            <div className="mb-4 rounded-2xl bg-[#FDF2F2] border border-[#C93B3B]/20 px-3.5 py-2.5 text-[12.5px] font-medium text-[#B42318]">
              {error}
            </div>
          )}

          {notice && (
            <div className="mb-4 rounded-2xl bg-[#F0F9F4] border border-[#1F7A54]/20 px-3.5 py-2.5 text-[12.5px] font-medium text-[#1F7A54]">
              {notice}
            </div>
          )}

          {/* SIGN IN FORM */}
          {mode === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-[12px] font-medium text-[#4A4D5A] mb-1.5">
                  {t('ইমেইল ঠিকানা', 'Email Address')}
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#8E92A0]" />
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="soft-input w-full pl-10 pr-3.5 py-2.5 text-[13.5px]"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[12px] font-medium text-[#4A4D5A]">{t('পাসওয়ার্ড', 'Password')}</label>
                  <button
                    type="button"
                    onClick={() => {
                      setForgotEmail(email);
                      switchMode('forgot');
                    }}
                    className="text-[11.5px] font-medium text-[#6E7280] hover:text-[#14161F] transition"
                  >
                    {t('পাসওয়ার্ড ভুলে গেছেন?', 'Forgot password?')}
                  </button>
                </div>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#8E92A0]" />
                  <input
                    type={showPass ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="soft-input w-full pl-10 pr-10 py-2.5 text-[13.5px]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#8E92A0] hover:text-[#14161F]"
                    aria-label="Toggle password"
                  >
                    {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="btn-ink-pill w-full py-3 mt-1 text-[13.5px] flex items-center justify-center gap-2"
              >
                {busy ? t('যাচাই হচ্ছে...', 'Signing in...') : t('প্রবেশ করুন', 'Continue')}
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          )}

          {/* CREATE ACCOUNT FORM */}
          {mode === 'register' && (
            <form onSubmit={handleRegister} className="space-y-3.5">
              <div>
                <label className="block text-[12px] font-medium text-[#4A4D5A] mb-1">
                  {t('পূর্ণ নাম', 'Full Name')}
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#8E92A0]" />
                  <input
                    type="text"
                    required
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    placeholder={t('আপনার নাম লিখুন', 'Your full name')}
                    className="soft-input w-full pl-10 pr-3.5 py-2.5 text-[13.5px]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-[#4A4D5A] mb-1">
                  {t('ইমেইল ঠিকানা', 'Email Address')}
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#8E92A0]" />
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="soft-input w-full pl-10 pr-3.5 py-2.5 text-[13.5px]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[12px] font-medium text-[#4A4D5A] mb-1">
                    {t('পাসওয়ার্ড (৬+)', 'Password (6+)')}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="••••••"
                    className="soft-input w-full px-3.5 py-2.5 text-[13px]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#4A4D5A] mb-1">
                    {t('পুনরায় পাসওয়ার্ড', 'Confirm')}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={regConfirm}
                    onChange={(e) => setRegConfirm(e.target.value)}
                    placeholder="••••••"
                    className="soft-input w-full px-3.5 py-2.5 text-[13px]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-medium text-[#4A4D5A] mb-1">
                  {t('গোপন রিকভারি শব্দ (পাসওয়ার্ড ভুলে গেলে)', 'Recovery Word (for password reset)')}
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#8E92A0]" />
                  <input
                    type="text"
                    value={regRecovery}
                    onChange={(e) => setRegRecovery(e.target.value)}
                    placeholder={t('যেমন: প্রিয় গ্রাম বা ৪ ডিজিট কোড', 'e.g. hometown or secret code')}
                    className="soft-input w-full pl-10 pr-3.5 py-2.5 text-[13px]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="btn-ink-pill w-full py-3 mt-1 text-[13.5px] flex items-center justify-center gap-2"
              >
                {busy ? t('অ্যাকাউন্ট তৈরি হচ্ছে...', 'Creating account...') : t('অ্যাকাউন্ট তৈরি করুন', 'Create Account')}
                <ArrowRight className="h-4 w-4" />
              </button>

              <p className="text-center text-[11.5px] text-[#6E7280] pt-1 leading-relaxed">
                {t(
                  'আপনার ইমেইল আগে বা পরে অনুমোদিত হলে স্বয়ংক্রিয়ভাবে নির্ধারিত প্যানেল চালু হবে।',
                  'Your workspace opens automatically as soon as your email is authorized.'
                )}
              </p>
            </form>
          )}

          {/* FORGOT / RESET PASSWORD FLOW */}
          {mode === 'forgot' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-[#14161F]/[0.06]">
                <div className="flex items-center gap-2 text-[14px] font-bold text-[#14161F]">
                  <ShieldCheck className="h-4 w-4 text-[#14161F]" />
                  {t('পাসওয়ার্ড রিসেট', 'Reset Password')}
                </div>
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="text-[12px] font-medium text-[#6E7280] hover:text-[#14161F]"
                >
                  {t('লগইনে ফিরুন', 'Back to sign in')}
                </button>
              </div>

              {forgotStep === 1 ? (
                <form onSubmit={handleForgotRequest} className="space-y-4">
                  <div>
                    <label className="block text-[12px] font-medium text-[#4A4D5A] mb-1.5">
                      {t('নিবন্ধিত ইমেইল ঠিকানা', 'Registered Email')}
                    </label>
                    <input
                      type="email"
                      required
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      placeholder="name@example.com"
                      className="soft-input w-full px-3.5 py-2.5 text-[13.5px]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="btn-ink-pill w-full py-3 text-[13.5px]"
                  >
                    {busy ? t('অপেক্ষা করুন...', 'Sending...') : t('রিসেট অনুরোধ পাঠান', 'Continue')}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleResetSubmit} className="space-y-3.5">
                  <div className="grid grid-cols-2 rounded-full bg-[#F4F3EF] p-1 border border-[#14161F]/[0.05]">
                    <button
                      type="button"
                      onClick={() => setResetMethod('code')}
                      className={`rounded-full py-1.5 text-[12px] font-semibold transition ${
                        resetMethod === 'code' ? 'bg-[#14161F] text-white' : 'text-[#6E7280]'
                      }`}
                    >
                      {t('৬ ডিজিট কোড', '6-Digit Code')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setResetMethod('recovery')}
                      className={`rounded-full py-1.5 text-[12px] font-semibold transition ${
                        resetMethod === 'recovery' ? 'bg-[#14161F] text-white' : 'text-[#6E7280]'
                      }`}
                    >
                      {t('রিকভারি শব্দ', 'Recovery Word')}
                    </button>
                  </div>

                  {resetMethod === 'code' ? (
                    <div>
                      <label className="block text-[12px] font-medium text-[#4A4D5A] mb-1">
                        {t('রিসেট কোড', '6-Digit Reset Code')}
                      </label>
                      <input
                        type="text"
                        required
                        value={resetCode}
                        onChange={(e) => setResetCode(e.target.value)}
                        placeholder="123456"
                        className="soft-input font-num w-full px-3.5 py-2.5 text-[14px] tracking-widest"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[12px] font-medium text-[#4A4D5A] mb-1">
                        {t('আপনার গোপন রিকভারি শব্দ', 'Your Secret Recovery Word')}
                      </label>
                      <input
                        type="text"
                        required
                        value={resetRecovery}
                        onChange={(e) => setResetRecovery(e.target.value)}
                        placeholder={t('অ্যাকাউন্ট খোলার সময় দেওয়া শব্দ', 'Word set during registration')}
                        className="soft-input w-full px-3.5 py-2.5 text-[13.5px]"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-[12px] font-medium text-[#4A4D5A] mb-1">
                      {t('নতুন পাসওয়ার্ড (কমপক্ষে ৬ অক্ষর)', 'New Password (min 6 chars)')}
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="••••••"
                      className="soft-input w-full px-3.5 py-2.5 text-[13.5px]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="btn-ink-pill w-full py-3 text-[13.5px]"
                  >
                    {busy ? t('আপডেট হচ্ছে...', 'Updating...') : t('নতুন পাসওয়ার্ড সেট করুন', 'Set New Password')}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

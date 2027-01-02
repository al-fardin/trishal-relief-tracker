import { ArrowRight, MapPin, ShieldCheck, UserCheck } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { useLang } from '../lib/i18n';
import type { Area, FieldSession, Worker } from '../types';

interface AuthGateProps {
  onAuthenticated: (user: Worker, activeSession: FieldSession | null, token: string) => void;
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const { t, areaName, wardLabel } = useLang();
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [areas, setAreas] = useState<Area[]>([]);

  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');

  const [regRole, setRegRole] = useState<'worker' | 'admin'>('worker');
  const [regName, setRegName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regPin, setRegPin] = useState('');
  const [regAreaId, setRegAreaId] = useState('trishal-pourashava');
  const [regWard, setRegWard] = useState(1);
  const [regInviteCode, setRegInviteCode] = useState('');
  const [regReason, setRegReason] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pendingNotice, setPendingNotice] = useState('');

  useEffect(() => {
    api.getAreas().then((r) => setAreas(r.areas)).catch(() => {});
  }, []);

  const selectedArea = useMemo(() => areas.find((a) => a.id === regAreaId) || null, [areas, regAreaId]);
  const wardsList = useMemo(
    () => Array.from({ length: selectedArea?.wards || 9 }, (_, i) => i + 1),
    [selectedArea]
  );

  const handleLogin = async (e?: React.FormEvent, overridePhone?: string, overridePin?: string) => {
    e?.preventDefault();
    setError('');
    setPendingNotice('');
    setBusy(true);
    try {
      const res = await api.login(overridePhone ?? phone, overridePin ?? pin);
      onAuthenticated(res.user, res.activeSession, res.token);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setPendingNotice('');
    setBusy(true);
    try {
      const res = await api.register({
        name: regName,
        phone: regPhone,
        pin: regPin,
        role: regRole,
        assigned_area_id: regAreaId,
        assigned_ward_no: regWard,
        invite_code: regRole === 'admin' ? regInviteCode : undefined,
        request_note: regRole === 'admin' ? regReason : undefined
      });
      if (res.status === 'pending') {
        setPendingNotice(
          t(
            res.message_bn || 'অ্যাডমিন অনুমোদনের অনুরোধ পাঠানো হয়েছে।',
            res.message_en || 'Admin permission request sent.'
          )
        );
        setRegName('');
        setRegPhone('');
        setRegPin('');
        setRegReason('');
        setRegInviteCode('');
      } else if (res.user && res.token) {
        onAuthenticated(res.user, res.activeSession || null, res.token);
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 pt-6 pb-16">
      <div className="soft-card p-6 sm:p-7 space-y-6">
        {/* Clean Editorial Light Hero Header (matching reference left screen) */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-extrabold text-[#1C1C2B] leading-tight">
              {tab === 'login' ? t('স্বাগতম', 'Welcome Back') : t('নতুন অ্যাকাউন্ট', 'Create Account')}
            </h2>
            <p className="text-xs text-[#8A8D9F] mt-1">
              {t('ত্রিশাল উপজেলা ফিল্ড জরিপ ও যাচাই সিস্টেম', 'Trishal Upazila Field Survey & Verification')}
            </p>
          </div>
          <div className="relative flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFD52E] text-[#1C1C2B] shrink-0">
            <MapPin className="h-6 w-6" />
          </div>
        </div>

        {/* Soft Pill Tabs */}
        <div className="grid grid-cols-2 rounded-full bg-[#EEF0F5] p-1">
          <button
            type="button"
            onClick={() => {
              setTab('login');
              setError('');
              setPendingNotice('');
            }}
            className={`rounded-full py-2.5 text-xs font-bold transition ${
              tab === 'login' ? 'bg-[#1C1C2B] text-white shadow' : 'text-[#8A8D9F] hover:text-[#1C1C2B]'
            }`}
          >
            {t('লগইন', 'Login')}
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('register');
              setError('');
              setPendingNotice('');
            }}
            className={`rounded-full py-2.5 text-xs font-bold transition ${
              tab === 'register' ? 'bg-[#1C1C2B] text-white shadow' : 'text-[#8A8D9F] hover:text-[#1C1C2B]'
            }`}
          >
            {t('অ্যাকাউন্ট তৈরি', 'Register')}
          </button>
        </div>

        {error && (
          <div className="rounded-2xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-medium text-red-700">
            {error}
          </div>
        )}
        {pendingNotice && (
          <div className="rounded-2xl bg-[#FFF9DB] border border-[#FFD52E] px-3.5 py-3 text-xs font-medium text-[#1C1C2B] leading-relaxed">
            {pendingNotice}
          </div>
        )}

        {/* LOGIN */}
        {tab === 'login' && (
          <form onSubmit={handleLogin} className="space-y-3.5 text-xs">
            <input
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder={t('মোবাইল নম্বর', 'Phone Number')}
              className="soft-input w-full px-4 py-3 text-sm font-num"
            />
            <input
              required
              type="password"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder={t('পিন নম্বর', 'PIN')}
              className="soft-input w-full px-4 py-3 text-sm font-num"
            />

            <button
              type="submit"
              disabled={busy}
              className="w-full btn-ink-pill py-3.5 text-sm flex items-center justify-center gap-2"
            >
              {busy ? t('যাচাই হচ্ছে...', 'Signing in...') : t('লগইন করুন', 'Sign In')}{' '}
              <ArrowRight className="h-4 w-4 text-[#FFD52E]" />
            </button>

            <div className="pt-2 space-y-2">
              <div className="text-[11px] font-semibold text-[#8A8D9F]">{t('দ্রুত ডেমো প্রবেশ', 'Quick Demo Access')}</div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => handleLogin(undefined, '01700000000', '1234')}
                  className="flex items-center gap-2.5 rounded-2xl bg-[#F4F6FA] p-3 text-left hover:bg-[#1C1C2B] hover:text-white group transition"
                >
                  <div className="ink-icon-tile h-9 w-9 shrink-0 group-hover:bg-[#FFD52E] group-hover:text-[#1C1C2B]">
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold">{t('অ্যাডমিন', 'Admin')}</div>
                    <div className="font-num text-[10px] text-[#8A8D9F] group-hover:text-white/70">01700000000</div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleLogin(undefined, '01711000001', '1234')}
                  className="flex items-center gap-2.5 rounded-2xl bg-[#F4F6FA] p-3 text-left hover:bg-[#1C1C2B] hover:text-white group transition"
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FFD52E] text-[#1C1C2B]">
                    <UserCheck className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold">{t('সাধারণ কর্মী', 'Worker')}</div>
                    <div className="font-num text-[10px] text-[#8A8D9F] group-hover:text-white/70">01711000001</div>
                  </div>
                </button>
              </div>
            </div>
          </form>
        )}

        {/* REGISTER */}
        {tab === 'register' && (
          <form onSubmit={handleRegister} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setRegRole('worker')}
                className={`rounded-2xl p-3 text-left transition border-2 ${
                  regRole === 'worker'
                    ? 'border-[#1C1C2B] bg-[#FFFCE6]'
                    : 'border-transparent bg-[#F4F6FA] text-[#8A8D9F]'
                }`}
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#FFD52E] text-[#1C1C2B] mb-1.5">
                  <UserCheck className="h-4 w-4" />
                </div>
                <div className="font-bold text-[#1C1C2B]">{t('সাধারণ কর্মী', 'Normal User')}</div>
                <div className="text-[10px] text-[#8A8D9F]">{t('সরাসরি ডাটা এন্ট্রি', 'Instant entry')}</div>
              </button>

              <button
                type="button"
                onClick={() => setRegRole('admin')}
                className={`rounded-2xl p-3 text-left transition border-2 ${
                  regRole === 'admin'
                    ? 'border-[#1C1C2B] bg-[#1C1C2B] text-white'
                    : 'border-transparent bg-[#F4F6FA] text-[#8A8D9F]'
                }`}
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/15 text-[#FFD52E] mb-1.5">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <div className={`font-bold ${regRole === 'admin' ? 'text-white' : 'text-[#1C1C2B]'}`}>
                  {t('অ্যাডমিন', 'Admin')}
                </div>
                <div className={`text-[10px] ${regRole === 'admin' ? 'text-white/70' : 'text-[#8A8D9F]'}`}>
                  {t('অনুমোদন সাপেক্ষে', 'Approval req.')}
                </div>
              </button>
            </div>

            <input
              required
              value={regName}
              onChange={(e) => setRegName(e.target.value)}
              placeholder={t('পূর্ণ নাম *', 'Full Name *')}
              className="soft-input w-full px-4 py-2.5 text-sm"
            />

            <div className="grid grid-cols-2 gap-2">
              <input
                required
                value={regPhone}
                onChange={(e) => setRegPhone(e.target.value)}
                placeholder={t('মোবাইল *', 'Phone *')}
                className="soft-input px-3.5 py-2.5 font-num"
              />
              <input
                required
                type="password"
                minLength={4}
                value={regPin}
                onChange={(e) => setRegPin(e.target.value)}
                placeholder={t('পিন (৪+) *', 'PIN (4+) *')}
                className="soft-input px-3.5 py-2.5 font-num"
              />
            </div>

            {regRole === 'worker' && (
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={regAreaId}
                  onChange={(e) => {
                    setRegAreaId(e.target.value);
                    setRegWard(1);
                  }}
                  className="soft-input px-3 py-2.5"
                >
                  {areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {areaName(a)}
                    </option>
                  ))}
                </select>
                <select
                  value={regWard}
                  onChange={(e) => setRegWard(Number(e.target.value))}
                  className="soft-input px-3 py-2.5"
                >
                  {wardsList.map((w) => (
                    <option key={w} value={w}>
                      {wardLabel(w)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {regRole === 'admin' && (
              <div className="rounded-2xl bg-[#F4F6FA] p-3 space-y-2">
                <div className="text-[11px] font-bold text-[#1C1C2B]">
                  {t('অ্যাডমিন পারমিশন ভেরিফিকেশন', 'Admin Permission Verification')}
                </div>
                <input
                  value={regReason}
                  onChange={(e) => setRegReason(e.target.value)}
                  placeholder={t('পরিচয় / দায়িত্ব', 'Role / Reason')}
                  className="w-full rounded-xl bg-white px-3 py-2 text-[#1C1C2B] focus:outline-none"
                />
                <input
                  value={regInviteCode}
                  onChange={(e) => setRegInviteCode(e.target.value)}
                  placeholder={t('ইনভাইট কোড (ঐচ্ছিক)', 'Invite Code (optional)')}
                  className="w-full rounded-xl bg-white px-3 py-2 font-num text-[#1C1C2B] focus:outline-none"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full btn-ink-pill py-3.5 text-sm flex items-center justify-center gap-2"
            >
              {busy
                ? t('প্রক্রিয়াধীন...', 'Creating...')
                : regRole === 'admin'
                ? t('অ্যাডমিন অনুরোধ পাঠান', 'Request Admin Access')
                : t('অ্যাকাউন্ট তৈরি করুন', 'Create Account')}{' '}
              <ArrowRight className="h-4 w-4 text-[#FFD52E]" />
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

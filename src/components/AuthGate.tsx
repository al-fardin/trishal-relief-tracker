import { ArrowRight, ShieldCheck, UserCheck } from 'lucide-react';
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

  // Login state
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');

  // Register state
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
        setPendingNotice(t(res.message_bn || 'অ্যাডমিন অনুমোদনের অনুরোধ পাঠানো হয়েছে।', res.message_en || 'Admin permission request sent.'));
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
    <div className="max-w-md mx-auto px-4 pt-8 pb-16">
      <div className="bracket-card p-5 sm:p-6 space-y-5">
        {/* Top Mode Tabs */}
        <div className="grid grid-cols-2 border border-white/15 bg-[#0A0A0A]">
          <button
            type="button"
            onClick={() => {
              setTab('login');
              setError('');
              setPendingNotice('');
            }}
            className={`py-2.5 text-xs font-semibold transition ${
              tab === 'login' ? 'bg-white text-black' : 'text-white/60 hover:text-white'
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
            className={`py-2.5 text-xs font-semibold transition ${
              tab === 'register' ? 'bg-white text-black' : 'text-white/60 hover:text-white'
            }`}
          >
            {t('অ্যাকাউন্ট তৈরি', 'Create Account')}
          </button>
        </div>

        {error && (
          <div className="border border-[#E86A17] bg-[#1A120D] px-3 py-2 text-xs text-[#E86A17]">{error}</div>
        )}
        {pendingNotice && (
          <div className="border border-white/30 bg-[#151515] px-3 py-2.5 text-xs text-white leading-relaxed">
            {pendingNotice}
          </div>
        )}

        {/* LOGIN FORM */}
        {tab === 'login' && (
          <form onSubmit={handleLogin} className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-geo text-[11px] uppercase tracking-widest text-[#E86A17]">
                {t('অ্যাকাউন্ট প্রবেশ', 'SIGN IN')}
              </span>
              <span className="font-num text-[10px] text-white/40">[01]</span>
            </div>

            <input
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder={t('মোবাইল নম্বর', 'Phone Number')}
              className="w-full border border-white/15 bg-[#0A0A0A] px-3 py-2.5 text-sm text-white font-num focus:border-[#E86A17] focus:outline-none"
            />
            <input
              required
              type="password"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder={t('পিন (৪+ ডিজিট)', 'PIN (4+ digits)')}
              className="w-full border border-white/15 bg-[#0A0A0A] px-3 py-2.5 text-sm text-white font-num focus:border-[#E86A17] focus:outline-none"
            />

            <button
              type="submit"
              disabled={busy}
              className="w-full btn-white py-2.5 text-sm flex items-center justify-center gap-2"
            >
              {busy ? t('যাচাই হচ্ছে...', 'Signing in...') : t('লগইন করুন', 'Sign In')}{' '}
              <ArrowRight className="h-4 w-4" />
            </button>

            <div className="border-t border-white/10 pt-3.5 space-y-1.5">
              <div className="text-[10px] font-geo uppercase tracking-wider text-white/45">
                {t('ডেমো অ্যাক্সেস', 'Demo Accounts')}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleLogin(undefined, '01700000000', '1234')}
                  className="border border-[#E86A17]/50 bg-[#15110E] px-2.5 py-2 text-left hover:border-[#E86A17] transition"
                >
                  <div className="text-xs font-semibold text-[#E86A17]">{t('অ্যাডমিন', 'Admin')}</div>
                  <div className="font-num text-[10px] text-white/55">01700000000</div>
                </button>
                <button
                  type="button"
                  onClick={() => handleLogin(undefined, '01711000001', '1234')}
                  className="border border-white/15 bg-[#0D0D0D] px-2.5 py-2 text-left hover:border-white transition"
                >
                  <div className="text-xs font-semibold text-white">{t('সাধারণ কর্মী', 'Field User')}</div>
                  <div className="font-num text-[10px] text-white/55">01711000001</div>
                </button>
              </div>
            </div>
          </form>
        )}

        {/* CREATE ACCOUNT FORM */}
        {tab === 'register' && (
          <form onSubmit={handleRegister} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRegRole('worker')}
                className={`border p-2.5 text-left transition ${
                  regRole === 'worker' ? 'border-white bg-[#181818]' : 'border-white/15 bg-[#0D0D0D] text-white/60'
                }`}
              >
                <UserCheck className="h-4 w-4 text-white mb-1" />
                <div className="font-semibold text-white">{t('সাধারণ কর্মী', 'Normal User')}</div>
                <div className="text-[10px] text-white/50">{t('সরাসরি ডাটা এন্ট্রি', 'Instant data entry')}</div>
              </button>
              <button
                type="button"
                onClick={() => setRegRole('admin')}
                className={`border p-2.5 text-left transition ${
                  regRole === 'admin'
                    ? 'border-[#E86A17] bg-[#1A120D]'
                    : 'border-white/15 bg-[#0D0D0D] text-white/60'
                }`}
              >
                <ShieldCheck className="h-4 w-4 text-[#E86A17] mb-1" />
                <div className="font-semibold text-[#E86A17]">{t('অ্যাডমিন', 'Admin')}</div>
                <div className="text-[10px] text-white/50">{t('অনুমোদন সাপেক্ষে', 'Permission required')}</div>
              </button>
            </div>

            <input
              required
              value={regName}
              onChange={(e) => setRegName(e.target.value)}
              placeholder={t('পূর্ণ নাম *', 'Full Name *')}
              className="w-full border border-white/15 bg-[#0A0A0A] px-3 py-2 text-sm text-white focus:border-[#E86A17] focus:outline-none"
            />

            <div className="grid grid-cols-2 gap-2">
              <input
                required
                value={regPhone}
                onChange={(e) => setRegPhone(e.target.value)}
                placeholder={t('মোবাইল নম্বর *', 'Phone *')}
                className="border border-white/15 bg-[#0A0A0A] px-2.5 py-2 text-white font-num focus:border-[#E86A17] focus:outline-none"
              />
              <input
                required
                type="password"
                minLength={4}
                value={regPin}
                onChange={(e) => setRegPin(e.target.value)}
                placeholder={t('পিন (৪+ ডিজিট) *', 'PIN (4+) *')}
                className="border border-white/15 bg-[#0A0A0A] px-2.5 py-2 text-white font-num focus:border-[#E86A17] focus:outline-none"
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
                  className="border border-white/15 bg-[#0A0A0A] px-2 py-2 text-white"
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
                  className="border border-white/15 bg-[#0A0A0A] px-2 py-2 text-white"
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
              <div className="border border-[#E86A17]/40 bg-[#15100C] p-3 space-y-2">
                <div className="text-[11px] text-[#E86A17] font-semibold">
                  {t('অ্যাডমিন পারমিশন ভেরিফিকেশন', 'Admin Permission Verification')}
                </div>
                <input
                  value={regReason}
                  onChange={(e) => setRegReason(e.target.value)}
                  placeholder={t('পরিচয় / দায়িত্ব (যেমন: ত্রিশাল সমন্বয়ক)', 'Role / Reason')}
                  className="w-full border border-white/15 bg-[#0A0A0A] px-2.5 py-2 text-white"
                />
                <input
                  value={regInviteCode}
                  onChange={(e) => setRegInviteCode(e.target.value)}
                  placeholder={t('অ্যাডমিন ইনভাইট কোড (থাকলে দিন, না থাকলে অনুমোদন লাগবে)', 'Admin Invite Code (optional)')}
                  className="w-full border border-white/15 bg-[#0A0A0A] px-2.5 py-2 text-white font-num"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full btn-white py-2.5 text-sm flex items-center justify-center gap-2"
            >
              {busy
                ? t('প্রক্রিয়াধীন...', 'Creating...')
                : regRole === 'admin'
                ? t('অ্যাডমিন অনুরোধ পাঠান', 'Request Admin Access')
                : t('অ্যাকাউন্ট তৈরি করুন', 'Create Account')}{' '}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

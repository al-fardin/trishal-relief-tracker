import React, { useEffect, useState } from 'react';
import { Clock, LogOut, MapPin, RefreshCw } from 'lucide-react';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthGate } from './components/AuthGate';
import { FieldApp } from './components/FieldApp';
import { api, getAuthToken, setActiveWorkspaceOverride, setAuthToken } from './lib/api';
import { I18nProvider, useI18n } from './lib/i18n';
import type { AuthUser, FieldSession } from './types';

function AppShell() {
  const { lang, setLang, t } = useI18n();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [initialSession, setInitialSession] = useState<FieldSession | null>(null);
  const [booting, setBooting] = useState(true);
  const [checkingAccess, setCheckingAccess] = useState(false);

  async function syncProfile() {
    const token = getAuthToken();
    if (!token) {
      setBooting(false);
      return;
    }
    try {
      const res = await api.me();
      setUser(res.user);
      setInitialSession(res.activeSession);
    } catch {
      setAuthToken('');
      setActiveWorkspaceOverride('');
      setUser(null);
      setInitialSession(null);
    } finally {
      setBooting(false);
      setCheckingAccess(false);
    }
  }

  useEffect(() => {
    syncProfile();
  }, []);

  function handleAuthenticated(loggedInUser: AuthUser, activeSession: FieldSession | null) {
    setActiveWorkspaceOverride('');
    setUser(loggedInUser);
    setInitialSession(activeSession);
  }

  function handleLogout() {
    setAuthToken('');
    setActiveWorkspaceOverride('');
    setUser(null);
    setInitialSession(null);
  }

  const roleBadge = (u: AuthUser) => {
    if (u.role === 'super_admin') return t('সুপার অ্যাডমিন', 'Super Admin');
    if (u.role === 'admin') return t('অ্যাডমিন', 'Admin');
    if (u.role === 'sub_admin') return t('সাব-অ্যাডমিন', 'Sub-Admin');
    if (u.role === 'worker') return t('ফিল্ড কর্মী', 'Field Worker');
    return t('অপেক্ষমাণ', 'Pending');
  };

  return (
    <div className="min-h-screen bg-[#F4F3EF] text-[#14161F]">
      {/* Refined Minimalist Top Bar */}
      <header className="sticky top-0 z-[500] bg-[#F4F3EF]/90 backdrop-blur-md border-b border-[#14161F]/[0.06]">
        <div className="mx-auto max-w-6xl px-3.5 sm:px-6 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="ink-icon-tile h-8 w-8 shrink-0">
              <MapPin className="h-4 w-4 text-[#E9B424]" strokeWidth={2.1} />
            </div>
            <div className="min-w-0 leading-tight">
              <div className="text-[14.5px] font-bold tracking-tight text-[#14161F] truncate">
                {t('ত্রিশাল সহায়তা জরিপ', 'Trishal Survey')}
              </div>
              {user && (
                <div className="text-[11px] text-[#6E7280] truncate">
                  {roleBadge(user)} · {user.workspace_name || user.email}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center rounded-full bg-white p-0.5 border border-[#14161F]/[0.08]">
              <button
                type="button"
                onClick={() => setLang('bn')}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  lang === 'bn' ? 'bg-[#14161F] text-white' : 'text-[#6E7280] hover:text-[#14161F]'
                }`}
              >
                বাংলা
              </button>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  lang === 'en' ? 'bg-[#14161F] text-white' : 'text-[#6E7280] hover:text-[#14161F]'
                }`}
              >
                EN
              </button>
            </div>

            {user && (
              <button
                type="button"
                onClick={handleLogout}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white border border-[#14161F]/[0.08] text-[#14161F] hover:bg-[#14161F] hover:text-white transition"
                title={t('লগআউট', 'Logout')}
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl">
        {booting ? (
          <div className="flex min-h-[65vh] items-center justify-center">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#14161F]/20 border-t-[#14161F]" />
          </div>
        ) : !user ? (
          <AuthGate onAuthenticated={handleAuthenticated} />
        ) : user.role === 'unassigned' ? (
          /* Clean Pending Access Screen — Zero access to any panel or data until authorized by email */
          <div className="min-h-[calc(100vh-80px)] flex items-center justify-center px-4 py-10">
            <div className="soft-card max-w-md w-full p-7 text-center">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FDF6DF] text-[#9A6F00]">
                <Clock className="h-5 w-5" />
              </div>
              <h2 className="text-[18px] font-bold text-[#14161F]">
                {t('অ্যাক্সেস অনুমোদনের অপেক্ষায়', 'Awaiting Workspace Access')}
              </h2>
              <p className="mt-2 text-[13px] text-[#6E7280] leading-relaxed">
                {t(
                  'আপনার অ্যাকাউন্টটি সফলভাবে তৈরি হয়েছে। সুপার অ্যাডমিন অথবা আপনার অ্যাডমিন এই ইমেইলে অ্যাক্সেস দিলেই আপনার নির্ধারিত প্যানেল চালু হয়ে যাবে।',
                  'Your account is active. Once the Super Admin or your Workspace Admin authorizes this email, your dashboard will unlock automatically.'
                )}
              </p>
              <div className="mt-4 rounded-xl bg-[#F4F3EF] px-3.5 py-2.5 text-[13px] font-num font-semibold text-[#14161F]">
                {user.email}
              </div>
              <div className="mt-5 flex items-center justify-center gap-2.5">
                <button
                  type="button"
                  disabled={checkingAccess}
                  onClick={() => {
                    setCheckingAccess(true);
                    syncProfile();
                  }}
                  className="btn-ink-pill px-5 py-2.5 text-[13px] inline-flex items-center gap-2"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checkingAccess ? 'animate-spin' : ''}`} />
                  {t('অ্যাক্সেস যাচাই করুন', 'Check Access')}
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="btn-ghost-pill px-4 py-2.5 text-[13px]"
                >
                  {t('লগআউট', 'Logout')}
                </button>
              </div>
            </div>
          </div>
        ) : user.role === 'worker' ? (
          <FieldApp user={user} initialSession={initialSession} />
        ) : (
          <AdminDashboard user={user} onRefreshUser={syncProfile} />
        )}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <AppShell />
    </I18nProvider>
  );
}

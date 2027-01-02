import { LogOut, MapPin } from 'lucide-react';
import { useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthGate } from './components/AuthGate';
import { FieldApp } from './components/FieldApp';
import { useLang } from './lib/i18n';
import type { FieldSession, Worker } from './types';

const AUTH_STORAGE_KEY = 'trishal_auth_session_v1';

interface StoredAuth {
  user: Worker;
  token: string;
}

function loadStoredAuth(): StoredAuth | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.user?.id && parsed?.user?.role) return parsed as StoredAuth;
    return null;
  } catch {
    return null;
  }
}

export function App() {
  const { lang, setLang, t } = useLang();
  const [auth, setAuth] = useState<StoredAuth | null>(loadStoredAuth);
  const [initialSession, setInitialSession] = useState<FieldSession | null>(null);

  const handleAuthenticated = (user: Worker, activeSession: FieldSession | null, token: string) => {
    const payload: StoredAuth = { user, token };
    setAuth(payload);
    setInitialSession(activeSession);
    try {
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore
    }
  };

  const handleLogout = () => {
    setAuth(null);
    setInitialSession(null);
    try {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  return (
    <div className="min-h-screen bg-[#EEF0F5] text-[#1C1C2B] flex flex-col">
      {/* Clean Light Minimalist Top Bar */}
      <header className="sticky top-0 z-50 bg-[#EEF0F5]/90 backdrop-blur-md">
        <div className="max-w-[1520px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="ink-icon-tile h-10 w-10 shrink-0">
              <MapPin className="h-5 w-5 text-[#FFD52E]" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-extrabold text-[#1C1C2B] leading-tight truncate">
                {t('ত্রিশাল সহায়তা জরিপ', 'Trishal Survey')}
              </h1>
              {auth && (
                <div className="text-[11px] font-medium text-[#8A8D9F] truncate">
                  {auth.user.role === 'admin' ? t('অ্যাডমিন প্যানেল', 'Admin Panel') : t('ফিল্ড ডাটা এন্ট্রি', 'Field Entry')} ·{' '}
                  {auth.user.name}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* BN | EN Soft Capsule Switcher */}
            <div className="flex rounded-full bg-white p-1 shadow-card text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setLang('bn')}
                className={`rounded-full px-3 py-1 transition ${
                  lang === 'bn' ? 'bg-[#1C1C2B] text-white' : 'text-[#8A8D9F] hover:text-[#1C1C2B]'
                }`}
              >
                বাংলা
              </button>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`rounded-full px-3 py-1 transition ${
                  lang === 'en' ? 'bg-[#1C1C2B] text-white' : 'text-[#8A8D9F] hover:text-[#1C1C2B]'
                }`}
              >
                EN
              </button>
            </div>

            {auth && (
              <button
                type="button"
                onClick={handleLogout}
                title={t('লগআউট', 'Logout')}
                className="flex h-9 w-9 items-center justify-center rounded-2xl bg-[#1C1C2B] text-white shadow-card hover:bg-[#2B2B40] transition"
              >
                <LogOut className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1">
        {!auth ? (
          <AuthGate onAuthenticated={handleAuthenticated} />
        ) : auth.user.role === 'admin' ? (
          <AdminDashboard />
        ) : (
          <FieldApp user={auth.user} initialSession={initialSession} />
        )}
      </main>
    </div>
  );
}

export default App;

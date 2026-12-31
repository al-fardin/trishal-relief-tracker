import { LogOut } from 'lucide-react';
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
    <div className="min-h-screen bg-[#0A0A0A] text-[#F2F2F2] flex flex-col">
      {/* Clean Editorial Header */}
      <header className="sticky top-0 z-50 border-b border-white/15 bg-[#0A0A0A]/95 backdrop-blur">
        <div className="max-w-[1600px] mx-auto px-3 sm:px-5 h-12 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="h-2 w-2 bg-[#E86A17] shrink-0" />
            <span
              className={`truncate ${
                lang === 'en'
                  ? 'font-geo text-sm sm:text-base font-medium tracking-tight text-white uppercase'
                  : 'text-base sm:text-lg font-bold text-white'
              }`}
            >
              {t('ত্রিশাল সহায়তা জরিপ', 'TRISHAL SURVEY')}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {auth && (
              <span className="hidden sm:inline-block border border-white/15 px-2 py-0.5 text-[10px] text-[#E86A17]">
                {auth.user.role === 'admin' ? t('অ্যাডমিন', 'ADMIN') : t('কর্মী', 'WORKER')} · {auth.user.name}
              </span>
            )}

            {/* BN | EN Toggle */}
            <div className="flex border border-white/20 text-[10px] font-geo">
              <button
                type="button"
                onClick={() => setLang('bn')}
                className={`px-2 py-1 transition ${
                  lang === 'bn' ? 'bg-white text-black font-semibold' : 'text-white/60 hover:text-white'
                }`}
              >
                বাংলা
              </button>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-2 py-1 transition ${
                  lang === 'en' ? 'bg-white text-black font-semibold' : 'text-white/60 hover:text-white'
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
                className="border border-white/20 p-1.5 text-white/75 hover:border-[#E86A17] hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5" />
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

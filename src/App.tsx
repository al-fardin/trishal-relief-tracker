import { useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard';
import { FieldApp } from './components/FieldApp';
import { useLang } from './lib/i18n';

type AppMode = 'admin' | 'field' | 'split';

function getInitialMode(): AppMode {
  const params = new URLSearchParams(window.location.search);
  const m = params.get('mode');
  if (m === 'field' || m === 'admin' || m === 'split') return m;
  return 'admin';
}

export function App() {
  const [mode, setMode] = useState<AppMode>(getInitialMode);
  const { lang, setLang, t } = useLang();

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

          <div className="flex items-center gap-3 sm:gap-4 shrink-0">
            <nav className="flex items-center gap-3 sm:gap-4 text-xs">
              <button
                onClick={() => setMode('admin')}
                className={`transition ${
                  mode === 'admin'
                    ? 'text-white underline underline-offset-4 decoration-[#E86A17]'
                    : 'text-white/55 hover:text-white'
                }`}
              >
                {mode === 'admin' ? '▸ ' : ''}
                {t('অ্যাডমিন', 'Admin')}
              </button>
              <button
                onClick={() => setMode('field')}
                className={`transition ${
                  mode === 'field'
                    ? 'text-white underline underline-offset-4 decoration-[#E86A17]'
                    : 'text-white/55 hover:text-white'
                }`}
              >
                {mode === 'field' ? '▸ ' : ''}
                {t('ফিল্ড', 'Field')}
              </button>
              <button
                onClick={() => setMode('split')}
                className={`hidden xl:inline-block transition ${
                  mode === 'split'
                    ? 'text-white underline underline-offset-4 decoration-[#E86A17]'
                    : 'text-white/55 hover:text-white'
                }`}
              >
                {mode === 'split' ? '▸ ' : ''}
                {t('স্প্লিট', 'Split')}
              </button>
            </nav>

            {/* Crisp BN / EN Toggle */}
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
          </div>
        </div>
      </header>

      <main className="flex-1">
        {mode === 'admin' && <AdminDashboard />}
        {mode === 'field' && <FieldApp />}
        {mode === 'split' && (
          <div className="grid grid-cols-12 divide-x divide-white/15">
            <div className="col-span-4 max-h-[calc(100vh-48px)] overflow-y-auto bg-[#0A0A0A]">
              <FieldApp />
            </div>
            <div className="col-span-8 max-h-[calc(100vh-48px)] overflow-y-auto">
              <AdminDashboard />
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;

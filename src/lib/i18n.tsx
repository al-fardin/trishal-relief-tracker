import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Area, GovtAidStatus } from '../types';

export type Lang = 'bn' | 'en';

interface LangContextValue {
  lang: Lang;
  setLang: (l: Lang) => void;
  toggleLang: () => void;
  t: (bn: string, en: string) => string;
  areaName: (area?: Pick<Area, 'name_bn' | 'name_en'> | null, fallbackBn?: string, fallbackEn?: string) => string;
  wardLabel: (wardNo: number | string) => string;
  aidLabel: (status: GovtAidStatus) => string;
  statusLabel: (status: string) => string;
  formatDist: (meters: number | null | undefined) => string;
}

const LangContext = createContext<LangContextValue | null>(null);

const STORAGE_KEY = 'trishal_ui_lang_v1';

const AID_MAP: Record<GovtAidStatus, [string, string]> = {
  never: ['কখনো পায়নি', 'Never received'],
  transferred: ['আগে পেত · ট্রান্সফার/বাদ', 'Transferred / Dropped'],
  stopped: ['আগে পেত · বন্ধ', 'Previously received · Stopped'],
  receiving: ['বর্তমানে পাচ্ছে', 'Currently receiving'],
  unknown: ['অজানা', 'Unknown']
};

const STATUS_MAP: Record<string, [string, string]> = {
  approved: ['অনুমোদিত', 'Approved'],
  flagged: ['সন্দেহজনক', 'Flagged'],
  rejected: ['বাতিল', 'Rejected'],
  pending: ['অপেক্ষমাণ', 'Pending']
};

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved === 'en' ? 'en' : 'bn';
    } catch {
      return 'bn';
    }
  });

  const setLang = (l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem(STORAGE_KEY, l);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = lang === 'bn' ? 'ত্রিশাল সহায়তা জরিপ' : 'Trishal Field Survey';
  }, [lang]);

  const value: LangContextValue = {
    lang,
    setLang,
    toggleLang: () => setLang(lang === 'bn' ? 'en' : 'bn'),
    t: (bn, en) => (lang === 'bn' ? bn : en),
    areaName: (area, fallbackBn = '', fallbackEn = '') => {
      if (area) return lang === 'bn' ? area.name_bn : area.name_en;
      return lang === 'bn' ? fallbackBn : fallbackEn || fallbackBn;
    },
    wardLabel: (wardNo) => (lang === 'bn' ? `ওয়ার্ড ${wardNo}` : `Ward ${wardNo}`),
    aidLabel: (status) => {
      const pair = AID_MAP[status] || AID_MAP.never;
      return lang === 'bn' ? pair[0] : pair[1];
    },
    statusLabel: (status) => {
      const pair = STATUS_MAP[status] || STATUS_MAP.pending;
      return lang === 'bn' ? pair[0] : pair[1];
    },
    formatDist: (meters) => {
      if (meters == null || Number.isNaN(meters)) return '—';
      if (meters < 1000) return lang === 'bn' ? `${Math.round(meters)} মি.` : `${Math.round(meters)} m`;
      return lang === 'bn' ? `${(meters / 1000).toFixed(2)} কি.মি.` : `${(meters / 1000).toFixed(2)} km`;
    }
  };

  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useLang() {
  const ctx = useContext(LangContext);
  if (!ctx) throw new Error('useLang must be used inside LanguageProvider');
  return ctx;
}

export const I18nProvider = LanguageProvider;
export const useI18n = useLang;

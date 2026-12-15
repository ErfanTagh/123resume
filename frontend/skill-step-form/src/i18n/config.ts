import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import enTranslations from './locales/en.json';
import deTranslations from './locales/de.json';
import { hydratesPrerenderedPage } from '@/lib/prerender';

export type Language = 'en' | 'de';

/**
 * Where a language the visitor picked themselves is kept. A new key on purpose:
 * the old "i18nextLng" was also written automatically from the browser language,
 * so it can't tell a real choice from a German browser.
 */
export const LANGUAGE_KEY = '123resume-language';

/** English unless the visitor chose German (the browser language is ignored). */
export const savedLanguage = (): Language => {
  try {
    return localStorage.getItem(LANGUAGE_KEY) === 'de' ? 'de' : 'en';
  } catch {
    return 'en';
  }
};

/**
 * The language of the first render. Prerendered pages are English, so when one
 * is hydrated the app starts in English and LanguageProvider switches to the
 * saved language right after hydration (otherwise German text would not match
 * the prerendered HTML).
 */
export const initialLanguage = (): Language =>
  hydratesPrerenderedPage() ? 'en' : savedLanguage();

const resources = {
  en: {
    translation: enTranslations,
  },
  de: {
    translation: deTranslations,
  },
};

i18n.use(initReactI18next).init({
  resources,
  lng: initialLanguage(),
  fallbackLng: 'en',
  supportedLngs: ['en', 'de'],
  defaultNS: 'translation',
  interpolation: {
    escapeValue: false,
  },
});

export default i18n;

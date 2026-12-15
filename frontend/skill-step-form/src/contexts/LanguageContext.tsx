import React, { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LANGUAGE_KEY, initialLanguage, savedLanguage, type Language } from '@/i18n/config';

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (key: string, options?: any) => string;
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

export const LanguageProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { i18n, t } = useTranslation();

  // English by default; German only once the visitor picks it. Starts with i18n's
  // first language: English while a prerendered page hydrates, see initialLanguage.
  const [language, setLanguageState] = useState<Language>(initialLanguage);

  // After hydrating a prerendered (English) page, switch to the saved language.
  useEffect(() => {
    const saved = savedLanguage();
    if (saved !== i18n.language) {
      setLanguageState(saved);
      i18n.changeLanguage(saved);
    }
  }, [i18n]);

  const setLanguage = (lang: Language) => {
    setLanguageState(lang);
    i18n.changeLanguage(lang);
    try {
      localStorage.setItem(LANGUAGE_KEY, lang);
    } catch {
      // Private mode etc.: the choice just isn't remembered.
    }
  };

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return context;
};


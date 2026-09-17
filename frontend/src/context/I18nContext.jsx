import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api } from '../api/client.js';
import { useAuth } from './AuthContext.jsx';

const I18nContext = createContext(null);
export const useI18n = () => useContext(I18nContext) || { lang: 'en', t: (k) => k, tStatus: (c) => c, tDaily: (c) => c, setLang: () => {}, languages: [] };

// Loads the label catalogue for the active language and exposes t()/tStatus().
// System values stay as stable codes; only displayed labels are translated.
export function I18nProvider({ children }) {
  const { user } = useAuth();
  const [lang, setLangState] = useState('en');
  const [dict, setDict] = useState({ ui: {}, tripStatus: {}, dailyStatus: {} });
  const [languages, setLanguages] = useState([{ code: 'en', nativeLabel: 'English' }, { code: 'sw', nativeLabel: 'Kiswahili' }]);

  const loadCatalogue = useCallback((l) => {
    api.get('/i18n/catalogue', { params: { lang: l } })
      .then(({ data }) => { setDict({ ui: data.data.ui || {}, tripStatus: data.data.tripStatus || {}, dailyStatus: data.data.dailyStatus || {} }); if (data.data.languages) setLanguages(data.data.languages); })
      .catch(() => {});
  }, []);

  // AuthContext already loaded this profile during login/session restore. Using
  // it here avoids a second expensive /auth/me request on every sign-in.
  useEffect(() => {
    if (!user) return undefined;
    const l = user.language || user.preferredLanguage || 'en';
    setLangState(l);
    loadCatalogue(l);
    return undefined;
  }, [user?.id, user?.language, user?.preferredLanguage, loadCatalogue]);

  const setLang = useCallback((l) => {
    setLangState(l);
    loadCatalogue(l);
    api.put('/i18n/preference', { lang: l }).catch(() => {}); // persist across devices
  }, [loadCatalogue]);

  const t = useCallback((key, fallback) => dict.ui[key] || fallback || key, [dict]);
  const tStatus = useCallback((code) => dict.tripStatus[code] || code, [dict]);
  const tDaily = useCallback((code) => dict.dailyStatus[code] || code, [dict]);

  return <I18nContext.Provider value={{ lang, setLang, t, tStatus, tDaily, languages }}>{children}</I18nContext.Provider>;
}

export default I18nProvider;

import { createContext, useContext, useMemo, useState, useEffect, useCallback } from 'react';
import { ThemeProvider, CssBaseline } from '@mui/material';
import { buildTheme } from '../theme/theme.js';

/*
 * Owns everything visual that the user (or the focused company) can influence:
 *   - light / dark mode
 *   - brand colours   — a company's own colours when you focus on it, otherwise
 *                       the user's personal preference, otherwise the defaults
 *   - text size       — a single scale applied to headings and body text
 *
 * Company branding wins over personal preference, because when you're focused on
 * a company the whole app should look like that company.
 */

const KEYS = {
  mode: 'ioms.mode',
  primary: 'ioms.theme.primary',
  secondary: 'ioms.theme.secondary',
  fontScale: 'ioms.theme.fontScale',
  companyBrand: 'ioms.theme.companyBrand', // JSON {primary, secondary} set by the switcher
};

const ColorModeContext = createContext({
  mode: 'light', toggle: () => {},
  prefs: {}, setPrefs: () => {}, setCompanyBrand: () => {},
});
export const useColorMode = () => useContext(ColorModeContext);

const read = (k, fallback = '') => {
  try { return localStorage.getItem(k) ?? fallback; } catch { return fallback; }
};

const clampFontScale = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(1.3, Math.max(0.4, n)) : 1;
};

export function ColorModeProvider({ children }) {
  const [mode, setMode] = useState(() => read(KEYS.mode, 'light'));
  const [prefs, setPrefsState] = useState(() => ({
    primary: read(KEYS.primary, ''),
    secondary: read(KEYS.secondary, ''),
    fontScale: clampFontScale(read(KEYS.fontScale, '1')),
  }));
  const [companyBrand, setCompanyBrandState] = useState(() => {
    try { return JSON.parse(read(KEYS.companyBrand, 'null')) || null; } catch { return null; }
  });

  useEffect(() => {
    try { localStorage.setItem(KEYS.mode, mode); } catch { /* ignore */ }
    document.documentElement.classList.toggle('dark', mode === 'dark');
  }, [mode]);

  const setPrefs = useCallback((patch) => {
    setPrefsState((prev) => {
      const next = { ...prev, ...patch, ...(Object.prototype.hasOwnProperty.call(patch, 'fontScale') ? { fontScale: clampFontScale(patch.fontScale) } : {}) };
      try {
        localStorage.setItem(KEYS.primary, next.primary || '');
        localStorage.setItem(KEYS.secondary, next.secondary || '');
        localStorage.setItem(KEYS.fontScale, String(clampFontScale(next.fontScale)));
      } catch { /* ignore */ }
      return next;
    });
  }, []);

  // Called by the company switcher so the app adopts that company's colours.
  const setCompanyBrand = useCallback((brand) => {
    setCompanyBrandState(brand);
    try {
      if (brand) localStorage.setItem(KEYS.companyBrand, JSON.stringify(brand));
      else localStorage.removeItem(KEYS.companyBrand);
    } catch { /* ignore */ }
  }, []);

  const value = useMemo(() => ({
    mode,
    toggle: () => setMode((m) => (m === 'light' ? 'dark' : 'light')),
    prefs, setPrefs, companyBrand, setCompanyBrand,
  }), [mode, prefs, setPrefs, companyBrand, setCompanyBrand]);

  const theme = useMemo(() => buildTheme(mode, {
    // Focused company's brand takes precedence over the personal preference.
    primary: companyBrand?.primary || prefs.primary,
    secondary: companyBrand?.secondary || prefs.secondary,
    fontScale: prefs.fontScale,
  }), [mode, prefs, companyBrand]);

  return (
    <ColorModeContext.Provider value={value}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </ColorModeContext.Provider>
  );
}

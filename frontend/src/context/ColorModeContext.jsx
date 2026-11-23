import { createContext, useContext, useMemo, useState, useEffect, useCallback } from 'react';
import { ThemeProvider, CssBaseline } from '@mui/material';
import { buildTheme } from '../theme/theme.js';

/*
 * Owns everything visual that the user (or the focused company) can influence:
 *   - light / dark mode
 *   - brand colours   — a company's own colours when you focus on it, otherwise
 *                       the app-wide default colour set by Super Admin, otherwise
 *                       the hardcoded design defaults
 *   - text size       — a single scale applied to headings and body text (a
 *                       personal, per-browser preference — unrelated to colour)
 *
 * Colour is no longer a free-for-all personal preference: only Super Admin can
 * set the app-wide default (PATCH /settings/app-brand, fetched by BrandSync and
 * pushed in via setAppBrand), and a company's own branding still wins over it
 * while that company is focused — the same precedence as before, just with a
 * real admin-controlled default in place of a local-only one.
 */

const KEYS = {
  mode: 'fleetops.mode',
  fontScale: 'fleetops.theme.fontScale',
  companyBrand: 'fleetops.theme.companyBrand', // JSON {primary, secondary} set by the switcher
  appBrand: 'fleetops.theme.appBrand', // JSON {primary, secondary} — cached copy of the server-side app-wide default, for instant paint before BrandSync's fetch lands
};

const ColorModeContext = createContext({
  mode: 'light', toggle: () => {},
  prefs: {}, setPrefs: () => {}, companyBrand: null, setCompanyBrand: () => {}, appBrand: null, setAppBrand: () => {},
});
export const useColorMode = () => useContext(ColorModeContext);

const read = (k, fallback = '') => {
  try { return localStorage.getItem(k) ?? fallback; } catch { return fallback; }
};

/** Default text size: level 3 on the 1–10 scale in Settings (80%). */
export const DEFAULT_FONT_SCALE = 0.8;

const clampFontScale = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(1.5, Math.max(0.4, n)) : DEFAULT_FONT_SCALE;
};

export function ColorModeProvider({ children }) {
  const [mode, setMode] = useState(() => read(KEYS.mode, 'light'));
  const [prefs, setPrefsState] = useState(() => ({
    fontScale: clampFontScale(read(KEYS.fontScale, String(DEFAULT_FONT_SCALE))),
  }));
  const [companyBrand, setCompanyBrandState] = useState(() => {
    try { return JSON.parse(read(KEYS.companyBrand, 'null')) || null; } catch { return null; }
  });
  const [appBrand, setAppBrandState] = useState(() => {
    try { return JSON.parse(read(KEYS.appBrand, 'null')) || null; } catch { return null; }
  });

  useEffect(() => {
    try { localStorage.setItem(KEYS.mode, mode); } catch { /* ignore */ }
    document.documentElement.classList.toggle('dark', mode === 'dark');
  }, [mode]);

  const setPrefs = useCallback((patch) => {
    setPrefsState((prev) => {
      const next = { ...prev, ...patch, ...(Object.prototype.hasOwnProperty.call(patch, 'fontScale') ? { fontScale: clampFontScale(patch.fontScale) } : {}) };
      try {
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

  // Called by BrandSync (on load) and by the Settings page (right after a
  // Super Admin saves) so every open tab reflects the app-wide colour without
  // a reload.
  const setAppBrand = useCallback((brand) => {
    setAppBrandState(brand);
    try {
      if (brand) localStorage.setItem(KEYS.appBrand, JSON.stringify(brand));
      else localStorage.removeItem(KEYS.appBrand);
    } catch { /* ignore */ }
  }, []);

  const value = useMemo(() => ({
    mode,
    toggle: () => setMode((m) => (m === 'light' ? 'dark' : 'light')),
    prefs, setPrefs, companyBrand, setCompanyBrand, appBrand, setAppBrand,
  }), [mode, prefs, setPrefs, companyBrand, setCompanyBrand, appBrand, setAppBrand]);

  const theme = useMemo(() => buildTheme(mode, {
    // Focused company's own brand wins; otherwise the Super-Admin-set app
    // default; otherwise buildTheme's hardcoded design colours.
    primary: companyBrand?.primary || appBrand?.primary,
    secondary: companyBrand?.secondary || appBrand?.secondary,
    fontScale: prefs.fontScale,
  }), [mode, prefs, companyBrand, appBrand]);

  return (
    <ColorModeContext.Provider value={value}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </ColorModeContext.Provider>
  );
}

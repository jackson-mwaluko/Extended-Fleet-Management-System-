import { useEffect } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useColorMode } from '../../context/ColorModeContext.jsx';
import { api, ACTING_COMPANY_KEY } from '../../api/client.js';

/*
 * Keeps the app theme in sync with whichever company is "in focus":
 *
 *  - Single-company users: their own company's brand is applied automatically
 *    and permanently (they have no switcher, but their company still themes the
 *    whole app — sidebar included).
 *  - Multi-company users: the company they've focused via the top-bar switcher
 *    themes the app; "All companies" falls back to their personal preference.
 *
 * This runs on every load and whenever the acting company changes, so brand
 * colours apply even without the hard page reload the switcher used to rely on.
 */
export default function BrandSync() {
  const { user } = useAuth();
  const { setCompanyBrand, setAppBrand } = useColorMode();

  // The app-wide default colour (Super Admin controlled, GET /settings) is
  // company-agnostic, so it is fetched once per session rather than on every
  // acting-company switch. A company's own branding (below) still overrides it.
  useEffect(() => {
    if (!user) { setAppBrand(null); return undefined; }
    let alive = true;
    api.get('/settings', { params: { companyId: 'GLOBAL' }, _silent: true })
      .then(({ data }) => {
        if (!alive) return;
        const b = data?.data?.appBrand;
        setAppBrand(b && (b.primary || b.secondary) ? { primary: b.primary || undefined, secondary: b.secondary || undefined } : null);
      })
      .catch(() => { /* keep whatever was cached from the previous session */ });
    return () => { alive = false; };
  // Depends on the identity, not the whole user object — the object is
  // replaced on unrelated profile refreshes, and this fetch has nothing to
  // gain by re-running for those.
  }, [user?.id, setAppBrand]);

  useEffect(() => {
    if (!user) { setCompanyBrand(null); return undefined; }

    // Build a quick lookup of every company the user can see, with its brand.
    const known = new Map();
    if (user.company) known.set(user.company.id, user.company);
    for (const c of user.companies || []) known.set(c.id, c);

    const isMulti = user.allCompanies || user.role === 'SUPER_ADMIN' || (user.companies?.length || 0) > 1;

    const apply = () => {
      let acting = null;
      try { acting = localStorage.getItem(ACTING_COMPANY_KEY); } catch { /* ignore */ }

      // Which company should theme the app right now?
      let effective = null;
      if (isMulti) {
        // Multi-company: only theme when focused on a specific company.
        effective = acting && acting !== 'ALL' ? known.get(acting) : null;
      } else {
        // Single-company: always their own company.
        effective = user.company || known.get(user.companyId) || null;
      }

      if (effective && (effective.brandPrimary || effective.brandSecondary)) {
        setCompanyBrand({
          primary: effective.brandPrimary || undefined,
          secondary: effective.brandSecondary || undefined,
        });
      } else {
        setCompanyBrand(null);
      }
    };

    apply();

    // React to switcher changes (same tab via custom event, other tabs via storage).
    const onChange = () => apply();
    window.addEventListener('fleetops:acting-company-changed', onChange);
    window.addEventListener('storage', onChange);
    return () => {
      window.removeEventListener('fleetops:acting-company-changed', onChange);
      window.removeEventListener('storage', onChange);
    };
  }, [user, setCompanyBrand]);

  return null;
}

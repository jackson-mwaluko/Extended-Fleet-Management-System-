import axios from 'axios';
import { geoHeaders } from '../utils/sessionGeo.js';

/**
 * Every backend route lives under /api. A VITE_API_URL given as just the
 * server ("https://x.onrender.com") gets /api added, so a build set up that
 * way still reaches /api/auth/login instead of a 404 on /auth/login.
 */
export function apiBase(raw) {
  const url = String(raw || '').trim().replace(/\/+$/, '');
  if (!url) return '/api';
  return /\/api$/i.test(url) ? url : `${url}/api`;
}

export const baseURL = apiBase(import.meta.env.VITE_API_URL);

export const api = axios.create({ baseURL, withCredentials: true });

// A stalled read must eventually release page loaders and permission guards.
// Writes (including large imports) keep their caller-defined timeout.
export const READ_TIMEOUT_MS = 30_000;
export const AUTH_TIMEOUT_MS = 15_000;

let accessToken = null;
export const setAccessToken = (token) => { accessToken = token; };
export const getAccessToken = () => accessToken;

// Lets a UI layer (the toast provider) react to API errors globally.
let onApiError = null;
export const setApiErrorHandler = (fn) => { onApiError = fn; };

// Lets the maintenance provider switch to the maintenance screen the moment
// any call is refused with 503 MAINTENANCE, instead of waiting for its poll.
let onMaintenance = null;
export const setMaintenanceHandler = (fn) => { onMaintenance = fn; };

// Attach the bearer token to every request.
// Key used by the top-bar company switcher. Kept in localStorage so the choice
// survives reloads; the backend only ever uses it to NARROW what you can see.
export const ACTING_COMPANY_KEY = 'fleetops.actingCompany';

// Read/write the acting company, plus a helper that pins single-company users
// to their own company by default so they only ever see their company's data.
export const getActingCompany = () => { try { return localStorage.getItem(ACTING_COMPANY_KEY); } catch { return null; } };
export const setActingCompany = (id) => { try { if (id) localStorage.setItem(ACTING_COMPANY_KEY, id); else localStorage.removeItem(ACTING_COMPANY_KEY); } catch { /* ignore */ } };

/*
 * Decide the default "focus" company for a user on login / session restore.
 *  - Multi-company users (allCompanies, SUPER_ADMIN, or >1 company): we DON'T
 *    force anything — we respect whatever they last chose (or ALL = everything).
 *  - Single-company users: pin to their own company so the whole app is scoped
 *    to it out of the box. They have nothing else to see anyway.
 * Returns the id that ended up active (or 'ALL').
 */
export function applyDefaultActingCompany(user) {
  if (!user) return getActingCompany() || 'ALL';
  const isMulti = user.allCompanies || user.role === 'SUPER_ADMIN' || (user.companies?.length || 0) > 1;

  const groupWide = user.allCompanies || user.role === 'SUPER_ADMIN';
  const accessible = new Set([
    user.companyId,
    ...((user.companies || []).map((c) => c.id)),
  ].filter(Boolean));

  const stored = getActingCompany();
  if (stored && stored !== 'ALL' && !groupWide && !accessible.has(stored)) {
    setActingCompany(null);
  }

  if (isMulti) {
    return getActingCompany() || 'ALL';
  }
  const own = user.companyId || user.companies?.[0]?.id || null;
  if (own) { setActingCompany(own); return own; }
  return getActingCompany() || 'ALL';
}

/** Pin focus to the sole active company when the group only has one. */
export async function syncActingCompanyFocus() {
  try {
    const { data } = await api.get('/companies', { params: { view: 'switcher' }, _silent: true });
    const companies = data?.data || [];
    if (companies.length === 1) {
      setActingCompany(companies[0].id);
      return companies[0].id;
    }
    const stored = getActingCompany();
    if (stored && stored !== 'ALL' && !companies.some((c) => c.id === stored)) {
      setActingCompany(null);
      return companies.length === 1 ? companies[0].id : 'ALL';
    }
    return stored || 'ALL';
  } catch {
    return getActingCompany() || 'ALL';
  }
}

/*
 * Session persistence.
 * The httpOnly refresh cookie is the primary mechanism. But in deployments
 * where the API sits on a different origin (or SameSite rules bite), the cookie
 * silently isn't sent and everyone gets logged out on refresh. So we keep a
 * fallback copy of the refresh token and send it in the request body when the
 * cookie route fails. Cookie-first, fallback-second.
 */
const REFRESH_KEY = 'fleetops.rt';
export const saveRefreshToken = (t) => { try { if (t) localStorage.setItem(REFRESH_KEY, t); } catch { /* ignore */ } };
export const getRefreshToken = () => { try { return localStorage.getItem(REFRESH_KEY); } catch { return null; } };
export const clearRefreshToken = () => { try { localStorage.removeItem(REFRESH_KEY); } catch { /* ignore */ } };

// Calls /auth/refresh, falling back to the stored token if the cookie fails.
export async function requestRefresh() {
  try {
    const { data } = await api.post('/auth/refresh', undefined, { _silent: true, timeout: AUTH_TIMEOUT_MS });
    if (data.data.refreshToken) saveRefreshToken(data.data.refreshToken);
    return data.data.accessToken;
  } catch (err) {
    const stored = getRefreshToken();
    if (!stored) throw err;
    const { data } = await api.post('/auth/refresh', { refreshToken: stored }, { _silent: true, timeout: AUTH_TIMEOUT_MS });
    if (data.data.refreshToken) saveRefreshToken(data.data.refreshToken);
    return data.data.accessToken;
  }
}

api.interceptors.request.use((config) => {
  if (['get', 'head', 'options'].includes(String(config.method || 'get').toLowerCase()) && !config.timeout) {
    config.timeout = READ_TIMEOUT_MS;
  }
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  if (!config.headers['X-Request-ID'] && globalThis.crypto?.randomUUID) config.headers['X-Request-ID'] = globalThis.crypto.randomUUID();
  // Where the browser is, for the activity log (utils/sessionGeo.js).
  for (const [k, v] of Object.entries(geoHeaders())) if (!config.headers[k]) config.headers[k] = v;
  try {
    const acting = localStorage.getItem(ACTING_COMPANY_KEY);
    if (acting && acting !== 'ALL') config.headers['X-Acting-Company'] = acting;
  } catch { /* localStorage unavailable — ignore */ }
  return config;
});

// On 401, try a single silent refresh then replay the request.
let refreshing = null;
api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const original = error.config;

    // V18 resilience: if PostgreSQL drops an idle/stale socket, the backend
    // returns a controlled 503 after its own read retry. Replay idempotent reads
    // once in the browser as a final transparent recovery step. Never replay
    // POST/PATCH/PUT/DELETE automatically.
    const method = String(original?.method || 'get').toLowerCase();
    const dbMessage = String(error.response?.data?.message || error.message || '');
    const transientDb = [500, 503].includes(error.response?.status)
      && /(database connection was interrupted|server has closed the connection|connection.*reset|forcibly closed)/i.test(dbMessage);
    if (original && transientDb && ['get', 'head', 'options'].includes(method) && !original._dbRetry) {
      original._dbRetry = true;
      await new Promise((resolve) => setTimeout(resolve, 250));
      return api(original);
    }

    // Public endpoints never need auth — don't attempt a refresh or redirect for them.
    const isPublicCall = original?.url?.includes('/public/');
    if (error.response?.status === 401 && !original._retry && !original.url.includes('/auth/') && !isPublicCall) {
      original._retry = true;
      try {
        refreshing = refreshing || requestRefresh();
        const newToken = await refreshing;
        refreshing = null;
        accessToken = newToken;
        original.headers.Authorization = `Bearer ${accessToken}`;
        return api(original);
      } catch (e) {
        refreshing = null;
        accessToken = null;
        clearRefreshToken();
        // Never yank a visitor off a public asset page — it's viewable signed-out.
        const onPublicPage = window.location.pathname.startsWith('/a/');
        if (!window.location.pathname.includes('/login') && !onPublicPage) window.location.href = '/login';
        return Promise.reject(e);
      }
    }
    // Surface other errors to the global toast handler (skip silent cases).
    const status = error.response?.status;
    if (status === 503 && error.response?.data?.details?.code === 'MAINTENANCE') {
      onMaintenance?.(error.response.data.details.maintenance);
      return Promise.reject(error);
    }
    // One module under maintenance: that module's pages show a notice; the rest works.
    if (status === 503 && error.response?.data?.details?.code === 'MODULE_MAINTENANCE') {
      onMaintenance?.({ ...error.response.data.details.maintenance, scope: 'module' });
      return Promise.reject(error);
    }
    const msg = error.response?.data?.message;
    const requestId = error.response?.data?.requestId || error.response?.headers?.['x-request-id'];
    // Permission (403) failures from background/incidental fetches are noise —
    // e.g. a driver's page quietly probing endpoints they cannot read. They are
    // not actionable, so we never toast them.
    const isPermissionNoise = status === 403
      && /permission|not authoris|not authoriz|forbidden|access to this/i.test(String(msg || ''));
    const isAuthCall = /\/auth\//.test(String(original?.url || ''));
    const isGateway = [502, 503, 504].includes(status);
    const onLoginPage = typeof window !== 'undefined' && window.location.pathname.includes('/login');
    const companyCode = error.response?.data?.details?.code;
    const isUnresolvedCompany = companyCode === 'NO_COMPANY_REGISTERED'
      || companyCode === 'FLEET_COMPANY_UNRESOLVED'
      || /No Fleet company could be resolved|No company is registered yet/i.test(String(msg || ''));
    // Company-resolution is an in-app empty state (especially with zero
    // companies). Never toast it — fleet pages render an in-page message —
    // and never leak it onto the public login screen after logout.
    if (onLoginPage || isUnresolvedCompany) {
      return Promise.reject(error);
    }
    if (onApiError && status && status !== 401 && !isPermissionNoise && !isGateway && !isAuthCall && !error.config?._silent) {
      const reference = status >= 500 && requestId ? ` Reference: ${requestId}` : '';
      onApiError(`${msg || 'Something went wrong. Please try again.'}${reference}`);
    }
    return Promise.reject(error);
  }
);

export default api;

// Fetches a protected file and returns an object URL for inline preview (images, PDFs).
// Caller is responsible for URL.revokeObjectURL when done.
export async function fetchBlobUrl(url) {
  // Absolute URLs (e.g. Supabase public storage) are fetched directly, without
  // the /api baseURL or auth header; local /api paths go through the client.
  if (/^https?:\/\//i.test(url)) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Failed to load file');
    return URL.createObjectURL(await res.blob());
  }
  const res = await api.get(url, { responseType: 'blob' });
  return URL.createObjectURL(res.data);
}

// Downloads a file from an authenticated endpoint and triggers a browser save.
export async function downloadFile(url, fallbackName = 'download') {
  if (/^https?:\/\//i.test(url)) {
    // Supabase public URL — fetch directly and save.
    const res = await fetch(url);
    const blobUrl = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = blobUrl; a.download = fallbackName; a.click();
    URL.revokeObjectURL(blobUrl);
    return;
  }
  const res = await api.get(url, { responseType: 'blob' });
  const disposition = res.headers['content-disposition'] || '';
  const match = disposition.match(/filename="?([^"]+)"?/);
  const name = match ? match[1] : fallbackName;
  const blobUrl = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = blobUrl; a.download = name; a.click();
  URL.revokeObjectURL(blobUrl);
}

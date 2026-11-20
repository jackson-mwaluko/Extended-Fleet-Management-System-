/*
 * The admin's QR colours and app-download rules (GET /api/settings/qr-and-app),
 * read once and shared by every page; saving in Settings updates them all.
 *   fleetQr      — colours of the truck / trailer QR labels
 *   appQr        — colours of the app-download QR and card
 *   appDownload  — { sidebar: show the card, roles: [] = everyone }
 * Empty colours fall back to the app colour.
 */
import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

export const QR_APP_DEFAULTS = { fleetQr: { primary: null, secondary: null }, appQr: { primary: null, secondary: null }, appDownload: { sidebar: true, roles: [] } };

let cache = null;
let loading = null;
const listeners = new Set();

function load() {
  if (!loading) {
    loading = api.get('/settings/qr-and-app', { _silent: true })
      .then((r) => { cache = { ...QR_APP_DEFAULTS, ...(r.data?.data || {}) }; })
      .catch(() => { cache = QR_APP_DEFAULTS; })
      .finally(() => { listeners.forEach((fn) => fn(cache)); });
  }
  return loading;
}

/** Put new values in place everywhere (after Settings saves). */
export function setQrAndApp(next) {
  cache = { ...QR_APP_DEFAULTS, ...next };
  loading = Promise.resolve();
  listeners.forEach((fn) => fn(cache));
}

export function useQrAndApp() {
  const [value, setValue] = useState(cache);
  useEffect(() => {
    listeners.add(setValue);
    if (!cache) load(); else setValue(cache);
    return () => { listeners.delete(setValue); };
  }, []);
  return value || QR_APP_DEFAULTS;
}

/** May this person see the "Get the mobile app" card? Exported for the tests. */
export function showsAppCard(settings, role) {
  const d = settings?.appDownload || QR_APP_DEFAULTS.appDownload;
  if (d.sidebar === false) return false;
  return !d.roles?.length || d.roles.includes(role);
}

/** The two colours to draw with: the admin's, or the app colour. */
export function qrColours(part, theme) {
  return { a: part?.primary || theme.palette.primary.main, b: part?.secondary || theme.palette.primary.dark };
}

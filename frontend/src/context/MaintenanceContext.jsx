import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { api, setMaintenanceHandler } from '../api/client.js';

// System maintenance status. Polled from the public status endpoint (so the
// login page sees it too) and pushed immediately whenever an API call comes
// back 503 MAINTENANCE.
const POLL_MS = 60_000;

const MaintenanceContext = createContext({ status: null, refresh: async () => null });
export const useMaintenance = () => useContext(MaintenanceContext);

export function MaintenanceProvider({ children }) {
  const [status, setStatus] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const { data } = await api.get('/public/system-status', { _silent: true });
      const next = data?.data?.maintenance || null;
      setStatus(next);
      return next;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    setMaintenanceHandler((maintenance) => {
      // A module refused: add it to the module list; the app itself stays open.
      if (maintenance?.scope === 'module') {
        setStatus((prev) => {
          const others = (prev?.scoped || []).filter((entry) => !(entry.module === maintenance.module && entry.active));
          return { ...(prev || { active: false }), scoped: [...others, { ...maintenance, active: true }] };
        });
        return;
      }
      setStatus(maintenance || { active: true });
    });
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    const onFocus = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      setMaintenanceHandler(null);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [refresh]);

  return <MaintenanceContext.Provider value={{ status, refresh }}>{children}</MaintenanceContext.Provider>;
}

/** The active maintenance window closing this module for the signed-in person, if any. */
export function moduleMaintenanceFor(status, moduleKey) {
  if (!moduleKey) return null;
  return (status?.scoped || []).find((entry) => entry.active && entry.module === moduleKey) || null;
}

/** "Tue 27 Oct 2026, 20:00 – 22:00", or open-ended when there is no end. */
export function formatMaintenanceWindow(startsAt, endsAt) {
  if (!startsAt && !endsAt) return '';
  if (!startsAt) return `until ${dayjs(endsAt).format('ddd D MMM, HH:mm')}`;
  const start = dayjs(startsAt);
  if (!endsAt) return `from ${start.format('ddd D MMM YYYY, HH:mm')}`;
  const end = dayjs(endsAt);
  return end.isSame(start, 'day')
    ? `${start.format('ddd D MMM YYYY, HH:mm')} – ${end.format('HH:mm')}`
    : `${start.format('ddd D MMM, HH:mm')} – ${end.format('ddd D MMM YYYY, HH:mm')}`;
}

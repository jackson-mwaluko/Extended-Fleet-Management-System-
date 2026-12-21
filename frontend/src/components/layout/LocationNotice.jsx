/*
 * Asks for the browser's location openly. FleetOps records where it is used
 * (activity log). The browser's own prompt can be blocked, dismissed or never
 * shown, and it used to fail silently. This notice says so and offers a button.
 * A tap on the button makes browsers show their prompt more reliably. When the
 * site is blocked, the notice says how to allow it. Nothing is blocked for
 * want of a location; "Not now" hides it for this browser tab.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Alert, Button, Stack } from '@mui/material';
import LocationIcon from '@mui/icons-material/LocationOnOutlined';
import { requestSessionLocation, sessionLocationState, subscribeSessionLocation } from '../../utils/sessionGeo.js';

const HIDE_KEY = 'fleetops.locationNotice.hidden';
// Give the browser a moment to answer (or show its prompt) before saying anything.
const SETTLE_MS = 4000;

/** Pure: what to tell the person, or null. Exported for the tests. */
export function locationMessage({ status, permission, hasFix, secure }) {
  if (hasFix) return null;
  if (!secure) {
    return { severity: 'warning', text: 'Location cannot be shared on this address because it is not secure (http). Open FleetOps through its https:// address.', button: null };
  }
  if (status === 'unsupported') return { severity: 'info', text: 'This browser cannot share its location.', button: null };
  if (status === 'denied' || permission === 'denied') {
    return {
      severity: 'warning',
      text: 'Location is blocked for FleetOps in this browser. Click the lock (or settings) icon to the left of the address, set Location to Allow, then press Try again.',
      button: 'Try again',
    };
  }
  if (status === 'unavailable') {
    return {
      severity: 'warning',
      text: 'Your device did not give a location. On Windows, turn on Settings → Privacy & security → Location and let your browser use it, then press Try again.',
      button: 'Try again',
    };
  }
  // Not answered yet: the browser has not asked, or the prompt was dismissed.
  return { severity: 'info', text: 'FleetOps records your location with what you do in the system (activity log). Allow your browser to share it.', button: 'Allow location' };
}

export default function LocationNotice() {
  useSyncExternalStore(subscribeSessionLocation, () => sessionLocationState().version, () => 0);
  const geo = sessionLocationState();
  const [settled, setSettled] = useState(false);
  const [hidden, setHidden] = useState(() => {
    try { return sessionStorage.getItem(HIDE_KEY) === '1'; } catch { return false; }
  });
  useEffect(() => {
    const t = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(t);
  }, []);
  const msg = locationMessage(geo);
  // Answered with a refusal: say so at once. Still waiting: only after a moment.
  if (hidden || !msg || (!settled && geo.status === 'pending')) return null;
  const hide = () => {
    setHidden(true);
    try { sessionStorage.setItem(HIDE_KEY, '1'); } catch { /* private mode */ }
  };
  return (
    <Alert severity={msg.severity} icon={<LocationIcon />} sx={{ mb: 2, borderRadius: '14px', alignItems: 'center' }}
      action={(
        <Stack direction="row" spacing={1}>
          {msg.button && <Button size="small" variant="contained" disableElevation onClick={requestSessionLocation} sx={{ whiteSpace: 'nowrap' }}>{msg.button}</Button>}
          <Button size="small" color="inherit" onClick={hide} sx={{ whiteSpace: 'nowrap' }}>Not now</Button>
        </Stack>
      )}>
      {msg.text}
    </Alert>
  );
}

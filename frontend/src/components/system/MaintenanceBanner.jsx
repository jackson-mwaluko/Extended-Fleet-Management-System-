import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Button } from '@mui/material';
import dayjs from 'dayjs';
import { useMaintenance, formatMaintenanceWindow } from '../../context/MaintenanceContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';

const dismissKey = (startsAt) => `fleetops.maintenanceNotice.${startsAt}`;
const wasDismissed = (startsAt) => { try { return localStorage.getItem(dismissKey(startsAt)) === '1'; } catch { return false; } };

/**
 * Announces scheduled maintenance to everyone, and reminds Super Admin that
 * maintenance mode is on (everyone else gets MaintenanceScreen instead).
 */
export default function MaintenanceBanner() {
  const { status } = useMaintenance();
  const { user } = useAuth();
  const [dismissed, setDismissed] = useState(null);
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';

  if (status?.active && isSuperAdmin) {
    return (
      <Alert
        severity="warning"
        sx={{ mb: 2, borderRadius: 2.5 }}
        action={<Button color="inherit" size="small" component={RouterLink} to="/settings">Manage</Button>}
      >
        <b>Maintenance mode is on.</b> Only Super Admins can use FleetOps until it is switched off
        {status.endsAt ? ` (planned until ${dayjs(status.endsAt).format('ddd D MMM, HH:mm')})` : ''}.
      </Alert>
    );
  }

  if (!status?.upcoming || !status.startsAt) return null;
  if (dismissed === status.startsAt || wasDismissed(status.startsAt)) return null;
  const dismiss = () => {
    try { localStorage.setItem(dismissKey(status.startsAt), '1'); } catch { /* storage blocked */ }
    setDismissed(status.startsAt);
  };
  return (
    <Alert severity="info" sx={{ mb: 2, borderRadius: 2.5 }} onClose={dismiss}>
      <b>Scheduled maintenance: {formatMaintenanceWindow(status.startsAt, status.endsAt)}.</b>{' '}
      FleetOps will be unavailable during this time.
      {status.customMessage ? ` ${status.customMessage}` : ' Please save your work before it starts.'}
    </Alert>
  );
}

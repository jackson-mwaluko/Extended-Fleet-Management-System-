import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, DialogContent, InputAdornment, List, ListItemButton, Radio, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import SearchIcon from '@mui/icons-material/Search';
import AddIcon from '@mui/icons-material/Add';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';

const pretty = (v) => String(v || '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const day = (v) => (v ? new Date(v).toLocaleDateString('en-GB') : null);

/**
 * Put an available truck (with its hooked trailer and driver) on an open trip
 * that has no truck yet. The server runs the usual availability, compliance
 * and SHEQ-hold checks, and notifies the driver, TC and Fleet managers.
 */
export default function AllocateTruckDialog({ open, onClose, vehicle, trailer, driver, onDone }) {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { can } = useFleetPermissions();
  // No waiting trip is common: let the user start a new one with this truck instead.
  const createNew = () => { onClose(); navigate(`/fleet/trips?new=1&vehicleId=${vehicle.id}`); };
  const [trips, setTrips] = useState([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !vehicle?.id) return;
    setPicked(''); setSearch(''); setError(''); setLoading(true);
    api.get(`/fleet/vehicles/${vehicle.id}/allocatable-trips`, { _silent: true })
      .then((r) => setTrips(r.data.data || []))
      .catch((e) => setError(e.response?.data?.message || 'Could not load open trips'))
      .finally(() => setLoading(false));
  }, [open, vehicle?.id]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return trips;
    return trips.filter((t) => [t.number, t.origin, t.destination, t.clientName, t.routeName, t.cargo].some((v) => String(v || '').toLowerCase().includes(q)));
  }, [trips, search]);

  const allocate = async () => {
    setSaving(true); setError('');
    try {
      await api.patch(`/fleet/trips/${picked}`, {
        vehicleId: vehicle.id,
        ...(trailer?.id ? { trailerId: trailer.id } : {}),
        ...(driver?.id ? { driverId: driver.id } : {}),
      }, { _silent: true });
      const trip = trips.find((t) => t.id === picked);
      toast.success(`${vehicle.registrationNumber} allocated to ${trip?.number || 'the trip'} — driver, TC and managers notified`);
      onDone?.(); onClose();
    } catch (e) { setError(e.response?.data?.message || 'Could not allocate the truck'); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle sx={{ fontWeight: 800 }}>Allocate {vehicle?.registrationNumber} to a trip</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Chip label={`Truck ${vehicle?.registrationNumber || '—'}`} />
            <Chip label={trailer?.registrationNumber ? `Trailer ${trailer.registrationNumber}` : 'No trailer hooked'} color={trailer ? 'default' : 'warning'} variant={trailer ? 'filled' : 'outlined'} />
            <Chip label={driver ? `Driver ${driver.displayName || driver.operationalName || driver.externalName || ''}` : 'No driver assigned'} color={driver ? 'default' : 'warning'} variant={driver ? 'filled' : 'outlined'} />
          </Stack>
          <TextField size="small" placeholder="Search trip, route, client or cargo…" value={search} onChange={(e) => setSearch(e.target.value)}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
            sx={{ '& .MuiOutlinedInput-root': { borderRadius: 999 } }} />
          {loading ? <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress size={28} /></Box> : (
            <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, maxHeight: 340, overflow: 'auto' }}>
              <List dense disablePadding>
                {visible.map((t) => (
                  <ListItemButton key={t.id} selected={picked === t.id} onClick={() => setPicked(t.id)} divider alignItems="flex-start">
                    <Radio size="small" checked={picked === t.id} sx={{ mt: -0.5, ml: -1 }} />
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                        <Typography fontWeight={800}>{t.number}</Typography>
                        <Chip size="small" variant="outlined" label={pretty(t.status)} />
                        {/* Which compliance documents the trip checks: Local or Transit. */}
                        {t.complianceOperation && <Chip size="small" color={t.complianceOperation === 'LOCAL' ? 'default' : 'info'} label={pretty(t.complianceOperation)} />}
                      </Stack>
                      <Typography variant="body2" fontWeight={700}>{t.origin || '—'} → {t.destination || '—'}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {[t.clientName, t.distanceKm ? `${Number(t.distanceKm).toLocaleString()} km` : null, t.cargo, day(t.expectedDeparture) ? `Departs ${day(t.expectedDeparture)}` : null].filter(Boolean).join(' · ') || 'No details recorded'}
                      </Typography>
                    </Box>
                  </ListItemButton>
                ))}
                {!visible.length && (
                  <Box sx={{ p: 3, textAlign: 'center' }}>
                    <Typography variant="body2" color="text.secondary">{trips.length ? 'No trip matches the search' : 'No open trips are waiting for a truck.'}</Typography>
                    {!trips.length && can('fleet.trip.create') && (
                      <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={createNew} sx={{ mt: 1.5, borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>
                        Create a new trip with this truck
                      </Button>
                    )}
                  </Box>
                )}
              </List>
            </Box>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        {can('fleet.trip.create') && !!trips.length && <Button startIcon={<AddIcon />} onClick={createNew} disabled={saving} sx={{ mr: 'auto' }}>New trip instead</Button>}
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={!picked || saving} onClick={allocate} startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}>
          Allocate truck
        </Button>
      </DialogActions>
    </Dialog>
  );
}

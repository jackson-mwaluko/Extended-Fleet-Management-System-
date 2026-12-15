import { useState } from 'react';
import { Alert, Button, DialogContent, Divider, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import { Dialog, DialogActions, DialogTitle } from '../../../components/common/ModernDialog.jsx';
import { api } from '../../../api/client.js';

export default function PreTripInspectionDialog({ trip, onClose, onSaved }) {
  const [inspection, setInspection] = useState(trip.preTripInspection);
  const [answers, setAnswers] = useState(() => Object.fromEntries(
    (trip.preTripInspection?.status === 'BLOCKED' ? trip.preTripInspection.results : []).map((row) => [row.id, row.value]),
  ));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState(trip.preTripInspection?.status === 'BLOCKED');

  async function save() {
    setBusy(true);
    setError('');
    try {
      if (!inspection) {
        const { data } = await api.post('/fleet/safety/inspections', { companyId: trip.companyId, tripId: trip.id }, { _silent: true });
        setInspection(data.data);
        return;
      }
      const results = inspection.results.map((row) => ({ id: row.id, value: answers[row.id] }));
      const { data } = await api.post(`/fleet/safety/inspections/${inspection.id}/submit`, { results }, { _silent: true });
      setBlocked(data.data.status === 'BLOCKED');
      onSaved(data.data.status);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the inspection');
    } finally {
      setBusy(false);
    }
  }

  const complete = !!inspection?.results.length && inspection.results.every((row) => answers[row.id]);

  return (
    <Dialog open fullWidth maxWidth="sm" onClose={busy ? undefined : onClose}>
      <DialogTitle icon={FactCheckIcon} subtitle={trip.shipmentNumber || trip.number}>Pre-trip safety inspection</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}
        {blocked && <Alert severity="error" sx={{ mb: 1.5 }}>Correct the failed critical checks before departure.</Alert>}
        {!inspection ? <Typography variant="body2">Inspect the assigned truck, trailer, and driver before recording the results.</Typography> : (
          <Stack spacing={0.75} divider={<Divider />}>
            {inspection.results.map((row) => (
              <Stack key={row.id} direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ py: 0.5 }}>
                <Typography variant="body2">
                  {row.label}{row.critical && <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>Critical</Typography>}
                </Typography>
                <ToggleButtonGroup exclusive size="small" value={answers[row.id] || null}
                  onChange={(_, value) => setAnswers((current) => ({ ...current, [row.id]: value }))}>
                  <ToggleButton value="PASS" color="success" aria-label={`${row.label} pass`}>Pass</ToggleButton>
                  <ToggleButton value="FAIL" color="error" aria-label={`${row.label} fail`}>Fail</ToggleButton>
                </ToggleButtonGroup>
              </Stack>
            ))}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Close</Button>
        <Button variant="contained" onClick={save} disabled={busy || (!!inspection && !complete)}>
          {busy ? 'Saving…' : inspection ? 'Submit inspection' : 'Start inspection'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/*
 * "Send to workshop" from another department: a SHEQ NCR, corrective action or
 * failed inspection item (POST /workshop/sheq-requests), or a failed compliance
 * inspection (POST /workshop/compliance-requests). The workshop request is
 * opened once per record; sending again shows the same job card.
 */
import { useEffect, useState } from 'react';
import { Alert, Autocomplete, Button, Chip, DialogContent, FormControlLabel, MenuItem, Stack, Switch, TextField, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';

const IMPACTS = [
  ['MONITOR', 'Can keep working'], ['RESTRICTED', 'Can work with limits'], ['TRIP_BLOCKER', 'No new trips until fixed'], ['GROUNDED', 'Off the road'],
];
const btn = { textTransform: 'none', fontWeight: 800, borderRadius: '10px' };

let vehicleCache = null;
async function loadTrucks() {
  if (vehicleCache) return vehicleCache;
  const { data } = await api.get('/workshop/vehicles', { _silent: true });
  vehicleCache = data.data || [];
  return vehicleCache;
}

/** The job card a record already has: a chip that names it. */
export function WorkshopJobChip({ job }) {
  if (!job) return null;
  return <Chip size="small" icon={<BuildIcon />} label={`${job.jobNumber} · ${String(job.status).toLowerCase().replace(/_/g, ' ')}`} sx={{ fontWeight: 700 }} />;
}

/**
 * kind: NCR | CORRECTIVE_ACTION | INSPECTION_FINDING | COMPLIANCE.
 * For COMPLIANCE pass documentId (optional) and a defect the user can edit.
 */
export default function SendToWorkshopDialog({ kind, recordId, label, vehicleId = null, defect = '', documentId = null, onClose, onDone }) {
  const { toast } = useToast();
  const [trucks, setTrucks] = useState([]);
  const [f, setF] = useState({ vehicle: null, impact: '', defect, blocksTrip: true });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    loadTrucks().then((list) => { setTrucks(list); if (vehicleId) setF((x) => ({ ...x, vehicle: list.find((v) => v.id === vehicleId) || null })); })
      .catch((e) => toast.error(e.response?.data?.message || 'Could not load trucks'));
  }, [vehicleId, toast]);
  const compliance = kind === 'COMPLIANCE';
  const ready = (f.vehicle || (vehicleId && !compliance)) && (!compliance || f.defect.trim());
  const send = async () => {
    setBusy(true);
    try {
      const { data } = compliance
        ? await api.post('/workshop/compliance-requests', { vehicleId: f.vehicle?.id || vehicleId, documentId, defect: f.defect, blocksTrip: f.blocksTrip, operationalImpact: f.impact || undefined }, { _silent: true })
        : await api.post('/workshop/sheq-requests', { kind, id: recordId, vehicleId: f.vehicle?.id || vehicleId || undefined, operationalImpact: f.impact || undefined }, { _silent: true });
      const { job, created } = data.data;
      toast.success(created ? `Workshop job ${job.jobNumber} opened` : `Already with the workshop as ${job.jobNumber}`);
      onDone?.(job);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not send it to the workshop'); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>Send to the workshop</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5} sx={{ pt: 1 }}>
          {label && <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>{label}</Typography>}
          <Autocomplete size="small" options={trucks} value={f.vehicle} onChange={(_, v) => setF({ ...f, vehicle: v })}
            getOptionLabel={(o) => o.registrationNumber || ''} isOptionEqualToValue={(a, b) => a.id === b.id}
            renderInput={(p) => <TextField {...p} label="Truck" helperText={vehicleId ? 'Taken from the record; change it if needed' : 'The truck that needs the repair'} />} />
          {compliance && <TextField size="small" multiline minRows={2} label="What failed the inspection?" value={f.defect} onChange={(e) => setF({ ...f, defect: e.target.value })} />}
          <TextField size="small" select label="Can the truck keep working?" value={f.impact} onChange={(e) => setF({ ...f, impact: e.target.value })} helperText="Leave blank to judge it from the severity">
            <MenuItem value="">Judge from the severity</MenuItem>
            {IMPACTS.map(([k, t]) => <MenuItem key={k} value={k}>{t}</MenuItem>)}
          </TextField>
          {compliance && <FormControlLabel control={<Switch checked={f.blocksTrip} onChange={(e) => setF({ ...f, blocksTrip: e.target.checked })} />} label="Block trips until it is repaired" />}
          <Alert severity="info">{compliance ? 'Compliance is told when the repair is released, so the inspection or certificate can continue.' : 'SHEQ tests and releases the truck after the repair.'}</Alert>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={!ready || busy} onClick={send} sx={btn}>Send to workshop</Button>
      </DialogActions>
    </Dialog>
  );
}

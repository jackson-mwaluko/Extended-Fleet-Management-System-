import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, DialogContent, Grid, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import DoneAllIcon from '@mui/icons-material/DoneAllRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';

/*
 * The list SHEQ starts from, and what this dialog falls back to if the active
 * checklist cannot be fetched. SHEQ now owns the real list (Fleet > SHEQ >
 * Checklists); the server resolves it per company and the dialog renders
 * whatever comes back, so adding a question no longer needs a release.
 *
 * Kept here, unchanged, so a driver on a flaky connection still gets a usable
 * form rather than an empty one.
 */
export const POST_TRIP_ITEMS = [
  ['Brakes', 'SERVICE_BRAKES', 'Service brakes'], ['Brakes', 'PARKING_BRAKE', 'Parking brake'], ['Steering', 'STEERING', 'Steering'],
  ['Tyres', 'TYRES_FRONT_LEFT', 'Front-left tyre'], ['Tyres', 'TYRES_FRONT_RIGHT', 'Front-right tyre'], ['Tyres', 'TYRES_REAR', 'Rear tyres'],
  ['Engine', 'ENGINE', 'Engine condition'], ['Engine', 'OIL_LEAK', 'Oil leaks'], ['Engine', 'COOLANT', 'Coolant system'], ['Suspension', 'SUSPENSION', 'Suspension'],
  ['Lights & Electrical', 'HEADLIGHTS', 'Headlights'], ['Lights & Electrical', 'BRAKE_LIGHTS', 'Brake lights'], ['Lights & Electrical', 'INDICATORS', 'Indicators'], ['Lights & Electrical', 'BATTERY', 'Battery'], ['Lights & Electrical', 'DASHBOARD_WARNINGS', 'Dashboard warning lights'],
  ['Body', 'MIRRORS', 'Mirrors'], ['Body', 'WINDSCREEN', 'Windscreen'], ['Body', 'DOORS', 'Doors'],
  ['Safety Equipment', 'FIRE_EXTINGUISHER', 'Fire extinguisher'], ['Safety Equipment', 'TRIANGLES', 'Reflective triangles'], ['Safety Equipment', 'FIRST_AID', 'First aid kit'],
].map(([section, itemCode, label]) => ({ section, itemCode, label, answerType: 'RATING', rating: '', works: '', notes: '' }))
  .concat([{ section: 'Readings', itemCode: 'END_ODOMETER', label: 'Odometer at the end of the trip (km)', answerType: 'ODOMETER', value: '', notes: '' }]);

/** A question answered with a number rather than a 1-5 rating. These go into the vehicle logbook. */
export const isReading = (row) => (row?.answerType || 'RATING') !== 'RATING';
const UNIT = { ODOMETER: 'km', FUEL_LITRES: 'L', OIL_LITRES: 'L' };

const btnSx = { borderRadius: 3, textTransform: 'none', fontWeight: 800 };

/**
 * Post-trip truck condition checklist. The driver submits their own
 * (`onBehalf` false); TC and above can complete it for the driver. Until it is
 * submitted the truck stays in Inspection Pending and cannot take a new trip.
 */
export default function PostTripChecklistDialog({ inspection, onBehalf = false, submitUrl, onClose, onDone, L = (s) => s }) {
  const toast = useToast();
  const [definition, setDefinition] = useState(POST_TRIP_ITEMS);
  const [items, setItems] = useState(POST_TRIP_ITEMS);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [source, setSource] = useState(null);

  // Ask the server what this company's checklist is right now. A driver on a
  // flaky connection keeps the built-in list rather than an empty form.
  useEffect(() => {
    let live = true;
    setNotes('');
    (async () => {
      let rows = POST_TRIP_ITEMS;
      let from = 'BUILT_IN';
      try {
        const { data } = await api.get('/fleet/checklists/active', { params: { kind: 'POST_TRIP' }, _silent: true });
        const fetched = (data?.data?.items || []).map((item) => ({
          section: item.section || 'General',
          itemCode: item.code,
          label: item.label,
          critical: !!item.critical,
          requiresNote: !!item.requiresNote,
          answerType: item.answerType || 'RATING',
          rating: '', works: '', value: '', notes: '',
        }));
        if (fetched.length) { rows = fetched; from = data.data.source; }
      } catch { /* keep the built-in list */ }
      if (!live) return;
      setDefinition(rows);
      setItems(rows.map((row) => ({ ...row })));
      setSource(from);
    })();
    return () => { live = false; };
  }, [inspection?.id]);

  const update = (idx, patch) => setItems((rows) => rows.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  // Everything checked and working: 5/5 and "works" on every row, notes kept.
  // Readings (odometer, fuel…) are left as typed: they are numbers, not "fine".
  const markAllFine = () => setItems((rows) => rows.map((row) => (isReading(row) ? row : { ...row, rating: 5, works: true })));
  const rated = items.filter((x) => !isReading(x));
  // An item SHEQ marked note-required cannot be reported broken in silence.
  const missingNote = rated.find((x) => x.requiresNote && (Number(x.rating) <= 2 || x.works === false) && !String(x.notes || '').trim());
  const allFine = rated.every((x) => Number(x.rating) === 5 && x.works === true);
  const hasFindings = rated.some((x) => (x.rating !== '' && Number(x.rating) <= 2) || x.works === false);
  const badReading = (x) => x.value === '' || x.value == null || !Number.isFinite(Number(String(x.value).replace(/,/g, ''))) || Number(String(x.value).replace(/,/g, '')) < 0;

  const submit = async () => {
    const incomplete = rated.find((x) => !Number.isInteger(Number(x.rating)) || Number(x.rating) < 1 || Number(x.rating) > 5 || typeof x.works !== 'boolean');
    if (incomplete) return toast.error(L('Please rate every checklist item and confirm whether it works.'));
    const unread = items.find((x) => isReading(x) && badReading(x));
    if (unread) return toast.error(`${L(unread.label)}: ${L('enter the number (0 if none).')}`);
    if (missingNote) return toast.error(`${L(missingNote.label)}: ${L('add a note explaining the problem before submitting.')}`);
    setSaving(true);
    try {
      const { data: r } = onBehalf
        ? await api.post(submitUrl || `/fleet/post-trip-inspections/${inspection.id}/submit`, { notes, items }, { _silent: true })
        : await api.post('/fleet/me/post-trip-inspection', { inspectionId: inspection.id, notes, items }, { _silent: true });
      toast.success(L('Truck condition report submitted to SHEQ. The truck stays unavailable until SHEQ review is complete.'));
      onDone?.(r.data);
    } catch (e) { toast.error(e.response?.data?.message || L('Could not submit truck condition check')); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open={!!inspection} disableEscapeKeyDown={!onClose} onClose={() => !saving && onClose?.()} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
      <DialogTitle sx={{ fontWeight: 900, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <Box sx={{ flex: 1, minWidth: 200 }}>{L('Post-trip Truck Condition Check')}</Box>
        <Button size="small" variant={allFine ? 'contained' : 'outlined'} color="success" startIcon={<DoneAllIcon />} onClick={markAllFine} disabled={saving} sx={btnSx}>
          {L('Mark all as fine')}
        </Button>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Alert severity="warning">
            <strong>{inspection?.trip?.number || L('Completed route')}:</strong> {L('this truck remains unavailable until SHEQ reviews your report. Rate every item 1–5: 5 Excellent, 4 Good, 3 Attention soon, 2 Maintenance required, 1 Unsafe / critical. If everything is fine, use Mark all as fine and change only what is not.')}
          </Alert>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Chip icon={<LocalShippingIcon />} label={inspection?.vehicle?.registrationNumber || L('Truck')} />
            <Chip icon={<RouteIcon />} label={inspection?.trip ? `${inspection.trip.origin || '—'} → ${inspection.trip.destination || '—'}` : L('Completed route')} />
            {onBehalf && inspection?.driver?.name && <Chip icon={<PersonIcon />} label={`${L('Driver')}: ${inspection.driver.name}`} />}
          </Stack>
          {definition.map((base, idx) => {
            const row = items[idx] || base;
            const sectionChanged = idx === 0 || definition[idx - 1].section !== base.section;
            return (
              <Box key={base.itemCode}>
                {sectionChanged && <Typography variant="subtitle2" fontWeight={900} color="primary.main" sx={{ mt: idx ? 1 : 0, mb: 0.7 }}>{L(base.section)}</Typography>}
                {isReading(base) ? (
                  <Grid container spacing={1} alignItems="center" sx={{ mb: 1 }}>
                    <Grid item xs={12} md={4}>
                      <Typography variant="body2" fontWeight={750}>{L(base.label)}</Typography>
                      <Typography variant="caption" color="text.secondary">{L('Goes into the vehicle logbook for this trip')}</Typography>
                    </Grid>
                    <Grid item xs={12} md={4}>
                      <TextField size="small" fullWidth label={L('Reading')} value={row.value ?? ''} inputProps={{ inputMode: 'decimal', 'aria-label': L(base.label) }}
                        onChange={(e) => update(idx, { value: e.target.value })}
                        InputProps={{ endAdornment: UNIT[base.answerType] ? <Typography variant="body2" color="text.secondary">{UNIT[base.answerType]}</Typography> : null }}
                        error={row.value !== '' && row.value != null && badReading(row)} />
                    </Grid>
                    <Grid item xs={12} md={4}>
                      <TextField size="small" fullWidth label={L('Note (optional)')} value={row.notes || ''} onChange={(e) => update(idx, { notes: e.target.value })} />
                    </Grid>
                  </Grid>
                ) : (
                <Grid container spacing={1} alignItems="center" sx={{ mb: 1 }}>
                  <Grid item xs={12} md={4}>
                    <Typography variant="body2" fontWeight={750}>
                      {L(base.label)}
                      {base.critical && <Chip size="small" color="error" variant="outlined" label={L('Critical')} sx={{ ml: 0.75, height: 18, fontWeight: 800 }} />}
                    </Typography>
                  </Grid>
                  <Grid item xs={6} md={2}>
                    <TextField select size="small" fullWidth label={L('Rating')} value={row.rating} onChange={(e) => update(idx, { rating: e.target.value === '' ? '' : Number(e.target.value) })}>
                      <MenuItem value="">{L('Select')}</MenuItem>
                      {[5, 4, 3, 2, 1].map((v) => <MenuItem key={v} value={v}>{v}/5</MenuItem>)}
                    </TextField>
                  </Grid>
                  <Grid item xs={6} md={2}>
                    <TextField select size="small" fullWidth label={L('Works?')} value={row.works === '' ? '' : String(row.works)} onChange={(e) => update(idx, { works: e.target.value === '' ? '' : e.target.value === 'true' })}>
                      <MenuItem value="">{L('Select')}</MenuItem>
                      <MenuItem value="true">{L('Yes')}</MenuItem>
                      <MenuItem value="false">{L('No')}</MenuItem>
                    </TextField>
                  </Grid>
                  <Grid item xs={12} md={4}>
                    <TextField
                      size="small" fullWidth
                      label={base.requiresNote ? L('Note (required if not fine)') : L('Note if attention is needed')}
                      value={row.notes}
                      onChange={(e) => update(idx, { notes: e.target.value })}
                      error={base.requiresNote && (Number(row.rating) <= 2 || row.works === false) && !String(row.notes || '').trim()}
                    />
                  </Grid>
                </Grid>
                )}
              </Box>
            );
          })}
          <TextField fullWidth multiline minRows={2} label={onBehalf ? L('Notes (who checked the truck, what was found)') : L('Overall driver notes')} value={notes} onChange={(e) => setNotes(e.target.value)} />
          {hasFindings && <Alert severity="error">{L('Items rated 1–2 or marked Not Working will be reviewed by SHEQ before any Workshop referral. Critical brake or steering defects must keep the truck grounded.')}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        {onClose && <Button onClick={onClose} disabled={saving} sx={btnSx}>{L('Later')}</Button>}
        <Button variant="contained" color="primary" disabled={saving} onClick={submit} sx={btnSx}>
          {saving ? L('Submitting…') : L('Submit truck condition check')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

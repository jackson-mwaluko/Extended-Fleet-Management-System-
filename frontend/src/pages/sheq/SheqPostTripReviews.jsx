import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, DialogContent, FormControlLabel, Skeleton, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import HealthAndSafetyRoundedIcon from '@mui/icons-material/HealthAndSafetyRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import BuildRoundedIcon from '@mui/icons-material/BuildRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import ReportProblemRoundedIcon from '@mui/icons-material/ReportProblemRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck, Glass, Hero, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { EmptyQueue, Kpi, Pill, RecordCard, pillBtnSx } from './sheqDeck.jsx';
import PostTripChecklistDialog from '../../components/fleet/PostTripChecklistDialog.jsx';

const DECIDERS = ['SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'GENERAL_MANAGER', 'GCEO'];

export default function SheqPostTripReviews() {
  const { toast } = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [defect, setDefect] = useState('');
  const [safetyCritical, setSafetyCritical] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checklist, setChecklist] = useState(null);
  const [picked, setPicked] = useState({});
  const [bulkBusy, setBulkBusy] = useState(false);
  const [skipReport, setSkipReport] = useState(null);

  // A report is bulk-clearable only when the driver reported nothing wrong.
  const isClean = (inspection) => inspection.status === 'SUBMITTED' && !(inspection.items || []).some((item) => item.maintenanceRequired);
  const clean = rows.filter(isClean);
  const unwell = rows.filter((r) => r.status === 'SUBMITTED' && (r.items || []).some((item) => item.maintenanceRequired));
  const pickedIds = Object.keys(picked).filter((id) => picked[id] && clean.some((c) => c.id === id));

  const load = useCallback(async () => {
    setLoading(true);
    try { const { data } = await api.get('/sheq/post-trip-reviews', { _silent: true }); setRows(data?.data || []); setPicked({}); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not load post-trip truck reviews'); }
    finally { setLoading(false); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  /* Clear the clean reports. The server re-checks every row and refuses any
     with a driver-reported defect, so the worst a stale screen can do is skip. */
  const bulkClear = async (ids) => {
    setBulkBusy(true);
    try {
      const { data } = await api.post('/sheq/post-trip-reviews/bulk-clear', ids ? { ids } : {}, { _silent: true });
      const { cleared = [], skipped = [] } = data?.data || {};
      if (cleared.length) toast.success(`${cleared.length} truck${cleared.length === 1 ? '' : 's'} cleared by SHEQ and returned to Fleet for allocation.`);
      if (skipped.length) {
        setSkipReport(skipped);
        if (!cleared.length) toast.error(`Nothing was cleared — ${skipped.length} report${skipped.length === 1 ? '' : 's'} need individual review.`);
      }
      await load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not clear the selected reports'); }
    finally { setBulkBusy(false); }
  };

  const openDecision = (inspection, decision) => {
    setDialog({ inspection, decision }); setReviewNotes(''); setDefect(''); setSafetyCritical(false);
  };
  const save = async () => {
    const { inspection, decision } = dialog;
    const findings = (inspection.items || []).filter((item) => item.maintenanceRequired);
    if (decision === 'CLEAR_TO_FLEET' && findings.length && !reviewNotes.trim()) return toast.error('Add SHEQ review notes before clearing reported defects.');
    if (decision === 'SEND_TO_WORKSHOP' && !findings.length && !defect.trim()) return toast.error('Describe the defect SHEQ found.');
    setSaving(true);
    try {
      const { data } = await api.post(`/sheq/post-trip-reviews/${inspection.id}/decision`, { decision, reviewNotes: reviewNotes.trim(), defect: defect.trim(), safetyCritical }, { _silent: true });
      if (decision === 'CLEAR_TO_FLEET') toast.success(`${inspection.vehicle?.registrationNumber || 'Truck'} cleared by SHEQ and returned to Fleet${data.data?.vehicleStatus === 'AVAILABLE' ? ' for allocation' : ''}.`);
      else toast.success(`Workshop job ${data.data?.workshopJob?.jobNumber || ''} opened. Truck remains unavailable until repair and SHEQ release.`);
      setDialog(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save SHEQ decision'); }
    finally { setSaving(false); }
  };

  return (
    <Deck label="SHEQ post-trip truck reviews">
      <Hero compact kicker="SHEQ · Fleet safety" title="Post-trip truck reviews"
        lede={rows.length ? `${rows.length} completed trip truck${rows.length === 1 ? '' : 's'} waiting for SHEQ. Complete any missing checklist, then review and clear it or route defects to Workshop.` : 'Review every truck condition report after a completed trip before Fleet can allocate the truck again.'}
        status={!loading && <StatusPill label={rows.length ? `${rows.length} waiting` : 'All reviewed'} tone={rows.length ? 'warning' : 'success'} pulse={rows.length > 0} />}
        refreshing={loading} onRefresh={load} refreshLabel="Refresh post-trip reviews" />
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
        <Kpi icon={HealthAndSafetyRoundedIcon} tone={rows.length ? 'warning' : 'success'} label="Waiting for SHEQ" value={rows.length} hint="Truck unavailable pending review" />
        <Kpi icon={ReportProblemRoundedIcon} tone={rows.some((r) => r.items?.some((x) => x.critical)) ? 'error' : 'info'} label="Critical reports" value={rows.filter((r) => r.items?.some((x) => x.critical)).length} hint="Unsafe or critical items" />
        <Kpi icon={LocalShippingRoundedIcon} tone={unwell.length ? 'error' : 'success'} label="Reported not in order" value={unwell.length} hint="Needs a SHEQ decision one by one" />
      </Box>
      {clean.length > 0 && (
        <Glass sx={{ p: { xs: 1.5, sm: 1.75 }, mb: 1.5 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} alignItems={{ sm: 'center' }} justifyContent="space-between">
            <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
              <Checkbox
                checked={pickedIds.length === clean.length}
                indeterminate={pickedIds.length > 0 && pickedIds.length < clean.length}
                onChange={(e) => setPicked(e.target.checked ? Object.fromEntries(clean.map((c) => [c.id, true])) : {})}
                inputProps={{ 'aria-label': 'Select every report the driver signed off as clean' }}
              />
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontWeight: 750, fontSize: 14 }}>
                  {clean.length} report{clean.length === 1 ? '' : 's'} signed off clean by the driver
                </Typography>
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
                  {unwell.length
                    ? `${unwell.length} other report${unwell.length === 1 ? '' : 's'} reported a defect and will be skipped — review those individually.`
                    : 'No reported defects in the queue.'}
                </Typography>
              </Box>
            </Stack>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button variant="outlined" disabled={bulkBusy || !pickedIds.length} onClick={() => bulkClear(pickedIds)} sx={pillBtnSx}>
                Clear selected{pickedIds.length ? ` (${pickedIds.length})` : ''}
              </Button>
              <Button variant="contained" color="success" disableElevation disabled={bulkBusy}
                startIcon={bulkBusy ? <CircularProgress size={16} color="inherit" /> : <CheckCircleRoundedIcon />}
                onClick={() => bulkClear(null)} sx={pillBtnSx}>
                Mark all clean as fine
              </Button>
            </Stack>
          </Stack>
        </Glass>
      )}

      {skipReport?.length > 0 && (
        <Alert severity="warning" sx={{ borderRadius: '16px', mb: 1.5 }} onClose={() => setSkipReport(null)}>
          <Typography sx={{ fontWeight: 750, fontSize: 13.5, mb: 0.5 }}>
            {skipReport.length} report{skipReport.length === 1 ? '' : 's'} skipped — not cleared
          </Typography>
          <Stack spacing={0.3}>
            {skipReport.map((row) => (
              <Typography key={row.id} sx={{ fontSize: 12.5 }}>
                <b>{row.registrationNumber}</b> — {row.reason}
              </Typography>
            ))}
          </Stack>
        </Alert>
      )}

      <Glass>
        <Stack spacing={1.1} sx={{ p: { xs: 1.25, sm: 1.75 } }}>
          {loading && !rows.length ? [0, 1, 2].map((key) => <Skeleton key={key} variant="rounded" height={120} sx={{ borderRadius: '18px' }} />)
            : rows.length ? rows.map((inspection, index) => {
              if (inspection.status === 'PENDING') return <RecordCard key={inspection.id} index={index} accent="#7c3aed"
                meta={<><Pill icon={LocalShippingRoundedIcon}>{inspection.vehicle?.registrationNumber || 'Truck'}</Pill><Pill color="#64748b">{inspection.trip?.number || 'Completed trip'}</Pill><Chip size="small" label="Checklist needed" color="warning" /></>}
                title={inspection.driver?.name || 'Driver'} body={`${new Date(inspection.createdAt).toLocaleString()} · completed route awaiting SHEQ condition check`}
                actions={<Button variant="contained" disableElevation startIcon={<HealthAndSafetyRoundedIcon />} onClick={() => setChecklist(inspection)} sx={pillBtnSx}>Complete SHEQ checklist</Button>} />;
              const findings = (inspection.items || []).filter((item) => item.maintenanceRequired);
              const critical = findings.some((item) => item.critical);
              return <RecordCard key={inspection.id} index={index} accent={critical ? '#dc2626' : findings.length ? '#d97706' : '#2563eb'}
                meta={<><Pill icon={LocalShippingRoundedIcon}>{inspection.vehicle?.registrationNumber || 'Truck'}</Pill><Pill color={critical ? '#dc2626' : '#64748b'}>{inspection.trip?.number || 'Completed trip'}</Pill><Chip size="small" label={`${inspection.overallRating ?? '—'}/5 overall`} color={critical ? 'error' : findings.length ? 'warning' : 'default'} /></>}
                title={inspection.driver?.name || 'Driver condition report'}
                body={`${new Date(inspection.submittedAt || inspection.createdAt).toLocaleString()} · ${findings.length ? `${findings.length} reported finding(s)` : 'No driver-reported defects'}`}
                pills={<Stack direction="row" spacing={0.6} flexWrap="wrap" useFlexGap>{findings.length ? findings.map((item) => <Chip key={item.id} size="small" color={item.critical ? 'error' : 'warning'} label={`${item.label} · ${item.rating}/5${item.notes ? ` · ${item.notes}` : ''}`} />) : <Chip size="small" color="success" label="Checklist reports all items working" />}
                  {/* Readings the driver gave; they are already in the Vehicle Logbook. */}
                  {(inspection.items || []).filter((item) => item.answerType && item.answerType !== 'RATING' && item.value != null).map((item) => (
                    <Chip key={item.id} size="small" variant="outlined" label={`${item.label}: ${Number(item.value).toLocaleString()}${{ ODOMETER: ' km', FUEL_LITRES: ' L', OIL_LITRES: ' L' }[item.answerType] || ''}`} />
                  ))}</Stack>}
                actions={<>
                  {!findings.length && (
                    <FormControlLabel sx={{ mr: 0.5 }} control={<Checkbox size="small" checked={!!picked[inspection.id]}
                      onChange={(e) => setPicked((prev) => ({ ...prev, [inspection.id]: e.target.checked }))} />}
                      label={<Typography sx={{ fontSize: 12.5, fontWeight: 650 }}>Select</Typography>} />
                  )}
                  <Button variant="contained" color="success" disableElevation startIcon={<CheckCircleRoundedIcon />} onClick={() => openDecision(inspection, 'CLEAR_TO_FLEET')} sx={pillBtnSx}>Clear to Fleet</Button>
                  <Button variant="outlined" color="error" startIcon={<BuildRoundedIcon />} onClick={() => openDecision(inspection, 'SEND_TO_WORKSHOP')} sx={pillBtnSx}>Send to Workshop</Button>
                </>} />;
            }) : <EmptyQueue icon={CheckCircleRoundedIcon} title="No truck reports waiting for SHEQ" text="Every post-trip report is held here until reviewed and cleared or referred for repair." />}
        </Stack>
      </Glass>

      {checklist && <PostTripChecklistDialog inspection={checklist} onBehalf submitUrl={`/sheq/post-trip-reviews/${checklist.id}/submit-checklist`}
        onClose={() => setChecklist(null)} onDone={() => { setChecklist(null); load(); }} />}

      <Dialog open={!!dialog} onClose={() => !saving && setDialog(null)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: '22px' } }}>
        {dialog && (() => {
          const findings = (dialog.inspection.items || []).filter((item) => item.maintenanceRequired);
          const clearing = dialog.decision === 'CLEAR_TO_FLEET';
          return <>
            <DialogTitle sx={{ fontWeight: 850 }}>{clearing ? 'SHEQ clear to Fleet' : 'Send truck to Workshop'} · {dialog.inspection.vehicle?.registrationNumber || 'Truck'}</DialogTitle>
            <DialogContent dividers><Stack spacing={1.5}>
              <Alert severity={clearing ? 'success' : 'warning'}>
                {clearing ? 'SHEQ accepts responsibility for the truck condition and returns it to Fleet. Fleet can allocate it when no other hold remains.' : 'A Workshop job will be opened. The truck stays unavailable until repair and a separate SHEQ test and release.'}
              </Alert>
              {findings.length > 0 && <Box><Typography fontWeight={800} mb={0.75}>Driver reported</Typography><Stack spacing={0.5}>{findings.map((item) => <Typography key={item.id} variant="body2">• {item.label}: {item.rating}/5, {item.works ? 'working' : 'not working'}{item.notes ? ` — ${item.notes}` : ''}</Typography>)}</Stack></Box>}
              {clearing ? <TextField multiline minRows={3} label={findings.length ? 'SHEQ review notes (required when overriding reported defects)' : 'SHEQ review notes (optional)'} value={reviewNotes} onChange={(e) => setReviewNotes(e.target.value)} /> : <>
                <TextField multiline minRows={3} label="Defect / repair instruction" value={defect} onChange={(e) => setDefect(e.target.value)} helperText={!findings.length ? 'Required because the driver checklist did not report a defect.' : 'Add specific Workshop instructions if needed.'} />
                <FormControlLabel control={<Checkbox checked={safetyCritical} onChange={(e) => setSafetyCritical(e.target.checked)} disabled={findings.some((item) => item.critical)} />} label="Treat SHEQ finding as safety-critical and ground the truck" />
                {findings.some((item) => item.critical) && <Alert severity="error">A checklist item is marked critical. The Workshop job will ground the truck.</Alert>}
              </>}
            </Stack></DialogContent>
            <DialogActions sx={{ p: 2 }}><Button disabled={saving} onClick={() => setDialog(null)}>Cancel</Button><Button variant="contained" color={clearing ? 'success' : 'error'} disabled={saving || (clearing && findings.length > 0 && !reviewNotes.trim()) || (!clearing && !findings.length && !defect.trim())} onClick={save} startIcon={saving ? <CircularProgress size={16} color="inherit" /> : clearing ? <CheckCircleRoundedIcon /> : <BuildRoundedIcon />}>{clearing ? 'Clear truck to Fleet' : 'Create Workshop job'}</Button></DialogActions>
          </>;
        })()}
      </Dialog>
    </Deck>
  );
}

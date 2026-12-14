import { useEffect, useState, useCallback } from 'react';
import {
  Box, Card, CardContent, Grid, Chip, Typography, Stack, Button, Tabs, Tab, Divider, Avatar, Table, TableHead, TableRow, TableCell, TableBody, TextField, MenuItem, Alert, Tooltip, LinearProgress, Paper, DialogContent,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import ArrowBackIcon from '@mui/icons-material/ArrowBackOutlined';
import AddIcon from '@mui/icons-material/Add';
import LockOpenIcon from '@mui/icons-material/LockOpenOutlined';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { usePrompt } from '../../context/ConfirmContext.jsx';
import { pretty, money } from './_shared.js';
import { scoreColor, statusColor } from './TripCloseout.jsx';
import { blobErrorMessage, downloadBlob } from '../../utils/downloadBlob.js';
import { pageSx } from './_ui.jsx';

const fmt = (d) => (d ? new Date(d).toLocaleString() : '—');
const VIOLATION_TYPES = ['OVERSPEEDING', 'HARSH_BRAKING', 'NIGHT_DRIVING', 'EXCESSIVE_IDLING', 'CONTINUOUS_DRIVING_24H', 'CONTINUOUS_DRIVING_10H', 'NO_GO_ZONE', 'UNAUTHORIZED_PARKING', 'OTHER'];

// The sign-off action available at each pending status.
const STAGE_ACTION = {
  AWAITING_DRIVER: { label: 'Confirm trip details', needs: 'isDriver' },
  AWAITING_TRACKING: { label: 'Verify tracking', needs: 'tracking' },
  AWAITING_TC: { label: 'TC review', needs: 'review' },
  AWAITING_SHEQ: { label: 'SHEQ review', needs: 'review' },
  AWAITING_MANAGEMENT: { label: 'Approve & close', needs: 'close' },
};

export default function TripCloseoutDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { toast } = useToast();
  const ask = usePrompt();
  const [data, setData] = useState(null);
  const [tab, setTab] = useState(0);
  const [busy, setBusy] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  const load = useCallback(async () => {
    try { const r = await api.get(`/fleet/closeout/${id}`); setData(r.data.data); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not load record'); }
  }, [id, toast]);
  useEffect(() => { load(); }, [load]);

  if (!data) return <Box sx={{ p: 4 }}><LinearProgress /></Box>;
  const perms = data.permissions || {};
  const action = STAGE_ACTION[data.status];
  const canAct = action && (action.needs === 'isDriver' ? perms.isDriver : perms[action.needs]);
  const canReturn = ['AWAITING_TRACKING', 'AWAITING_TC', 'AWAITING_SHEQ', 'AWAITING_MANAGEMENT'].includes(data.status) && (perms.tracking || perms.review || perms.close);
  const breakdown = data.scoreBreakdown || {};

  const signoff = async (decision) => {
    let comment;
    if (decision === 'RETURNED') { comment = await ask({ title: 'Return for correction?', label: 'What must be corrected?', required: true, confirmLabel: 'Return' }); if (!comment) return; }
    setBusy(true);
    try { await api.post(`/fleet/closeout/${id}/signoff`, { decision, comment }, { _silent: true }); toast.success('Sign-off recorded'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Sign-off failed'); }
    finally { setBusy(false); }
  };
  const reopen = async () => {
    const reason = await ask({ title: 'Reopen this closed record?', label: 'Reason to reopen', required: true, confirmLabel: 'Reopen' }); if (!reason) return;
    try { await api.post(`/fleet/closeout/${id}/reopen`, { reason }, { _silent: true }); toast.success('Record reopened'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not reopen'); }
  };
  const downloadReport = async (format) => {
    try {
      const response = await api.get(`/fleet/closeout/${id}/report.${format}`, { responseType: 'blob', _silent: true });
      downloadBlob(response.data, `trip-safety-${data.trip?.number || id}.${format}`);
    } catch (error) { toast.error(await blobErrorMessage(error, 'Could not generate report')); }
  };

  const tabs = ['Overview', 'Driving Behaviour', 'Fuel & Oil', 'Repairs', 'Road Patrol', 'Corrective Actions', 'Sign-offs', 'Audit History'];

  return (
    <Box sx={pageSx}>
      <Button startIcon={<ArrowBackIcon />} onClick={() => nav('/fleet/closeout')} sx={{ mb: 1 }}>Back to closeouts</Button>

      {/* Header */}
      <Card sx={{ mb: 2, overflow: 'hidden' }}>
        <Box sx={{ px: 3, py: 2.4, background: (t) => `linear-gradient(120deg, ${t.palette.primary.dark || t.palette.primary.main}, ${t.palette.primary.main})`, color: '#fff' }}>
          <Grid container spacing={2} alignItems="center">
            <Grid item xs={12} md>
              <Typography variant="overline" sx={{ opacity: 0.8 }}>Trip closeout</Typography>
              <Typography variant="h5" fontWeight={900} sx={{ lineHeight: 1.1 }}>{data.trip?.number || '—'}</Typography>
              <Stack direction="row" spacing={1} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
                <Chip size="small" label={pretty(data.status)} sx={{ bgcolor: 'rgba(255,255,255,.18)', color: '#fff', fontWeight: 700 }} />
                <Chip size="small" label={`Review: ${pretty(data.reviewStatus)}`} sx={{ bgcolor: 'rgba(255,255,255,.12)', color: '#fff' }} />
                <Chip size="small" label={`POD: ${pretty(data.podStatus)}`} color={data.podStatus === 'RECEIVED' ? 'success' : 'warning'} />
              </Stack>
            </Grid>
            <Grid item xs={12} md="auto">
              <Tooltip title={<ScoreExplain breakdown={breakdown} />} arrow>
                <Box sx={{ textAlign: 'center', px: 2, py: 1, borderRadius: 3, bgcolor: 'rgba(255,255,255,.14)', cursor: 'help' }}>
                  <Typography variant="caption" sx={{ opacity: 0.85 }}>Safety score</Typography>
                  <Typography variant="h3" fontWeight={950} sx={{ lineHeight: 1 }}>{data.safetyScore ?? '—'}</Typography>
                  <Typography variant="caption" sx={{ opacity: 0.85 }}>/ 100</Typography>
                </Box>
              </Tooltip>
            </Grid>
          </Grid>
        </Box>
        <CardContent>
          <Stack direction="row" spacing={1.2} flexWrap="wrap" useFlexGap alignItems="center">
            {canAct && <Button variant="contained" color="success" disabled={busy} onClick={() => signoff('ADVANCE')}>{action.label}</Button>}
            {canReturn && <Button variant="outlined" color="error" disabled={busy} onClick={() => signoff('RETURNED')}>Return for correction</Button>}
            {data.status === 'CLOSED' && perms.reopen && <Button variant="outlined" startIcon={<LockOpenIcon />} onClick={reopen}>Reopen</Button>}
            <Button variant="outlined" onClick={() => downloadReport('pdf')}>PDF</Button>
            <Button variant="outlined" onClick={() => downloadReport('docx')}>Word</Button>
            {data.status === 'CLOSED' && <Chip color="success" label={`Closed ${fmt(data.closedAt)}`} />}
          </Stack>
        </CardContent>
      </Card>

      <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={{ mb: 2, '& .MuiTab-root': { fontWeight: 700, textTransform: 'none' } }}>
        {tabs.map((t) => <Tab key={t} label={t} />)}
      </Tabs>

      {tab === 0 && <Overview data={data} />}
      {tab === 1 && <DrivingBehaviour data={data} perms={perms} onChange={load} onAdd={() => setAddOpen(true)} />}
      {tab === 2 && <FuelOil data={data} />}
      {tab === 3 && <Repairs data={data} />}
      {tab === 4 && <RoadPatrol data={data} />}
      {tab === 5 && <CorrectiveActions data={data} perms={perms} onChange={load} />}
      {tab === 6 && <SignOffs data={data} />}
      {tab === 7 && <AuditHistory data={data} />}

      <AddViolationDialog open={addOpen} onClose={() => setAddOpen(false)} id={id} onDone={() => { setAddOpen(false); load(); }} />
    </Box>
  );
}

function ScoreExplain({ breakdown }) {
  const lines = breakdown.lines || [];
  return (
    <Box sx={{ p: 0.5 }}>
      <Typography variant="caption" display="block">Base {breakdown.base ?? 100}</Typography>
      {lines.map((l) => <Typography key={l.type} variant="caption" display="block">− {l.count} × {pretty(l.type)} ({l.weight}) = −{l.points}</Typography>)}
      {!lines.length && <Typography variant="caption">No deductions — fully compliant.</Typography>}
      <Typography variant="caption" display="block" sx={{ mt: 0.5, fontWeight: 700 }}>Rules: {breakdown.rulesSource || 'DEFAULT'}</Typography>
    </Box>
  );
}

function Field({ label, value, mono }) {
  return (
    <Grid item xs={6} sm={4} md={3}>
      <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: '.04em', fontWeight: 700 }}>{label}</Typography>
      <Typography variant="body2" fontWeight={700} sx={{ fontFamily: mono ? 'monospace' : undefined }}>{value ?? '—'}</Typography>
    </Grid>
  );
}

function Overview({ data }) {
  const t = data.trip || {};
  const dist = data.distanceKm || (data.startOdometer != null && data.endOdometer != null ? data.endOdometer - data.startOdometer : null);
  return (
    <Grid container spacing={2}>
      <Grid item xs={12} md={4}>
        <Card sx={{ height: '100%' }}>
          {data.vehicle?.photos?.[0] ? (
            <Box component="img" src={typeof data.vehicle.photos[0] === 'string' ? data.vehicle.photos[0] : data.vehicle.photos[0]?.url} alt="Truck" sx={{ width: '100%', height: 180, objectFit: 'cover' }} />
          ) : <Box sx={{ height: 180, display: 'grid', placeItems: 'center', bgcolor: 'action.hover', color: 'text.disabled' }}>No truck photo</Box>}
          <CardContent>
            <Typography variant="h6" fontWeight={900}>{data.vehicle?.registrationNumber || '—'}</Typography>
            <Typography variant="body2" color="text.secondary">{[data.vehicle?.make, data.vehicle?.model].filter(Boolean).join(' ') || 'Truck'}{data.trailer?.registrationNumber ? ` · Trailer ${data.trailer.registrationNumber}` : ''}</Typography>
          </CardContent>
        </Card>
      </Grid>
      <Grid item xs={12} md={8}>
        <Card sx={{ height: '100%' }}><CardContent>
          <Grid container spacing={2}>
            <Field label="Driver" value={data.driver?.displayName || data.driver?.externalName} />
            <Field label="Transport Coordinator" value={data.coordinator ? `${data.coordinator.firstName} ${data.coordinator.lastName}` : '—'} />
            <Field label="Client" value={data.client?.name} />
            <Field label="Cargo" value={t.cargoDescription} />
            <Field label="Origin" value={t.origin} />
            <Field label="Destination" value={t.destination} />
            <Field label="Start" value={fmt(t.actualDeparture)} />
            <Field label="End" value={fmt(t.actualArrival)} />
            <Field label="Start odometer" value={data.startOdometer} />
            <Field label="End odometer" value={data.endOdometer} />
            <Field label="Total distance" value={dist != null ? `${dist} km` : '—'} />
            <Field label="POD status" value={pretty(data.podStatus)} />
          </Grid>
        </CardContent></Card>
      </Grid>
    </Grid>
  );
}

function DrivingBehaviour({ data, perms, onChange, onAdd }) {
  const { toast } = useToast();
  const violations = data.violations || [];
  const save = async (v, patch) => {
    try { await api.patch(`/fleet/closeout/violations/${v.id}`, patch, { _silent: true }); toast.success('Saved'); onChange(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
  };
  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
        <Alert severity="info" sx={{ flex: 1, mr: 2 }}>Tracking figures come from GPS/telematics or a Tracking Officer's verification — the driver can only add an explanation, never change the recorded values.</Alert>
        {perms.tracking && <Button variant="contained" startIcon={<AddIcon />} onClick={onAdd}>Add violation</Button>}
      </Stack>
      {!violations.length && <Card><CardContent><Typography color="text.secondary">No violations recorded for this trip — compliant driving.</Typography></CardContent></Card>}
      <Stack spacing={1.5}>
        {violations.map((v) => (
          <Card key={v.id}>
            <CardContent>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start" flexWrap="wrap" useFlexGap>
                <Box>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Chip size="small" color={v.status === 'DISMISSED' ? 'default' : 'error'} label={pretty(v.type)} />
                    <Chip size="small" variant="outlined" label={pretty(v.status)} />
                    <Chip size="small" variant="outlined" label={v.source === 'GPS_IMPORT' ? 'GPS' : pretty(v.source)} />
                  </Stack>
                  <Typography variant="body2" sx={{ mt: 1 }}>
                    Recorded <b>{v.recordedValue ?? '—'}</b>{v.allowedLimit != null ? ` (limit ${v.allowedLimit})` : ''}{v.durationMinutes ? ` · ${v.durationMinutes} min` : ''} · {fmt(v.recordedAt)}
                  </Typography>
                  {v.location && <Typography variant="caption" color="text.secondary">{v.location}</Typography>}
                </Box>
              </Stack>
              <Divider sx={{ my: 1.5 }} />
              <Grid container spacing={1.5}>
                <Grid item xs={12} md={6}>
                  <Typography variant="caption" color="text.secondary">Driver explanation</Typography>
                  {perms.isDriver && data.status !== 'CLOSED' ? (
                    <DriverExplain v={v} onSave={(text) => save(v, { driverExplanation: text })} />
                  ) : <Typography variant="body2">{v.driverExplanation || '—'}</Typography>}
                </Grid>
                <Grid item xs={12} md={6}>
                  <Typography variant="caption" color="text.secondary">Tracking Officer comment</Typography>
                  <Typography variant="body2">{v.trackingOfficerComment || '—'}</Typography>
                </Grid>
                <Grid item xs={12} md={6}><Typography variant="caption" color="text.secondary">TC comment</Typography><Typography variant="body2">{v.tcComment || '—'}</Typography></Grid>
                <Grid item xs={12} md={6}><Typography variant="caption" color="text.secondary">SHEQ action</Typography><Typography variant="body2">{v.sheqAction || '—'}</Typography></Grid>
              </Grid>
              {(perms.tracking || perms.review || perms.close) && data.status !== 'CLOSED' && (
                <ReviewerControls v={v} perms={perms} onSave={(patch) => save(v, patch)} />
              )}
            </CardContent>
          </Card>
        ))}
      </Stack>
    </Box>
  );
}

function DriverExplain({ v, onSave }) {
  const [text, setText] = useState(v.driverExplanation || '');
  return (
    <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
      <TextField size="small" fullWidth multiline value={text} onChange={(e) => setText(e.target.value)} placeholder="Explain what happened…" />
      <Button size="small" variant="outlined" onClick={() => onSave(text)}>Save</Button>
    </Stack>
  );
}

function ReviewerControls({ v, perms, onSave }) {
  const [tracking, setTracking] = useState('');
  const [tc, setTc] = useState('');
  const [sheq, setSheq] = useState('');
  return (
    <Box sx={{ mt: 1.5, p: 1.5, borderRadius: 2, bgcolor: 'action.hover' }}>
      <Grid container spacing={1.5} alignItems="center">
        {perms.tracking && (
          <>
            <Grid item xs={12} md={7}><TextField size="small" fullWidth label="Tracking Officer comment" value={tracking} onChange={(e) => setTracking(e.target.value)} /></Grid>
            <Grid item xs={6} md={2.5}><Button size="small" fullWidth variant="outlined" onClick={() => onSave({ trackingOfficerComment: tracking, status: 'VERIFIED' })}>Verify</Button></Grid>
            <Grid item xs={6} md={2.5}><Button size="small" fullWidth color="inherit" onClick={() => onSave({ trackingOfficerComment: tracking, status: 'DISMISSED' })}>Dismiss</Button></Grid>
          </>
        )}
        {(perms.review || perms.close) && (
          <>
            <Grid item xs={12} md={6}><TextField size="small" fullWidth label="TC comment" value={tc} onChange={(e) => setTc(e.target.value)} onBlur={() => tc && onSave({ tcComment: tc })} /></Grid>
            <Grid item xs={12} md={6}><TextField size="small" fullWidth label="SHEQ action / coaching" value={sheq} onChange={(e) => setSheq(e.target.value)} onBlur={() => sheq && onSave({ sheqAction: sheq, status: 'ACTIONED' })} /></Grid>
          </>
        )}
      </Grid>
    </Box>
  );
}

function FuelOil({ data }) {
  const rows = (data.logbook || []).filter((r) => ['FUEL', 'OIL'].includes(r.type));
  return (
    <Card><CardContent>
      <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1 }}>Fuel & oil records</Typography>
      <Table size="small">
        <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Type</TableCell><TableCell>Litres</TableCell><TableCell>Odometer</TableCell><TableCell>Station / oil</TableCell><TableCell>Cost</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell>{fmt(r.entryDate)}</TableCell><TableCell>{pretty(r.type)}</TableCell>
              <TableCell>{r.fuelLitres || r.oilLitres || '—'}</TableCell>
              <TableCell>{r.fuelOdometer || r.oilOdometer || '—'}</TableCell>
              <TableCell>{r.fuelStation || r.oilType || '—'}</TableCell>
              <TableCell>{r.fuelCost ? money(r.fuelCost) : '—'}</TableCell>
              <TableCell><Chip size="small" label={pretty(r.status)} /></TableCell>
            </TableRow>
          ))}
          {!rows.length && <TableRow><TableCell colSpan={7}><Typography color="text.secondary" sx={{ py: 1 }}>No fuel or oil records for this trip.</Typography></TableCell></TableRow>}
        </TableBody>
      </Table>
    </CardContent></Card>
  );
}

function Repairs({ data }) {
  const rows = (data.logbook || []).filter((r) => ['REPAIR', 'SERVICE', 'DEFECT'].includes(r.type));
  return (
    <Stack spacing={2}>
      <Card><CardContent>
        <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1 }}>Repairs, services & defects</Typography>
        <Table size="small">
          <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Type</TableCell><TableCell>Description</TableCell><TableCell>Parts</TableCell><TableCell>Cost</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}><TableCell>{fmt(r.entryDate)}</TableCell><TableCell>{pretty(r.type)}</TableCell><TableCell>{r.repairDescription || '—'}</TableCell><TableCell>{r.partsUsed || '—'}</TableCell><TableCell>{r.repairCost ? money(r.repairCost) : '—'}</TableCell><TableCell><Chip size="small" label={pretty(r.status)} /></TableCell></TableRow>
            ))}
            {!rows.length && <TableRow><TableCell colSpan={6}><Typography color="text.secondary" sx={{ py: 1 }}>No repair records for this trip.</Typography></TableCell></TableRow>}
          </TableBody>
        </Table>
      </CardContent></Card>
      {!!(data.workshopJobs || []).length && (
        <Card><CardContent>
          <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1 }}>Related workshop jobs (this truck)</Typography>
          {data.workshopJobs.map((j) => <Typography key={j.id} variant="body2">• {j.jobNumber || j.id.slice(0, 8)} — {pretty(j.status)}</Typography>)}
        </CardContent></Card>
      )}
    </Stack>
  );
}

function RoadPatrol({ data }) {
  const rows = data.roadPatrol || [];
  return (
    <Stack spacing={1.5}>
      <Alert severity="info">Road Patrol officers submit roadside inspections only — findings appear here, linked to the trip. Critical outcomes alert the TC, TM, OM and SHEQ automatically.</Alert>
      {rows.map((r) => (
        <Card key={r.id}>
          <CardContent>
            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Typography variant="subtitle2" fontWeight={800}>{r.checkpoint || 'Checkpoint'} · {fmt(r.createdAt)}</Typography>
              <Chip size="small" color={r.escalated ? 'error' : 'success'} label={pretty(r.outcome)} />
            </Stack>
            <Grid container spacing={1.5} sx={{ mt: 0.5 }}>
              <Field label="Roadworthy" value={r.roadworthy == null ? '—' : r.roadworthy ? 'Yes' : 'No'} />
              <Field label="Driver verified" value={r.driverVerified == null ? '—' : r.driverVerified ? 'Yes' : 'No'} />
              <Field label="Licence valid" value={r.licenceValid == null ? '—' : r.licenceValid ? 'Yes' : 'No'} />
              <Field label="Tyres" value={r.tyreCondition} />
              <Field label="Safety equip." value={r.safetyEquipmentCondition} />
              <Field label="Cargo/seal" value={r.cargoSealCondition} />
              <Field label="Observed violation" value={r.observedViolation} />
              <Field label="Officer" value={r.officerName} />
            </Grid>
            {r.observations && <Typography variant="body2" sx={{ mt: 1 }} color="text.secondary">{r.observations}</Typography>}
          </CardContent>
        </Card>
      ))}
      {!rows.length && <Card><CardContent><Typography color="text.secondary">No road patrol inspections recorded for this trip.</Typography></CardContent></Card>}
    </Stack>
  );
}

function CorrectiveActions({ data }) {
  const rows = (data.violations || []).filter((v) => v.sheqAction || v.status === 'ACTIONED');
  return (
    <Card><CardContent>
      <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1 }}>Corrective actions & coaching</Typography>
      {!rows.length && <Typography color="text.secondary">No corrective actions have been assigned yet.</Typography>}
      <Stack spacing={1}>
        {rows.map((v) => (
          <Paper key={v.id} variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
            <Stack direction="row" spacing={1} alignItems="center"><Chip size="small" color="warning" label={pretty(v.type)} /><Typography variant="body2" fontWeight={700}>{v.sheqAction || 'Action pending'}</Typography></Stack>
            {v.tcComment && <Typography variant="caption" color="text.secondary">TC: {v.tcComment}</Typography>}
          </Paper>
        ))}
      </Stack>
    </CardContent></Card>
  );
}

function SignOffs({ data }) {
  const steps = [
    { stage: 'DRIVER', label: 'Driver confirmation' },
    { stage: 'TRACKING', label: 'Tracking verification' },
    { stage: 'TC', label: 'TC review' },
    { stage: 'SHEQ', label: 'SHEQ / safety review' },
    { stage: 'MANAGEMENT', label: 'TM / OM closure' },
  ];
  const byStage = {};
  for (const s of (data.signOffs || [])) byStage[s.stage] = s;
  return (
    <Card><CardContent>
      <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 2 }}>Sign-off chain</Typography>
      <Stack spacing={0}>
        {steps.map((st, i) => {
          const s = byStage[st.stage];
          const done = s && s.decision !== 'RETURNED';
          const returned = s && s.decision === 'RETURNED';
          return (
            <Stack key={st.stage} direction="row" spacing={2} alignItems="flex-start">
              <Stack alignItems="center">
                <Avatar sx={{ width: 34, height: 34, bgcolor: done ? 'success.main' : returned ? 'error.main' : 'action.disabledBackground', color: '#fff', fontSize: 14 }}>{i + 1}</Avatar>
                {i < steps.length - 1 && <Box sx={{ width: 2, height: 34, bgcolor: 'divider' }} />}
              </Stack>
              <Box sx={{ pb: 2 }}>
                <Typography variant="body2" fontWeight={800}>{st.label} {s && <Chip size="small" sx={{ ml: 1 }} color={returned ? 'error' : 'success'} label={pretty(s.decision)} />}</Typography>
                {s ? <Typography variant="caption" color="text.secondary">{pretty(s.role || '')} · {fmt(s.createdAt)}{s.comment ? ` · ${s.comment}` : ''}{s.ipAddress ? ` · ${s.ipAddress}` : ''}</Typography>
                  : <Typography variant="caption" color="text.secondary">Pending</Typography>}
              </Box>
            </Stack>
          );
        })}
      </Stack>
    </CardContent></Card>
  );
}

function AuditHistory({ data }) {
  const rows = data.audit || [];
  return (
    <Card><CardContent>
      <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1 }}>Audit history</Typography>
      <Table size="small">
        <TableHead><TableRow><TableCell>When</TableCell><TableCell>Action</TableCell><TableCell>Details</TableCell></TableRow></TableHead>
        <TableBody>
          {rows.map((a) => (
            <TableRow key={a.id}><TableCell>{fmt(a.createdAt)}</TableCell><TableCell>{pretty(a.action)}</TableCell><TableCell>{a.metadata ? JSON.stringify(a.metadata) : '—'}</TableCell></TableRow>
          ))}
          {!rows.length && <TableRow><TableCell colSpan={3}><Typography color="text.secondary" sx={{ py: 1 }}>No audit entries yet.</Typography></TableCell></TableRow>}
        </TableBody>
      </Table>
    </CardContent></Card>
  );
}

function AddViolationDialog({ open, onClose, id, onDone }) {
  const { toast } = useToast();
  const [form, setForm] = useState({ type: 'OVERSPEEDING', recordedValue: '', allowedLimit: '', durationMinutes: '', location: '', trackingReference: '', trackingOfficerComment: '' });
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    setSaving(true);
    try {
      await api.post(`/fleet/closeout/${id}/violations`, { ...form, recordedValue: form.recordedValue ? Number(form.recordedValue) : undefined, allowedLimit: form.allowedLimit ? Number(form.allowedLimit) : undefined, durationMinutes: form.durationMinutes ? Number(form.durationMinutes) : undefined }, { _silent: true });
      toast.success('Violation recorded'); onDone();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not record violation'); }
    finally { setSaving(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 850 }}>Record a verified violation</DialogTitle>
      <DialogContent dividers>
        <Alert severity="info" sx={{ mb: 2 }}>Only a Tracking Officer records violations, from verified telematics. Add a supporting reference.</Alert>
        <Grid container spacing={2}>
          <Grid item xs={12} sm={6}><TextField select fullWidth size="small" label="Type" value={form.type} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))}>{VIOLATION_TYPES.map((t) => <MenuItem key={t} value={t}>{pretty(t)}</MenuItem>)}</TextField></Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Recorded value" value={form.recordedValue} onChange={(e) => setForm((f) => ({ ...f, recordedValue: e.target.value }))} /></Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Allowed limit" value={form.allowedLimit} onChange={(e) => setForm((f) => ({ ...f, allowedLimit: e.target.value }))} /></Grid>
          <Grid item xs={6} sm={4}><TextField fullWidth size="small" type="number" label="Duration (min)" value={form.durationMinutes} onChange={(e) => setForm((f) => ({ ...f, durationMinutes: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={8}><TextField fullWidth size="small" label="Location" value={form.location} onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Tracking reference" value={form.trackingReference} onChange={(e) => setForm((f) => ({ ...f, trackingReference: e.target.value }))} /></Grid>
          <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Officer comment" value={form.trackingOfficerComment} onChange={(e) => setForm((f) => ({ ...f, trackingOfficerComment: e.target.value }))} /></Grid>
        </Grid>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={saving}>{saving ? 'Saving…' : 'Record violation'}</Button>
      </DialogActions>
    </Dialog>
  );
}

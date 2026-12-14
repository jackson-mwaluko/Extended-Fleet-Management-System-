/*
 * Fuel loss & recovery: cases of fuel used beyond expected, kept with the
 * driver, truck, route, litres and money; reviewed, explained by the driver,
 * confirmed or waived, sent to HR, and recovered.
 */
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Divider, Drawer, Grid, IconButton, Stack, TextField, Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/CloseRounded';
import SearchIcon from '@mui/icons-material/ManageSearchRounded';
import AddIcon from '@mui/icons-material/AddRounded';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { CURRENCY_OPTIONS, FormDialog } from '../finance/_ui.jsx';
import { CountPills, ModernTable, SegmentTabs, cardSx } from '../finance/modernUi.jsx';
import {
  ExportButton, Fact, LOSS_CAUSES, LOSS_STATUS, LossStatus, Ratio, btnSx, cap, causeLabel, errorText, fmt, fmtDate, litres, money,
} from './_fuelUi.jsx';
import { DetailShimmer } from '../../components/common/Shimmer.jsx';
import AssistantIcon from '@mui/icons-material/AutoAwesomeOutlined';
import { askAi } from '../../components/ai/AiAssistant.jsx';

const SOURCE = { DAILY_UPDATE: 'daily update', FUEL_REQUEST: 'fuel request', FILL_GAUGE: 'gauge at fill', POST_TRIP: 'post-trip check' };
const thisMonth = () => new Date().toISOString().slice(0, 7);

/** The steps this user can take on a case right now. */
function stepsFor(c, access, isDriver) {
  const s = c.status;
  const can = access.has;
  const out = [];
  if (isDriver && can('fleet.fuel.loss.explain') && ['DETECTED', 'UNDER_REVIEW', 'DRIVER_NOTIFIED'].includes(s)) out.push(['EXPLAIN', 'Give my explanation', 'contained']);
  if (can('fleet.fuel.loss.open')) {
    if (s === 'DETECTED') out.push(['REVIEW', 'Start review', 'outlined']);
    if (['DETECTED', 'UNDER_REVIEW'].includes(s)) out.push(['NOTIFY_DRIVER', 'Ask driver to explain', 'outlined']);
  }
  if (can('fleet.fuel.loss.decide')) {
    if (['DETECTED', 'UNDER_REVIEW', 'DRIVER_NOTIFIED'].includes(s)) out.push(['CONFIRM', 'Confirm loss', 'contained']);
    if (s === 'CONFIRMED') out.push(['SEND_TO_HR', 'Send for recovery', 'contained']);
    if (['DETECTED', 'UNDER_REVIEW', 'DRIVER_NOTIFIED', 'CONFIRMED'].includes(s)) out.push(['TO_WORKSHOP', 'Mechanical: to workshop', 'outlined'], ['WAIVE', 'Waive', 'outlined']);
    if (s === 'WAIVED') out.push(['REOPEN', 'Reopen', 'outlined']);
  }
  if (can('fleet.fuel.loss.approve') && s === 'CONFIRMED' && !c.approvedAt) out.push(['APPROVE', 'Approve', 'contained']);
  if (can('fleet.fuel.recovery.manage')) {
    if (s === 'READY_FOR_HR') out.push(['HR_ACCEPT', 'Accept and set recovery', 'contained'], ['HR_RETURN', 'Return to fuel team', 'outlined']);
    if (s === 'RECOVERING') out.push(['RECOVERY', 'Record recovery', 'contained']);
    if (['RECOVERING', 'READY_FOR_HR'].includes(s)) out.push(['WRITE_OFF', 'Write off', 'outlined']);
  }
  return out;
}

const DIALOGS = {
  EXPLAIN: { title: 'Your explanation', fields: [{ name: 'explanation', label: 'What happened to the fuel?', type: 'textarea', required: true }] },
  NOTIFY_DRIVER: { title: 'Ask the driver to explain', fields: [{ name: 'note', label: 'Note (optional)', type: 'textarea' }], submit: 'Send' },
  REVIEW: { title: 'Start review', fields: [{ name: 'note', label: 'Note (optional)', type: 'textarea' }] },
  CONFIRM: { title: 'Confirm the loss', fields: [{ name: 'cause', label: 'Cause', type: 'select', required: true, options: LOSS_CAUSES.filter(([k]) => !['MECHANICAL', 'DATA_ERROR'].includes(k)).map(([value, label]) => ({ value, label })) }, { name: 'note', label: 'Decision note', type: 'textarea' }] },
  WAIVE: { title: 'Waive the case', fields: [{ name: 'cause', label: 'Cause (optional)', type: 'select', options: LOSS_CAUSES.map(([value, label]) => ({ value, label })) }, { name: 'note', label: 'Reason', type: 'textarea', required: true }] },
  TO_WORKSHOP: { title: 'Mechanical fault: send to the workshop', fields: [{ name: 'note', label: 'What the fault is', type: 'textarea' }] },
  APPROVE: { title: 'Approve the case', fields: [{ name: 'note', label: 'Note (optional)', type: 'textarea' }] },
  SEND_TO_HR: { title: 'Send for payroll recovery', fields: [{ name: 'note', label: 'Note for HR (optional)', type: 'textarea' }], submit: 'Send' },
  HR_RETURN: { title: 'Return to the fuel team', fields: [{ name: 'note', label: 'Why', type: 'textarea', required: true }] },
  WRITE_OFF: { title: 'Write off the balance', fields: [{ name: 'note', label: 'Reason', type: 'textarea', required: true }] },
  REOPEN: { title: 'Reopen the case', fields: [{ name: 'note', label: 'Why', type: 'textarea' }] },
};

function CaseDrawer({ id, access, onClose, onChanged }) {
  const { toast } = useToast();
  const res = useApiData(`/fleet/fuel-module/loss/${id || 'none'}`, { enabled: !!id });
  const [step, setStep] = useState(null);
  const c = res.data;
  const isDriver = access.role === 'DRIVER';
  const steps = c ? stepsFor(c, access, isDriver) : [];
  const act = async (action, body) => {
    await api.post(`/fleet/fuel-module/loss/${c.id}/action`, { action, ...body }, { _silent: true });
    toast.success('Done');
    res.refresh();
    onChanged();
  };
  const calc = c?.calculation || {};
  return (
    <Drawer anchor="right" open={!!id} onClose={onClose} disableEnforceFocus PaperProps={{ sx: { width: { xs: '100%', md: 680 } } }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
        <Box sx={{ flex: 1 }}>
          <Typography fontWeight={850}>{c?.number || 'Fuel loss case'}</Typography>
          {c && <Typography variant="caption" color="text.secondary">Trip {c.tripNumber} · {c.horseReg} · opened {fmtDate(c.createdAt)} ({cap(c.detectedBy)})</Typography>}
        </Box>
        {c && !isDriver && (
          <Button size="small" startIcon={<AssistantIcon />} sx={btnSx}
            onClick={() => askAi(`Summarise fuel loss case ${c.number}: what most likely explains the excess fuel, what evidence is missing (tank readings, receipts, GPS km, fills), and what should be checked before a decision. Do not decide who is at fault.`)}
          >Ask AI</Button>
        )}
        {c && <LossStatus status={c.status} />}
        <IconButton onClick={onClose}><CloseIcon /></IconButton>
      </Stack>
      {res.loading && !c && <DetailShimmer />}
      {c && (
        <Box sx={{ p: 2, overflowY: 'auto' }}>
          {c.readingMissing && <Alert severity="warning" sx={{ mb: 2 }}>A tank reading at the start or end of the trip is missing, so the tank is taken as ending where it started. Check before confirming.</Alert>}
          <Grid container spacing={2}>
            <Grid item xs={6} sm={4}><Fact label="Driver">{c.driverName}</Fact></Grid>
            <Grid item xs={6} sm={4}><Fact label="Truck / trailer">{[c.horseReg, c.trailerReg].filter(Boolean).join(' / ')}</Fact></Grid>
            <Grid item xs={6} sm={4}><Fact label="Operation">{cap(c.operation)}</Fact></Grid>
            <Grid item xs={12} sm={8}><Fact label="Route">{c.routeName || [c.origin, c.destination].filter(Boolean).join(' → ')}</Fact></Grid>
            <Grid item xs={6} sm={4}><Fact label="Trip dates">{fmtDate(c.tripStart)} – {fmtDate(c.tripEnd)}</Fact></Grid>
          </Grid>
          <Divider sx={{ my: 2 }} />
          <Grid container spacing={2}>
            <Grid item xs={6} sm={3}><Fact label="Distance">{fmt(c.actualKm ?? c.plannedKm)} km<Typography variant="caption" display="block" color="text.secondary">{c.actualKm ? cap(c.kmSource) : 'planned'}</Typography></Fact></Grid>
            <Grid item xs={6} sm={3}><Fact label="Issued">{litres(c.issuedLitres)}<Typography variant="caption" display="block" color="text.secondary">allocated {litres(c.allocatedLitres)}</Typography></Fact></Grid>
            <Grid item xs={6} sm={3}><Fact label="Tank start → end">{litres(c.tankStartLitres)} → {litres(c.tankEndLitres)}<Typography variant="caption" display="block" color="text.secondary">{[SOURCE[calc.tankStartSource], SOURCE[calc.tankEndSource]].filter(Boolean).join(' / ') || 'no readings'}</Typography></Fact></Grid>
            <Grid item xs={6} sm={3}><Fact label="Used">{litres(c.usedLitres)}</Fact></Grid>
            <Grid item xs={6} sm={3}><Fact label="Expected">{litres(c.expectedLitres)}<Typography variant="caption" display="block" color="text.secondary">{fmt(c.expectedLPer100, 1)} L/100km{calc.idleDays ? ` + ${calc.idleDays} idle days` : ''}</Typography></Fact></Grid>
            <Grid item xs={6} sm={3}><Fact label="Tolerance">{litres(c.toleranceLitres, 1)}<Typography variant="caption" display="block" color="text.secondary">{calc.tolerancePercent ?? '—'}%</Typography></Fact></Grid>
            <Grid item xs={6} sm={3}><Fact label="Excess"><Typography component="span" fontWeight={850} color="error.main">{litres(c.excessLitres, 1)}</Typography></Fact></Grid>
            <Grid item xs={6} sm={3}><Fact label="Over-ratio"><Ratio value={c.overRatio} /><Typography variant="caption" display="block" color="text.secondary">{fmt(c.actualLPer100, 1)} L/100km actual</Typography></Fact></Grid>
            <Grid item xs={6} sm={4}><Fact label="Price">{c.pricePerLitre ? `${fmt(c.pricePerLitre)} ${c.currency}/L` : '—'}</Fact></Grid>
            <Grid item xs={6} sm={4}><Fact label="Amount"><Typography component="span" fontWeight={850}>{money(c.excessAmount, c.currency)}</Typography></Fact></Grid>
            <Grid item xs={6} sm={4}><Fact label="Cause">{c.cause ? causeLabel(c.cause) : null}</Fact></Grid>
          </Grid>
          {(c.recoveryAmount != null) && (
            <>
              <Divider sx={{ my: 2 }} />
              <Grid container spacing={2}>
                <Grid item xs={6} sm={3}><Fact label="To recover">{money(c.recoveryAmount, c.currency)}</Fact></Grid>
                <Grid item xs={6} sm={3}><Fact label="Plan">{c.instalments} × {money(c.monthlyAmount)} from {c.startPeriod}</Fact></Grid>
                <Grid item xs={6} sm={3}><Fact label="Recovered">{money(c.recoveredAmount, c.currency)}</Fact></Grid>
                <Grid item xs={6} sm={3}><Fact label="Balance"><Typography component="span" fontWeight={850}>{money(c.balance, c.currency)}</Typography></Fact></Grid>
              </Grid>
            </>
          )}
          {c.driverExplanation && <Alert severity="info" icon={false} sx={{ mt: 2 }}><Typography variant="caption" fontWeight={800} display="block">Driver&apos;s explanation · {fmtDate(c.driverRespondedAt)}</Typography>{c.driverExplanation}</Alert>}
          {c.waiveReason && <Alert severity="success" icon={false} sx={{ mt: 2 }}><Typography variant="caption" fontWeight={800} display="block">Waived</Typography>{c.waiveReason}</Alert>}
          {c.writeOffReason && <Alert severity="error" icon={false} sx={{ mt: 2 }}><Typography variant="caption" fontWeight={800} display="block">Written off</Typography>{c.writeOffReason}</Alert>}
          {c.approvedAt && <Alert severity="success" sx={{ mt: 2 }}>Approved by management on {fmtDate(c.approvedAt)}.</Alert>}
          {c.decisionNote && <Alert severity="warning" icon={false} sx={{ mt: 2 }}><Typography variant="caption" fontWeight={800} display="block">Decision note</Typography>{c.decisionNote}</Alert>}

          {steps.length > 0 && (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 2 }}>
              {steps.map(([k, label, variant]) => <Button key={k} size="small" variant={variant} color={k === 'WAIVE' ? 'success' : k === 'WRITE_OFF' ? 'error' : 'primary'} onClick={() => setStep(k)} sx={btnSx}>{label}</Button>)}
            </Stack>
          )}

          <Typography fontWeight={850} sx={{ mt: 3, mb: 1 }}>Fuel issued on the trip</Typography>
          {c.transactions.map((t) => <Stack key={t.id} direction="row" justifyContent="space-between"><Typography variant="body2">{fmtDate(t.filledAt)} · {t.stationName || 'station not recorded'}</Typography><Typography variant="body2">{litres(t.litres)} · {money(t.amount, t.currency)}</Typography></Stack>)}

          {c.recoveries.length > 0 && (
            <>
              <Typography fontWeight={850} sx={{ mt: 3, mb: 1 }}>Recoveries</Typography>
              {c.recoveries.map((r) => <Stack key={r.id} direction="row" justifyContent="space-between"><Typography variant="body2">{r.period} · {cap(r.source)}{r.reference ? ` · ${r.reference}` : ''}{r.recordedByName ? ` · ${r.recordedByName}` : ''}</Typography><Typography variant="body2">{money(r.amount)} → balance {money(r.balanceAfter)}</Typography></Stack>)}
            </>
          )}

          <Typography fontWeight={850} sx={{ mt: 3, mb: 1 }}>History</Typography>
          {c.events.map((e) => (
            <Box key={e.id} sx={{ pl: 1.5, py: 0.5, borderLeft: '2px solid', borderColor: 'divider' }}>
              <Typography variant="body2" fontWeight={700}>{cap(e.action)}{e.toStatus && e.toStatus !== e.fromStatus ? ` → ${LOSS_STATUS[e.toStatus]?.[0] || cap(e.toStatus)}` : ''}</Typography>
              <Typography variant="caption" color="text.secondary">{new Date(e.createdAt).toLocaleString()}{e.userName ? ` · ${e.userName}` : ''}{e.note ? ` · ${e.note}` : ''}</Typography>
            </Box>
          ))}
        </Box>
      )}

      {c && step && DIALOGS[step] && (
        <FormDialog open title={DIALOGS[step].title} fields={DIALOGS[step].fields} initial={{ cause: c.cause || '' }} submitLabel={DIALOGS[step].submit || 'Save'} onClose={() => setStep(null)} onSubmit={(v) => act(step, v)} />
      )}
      {c && step === 'HR_ACCEPT' && (
        <FormDialog
          open
          title="Accept and set the recovery plan"
          intro={`${c.driverName} · ${money(c.excessAmount, c.currency)} confirmed. HR may recover less than the full amount.`}
          initial={{ recoveryAmount: Number(c.excessAmount), instalments: 1, startPeriod: thisMonth() }}
          fields={[
            { name: 'recoveryAmount', label: `Amount to recover (${c.currency})`, type: 'number', required: true, xs: 6 },
            { name: 'instalments', label: 'Monthly instalments', type: 'number', required: true, xs: 6 },
            { name: 'startPeriod', label: 'First month (YYYY-MM)', required: true, xs: 6 },
            { name: 'note', label: 'Note', type: 'textarea' },
          ]}
          submitLabel="Accept"
          onClose={() => setStep(null)}
          onSubmit={(v) => act('HR_ACCEPT', { ...v, recoveryAmount: Number(v.recoveryAmount), instalments: Number(v.instalments) })}
        />
      )}
      {c && step === 'RECOVERY' && (
        <FormDialog
          open
          title="Record a recovery"
          intro={`Balance ${money(c.balance, c.currency)}.`}
          initial={{ amount: Math.min(Number(c.monthlyAmount || 0), Number(c.balance || 0)), period: thisMonth(), source: 'PAYROLL' }}
          fields={[
            { name: 'amount', label: 'Amount', type: 'number', required: true, xs: 6 },
            { name: 'period', label: 'Month (YYYY-MM)', required: true, xs: 6 },
            { name: 'source', label: 'How', type: 'select', required: true, options: [['PAYROLL', 'Payroll deduction'], ['CASH', 'Paid in cash'], ['MANUAL', 'Other']].map(([value, label]) => ({ value, label })), xs: 6 },
            { name: 'reference', label: 'Reference', xs: 6 },
            { name: 'note', label: 'Note' },
          ]}
          submitLabel="Record"
          onClose={() => setStep(null)}
          onSubmit={async (v) => {
            await api.post(`/fleet/fuel-module/loss/${c.id}/recoveries`, { ...v, amount: Number(v.amount) }, { _silent: true });
            toast.success('Recovery recorded');
            res.refresh();
            onChanged();
          }}
        />
      )}
    </Drawer>
  );
}

function HrSchedule() {
  const { toast } = useToast();
  const [period, setPeriod] = useState(thisMonth());
  const { data, loading, error } = useApiData('/fleet/fuel-module/hr/schedule', { params: { period } });
  const rows = data || [];
  const due = rows.reduce((s, r) => s + r.dueThisMonth, 0);
  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <TextField size="small" type="month" label="Month" value={period} onChange={(e) => setPeriod(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '10px', bgcolor: 'background.paper' } }} />
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>{rows.length} driver deduction(s) due · {money(due)} in total. This list is what the HR module will deduct.</Typography>
        <ExportButton kind="hr" params={{ period }} toast={toast} label="Export for payroll" />
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2 } }}>
        <ModernTable
          loading={loading}
          rows={rows}
          rowKey="caseId"
          noun="deductions"
          empty="Nothing to recover this month."
          columns={[
            { key: 'driverName', label: 'Driver', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.driverName}</Typography> },
            { key: 'number', label: 'Case' },
            { key: 'tripNumber', label: 'Trip' },
            { key: 'horseReg', label: 'Truck' },
            { key: 'recoveryAmount', label: 'To recover', align: 'right', render: (r) => money(r.recoveryAmount, r.currency) },
            { key: 'monthlyAmount', label: 'Monthly', align: 'right', render: (r) => money(r.monthlyAmount) },
            { key: 'balance', label: 'Balance', align: 'right', render: (r) => money(r.balance) },
            { key: 'dueThisMonth', label: 'Due this month', align: 'right', render: (r) => <Typography fontWeight={850} fontSize="inherit">{money(r.dueThisMonth, r.currency)}</Typography> },
          ]}
        />
      </Card>
    </Stack>
  );
}

export default function LossTab({ access }) {
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [view, setView] = useState('cases');
  const [status, setStatus] = useState('OPEN');
  const [q, setQ] = useState('');
  const [opening, setOpening] = useState(false);
  const [checking, setChecking] = useState(false);
  const list = useApiData('/fleet/fuel-module/loss', { params: { status: status === 'all' ? undefined : status } });
  const trips = useApiData('/finance/lookups', { enabled: opening });
  const openId = searchParams.get('case');
  const setOpenId = (id) => { const next = new URLSearchParams(searchParams); if (id) next.set('case', id); else next.delete('case'); setSearchParams(next, { replace: true }); };
  const counts = Object.fromEntries((list.data?.counts || []).map((c) => [c.status, c.count]));
  const open = ['DETECTED', 'UNDER_REVIEW', 'DRIVER_NOTIFIED', 'CONFIRMED', 'READY_FOR_HR', 'RECOVERING'].reduce((s, k) => s + (counts[k] || 0), 0);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (list.data?.rows || []).filter((r) => !s || [r.number, r.tripNumber, r.horseReg, r.driverName, r.routeName].some((x) => String(x || '').toLowerCase().includes(s)));
  }, [list.data, q]);
  const canOpen = access.has('fleet.fuel.loss.open');
  const canHr = access.has('fleet.fuel.recovery.manage', 'fleet.fuel.loss.decide');
  const detect = async () => {
    setChecking(true);
    try {
      const { data } = await api.post('/fleet/fuel-module/loss/detect', { days: 30 }, { _silent: true });
      const r = data.data;
      toast.success(`Checked ${r.checked} trips: ${r.OPENED || 0} new case(s), ${r.UPDATED || 0} updated, ${r.CLOSED || 0} closed`);
      list.refresh();
    } catch (e) { toast.error(errorText(e, 'Could not check trips')); } finally { setChecking(false); }
  };
  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
        {canHr && <SegmentTabs value={view} onChange={setView} tabs={[['cases', 'Cases'], ['hr', 'HR recovery schedule']]} />}
        <Box sx={{ flex: 1 }} />
        {view === 'cases' && <ExportButton kind="loss" toast={toast} />}
        {view === 'cases' && canOpen && <Button variant="outlined" startIcon={<SearchIcon />} disabled={checking} onClick={detect} sx={btnSx}>{checking ? 'Checking…' : 'Check last 30 days'}</Button>}
        {view === 'cases' && canOpen && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpening(true)} sx={btnSx}>Open a case</Button>}
      </Stack>
      {view === 'hr' ? <HrSchedule /> : (
        <>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
            <CountPills
              value={status}
              onChange={setStatus}
              items={[['OPEN', 'Open', 'warning', open], ['CONFIRMED', 'Confirmed', 'error', counts.CONFIRMED], ['READY_FOR_HR', 'Ready for HR', 'secondary', counts.READY_FOR_HR], ['RECOVERING', 'Recovering', 'primary', counts.RECOVERING], ['RECOVERED', 'Recovered', 'success', counts.RECOVERED], ['WAIVED', 'Waived', 'success', counts.WAIVED], ['all', 'All', 'primary', Object.values(counts).reduce((s, n) => s + n, 0)]]}
            />
            <Box sx={{ flex: 1 }} />
            <TextField size="small" placeholder="Case, trip, truck, driver" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 240, '& .MuiOutlinedInput-root': { borderRadius: '10px', bgcolor: 'background.paper' } }} />
          </Stack>
          {list.error && <Alert severity="error">{list.error}</Alert>}
          <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2 } }}>
            <ModernTable
              loading={list.loading}
              rows={rows}
              noun="cases"
              onRowClick={(r) => setOpenId(r.id)}
              empty="No fuel loss cases here."
              columns={[
                { key: 'number', label: 'Case', render: (r) => <Stack><Typography fontWeight={800} fontSize="inherit">{r.number}</Typography><Typography variant="caption" color="text.secondary">{fmtDate(r.createdAt)}</Typography></Stack> },
                { key: 'driverName', label: 'Driver', render: (r) => <Typography fontWeight={700} fontSize="inherit">{r.driverName || '—'}</Typography> },
                { key: 'horseReg', label: 'Truck' },
                { key: 'tripNumber', label: 'Trip' },
                { key: 'routeName', label: 'Route' },
                { key: 'excessLitres', label: 'Excess', align: 'right', render: (r) => <Typography fontWeight={800} fontSize="inherit" color="error.main">{litres(r.excessLitres)}</Typography> },
                { key: 'overRatio', label: 'Ratio', align: 'right', render: (r) => <Ratio value={r.overRatio} /> },
                { key: 'excessAmount', label: 'Amount', align: 'right', render: (r) => money(r.excessAmount, r.currency) },
                { key: 'balance', label: 'Balance', align: 'right', render: (r) => (r.balance == null ? '—' : money(r.balance)) },
                { key: 'status', label: 'Status', render: (r) => <Stack direction="row" spacing={0.5}><LossStatus status={r.status} />{r.readingMissing && <Typography variant="caption" color="warning.main" title="Tank reading missing">!</Typography>}</Stack> },
              ]}
            />
          </Card>
        </>
      )}
      <CaseDrawer id={openId} access={access} onClose={() => setOpenId(null)} onChanged={() => list.refresh()} />
      <FormDialog
        open={opening}
        title="Open a fuel loss case"
        intro="For a loss found outside the automatic check: a provider statement, a depot dip, a GPS gap, or a report."
        initial={{ detectedBy: 'MANUAL', currency: 'TZS' }}
        fields={[
          { name: 'tripId', label: 'Trip', type: 'select', required: true, options: (trips.data?.trips || []).map((t) => ({ value: t.id, label: t.number })), xs: 12 },
          { name: 'excessLitres', label: 'Litres lost', type: 'number', required: true, xs: 4 },
          { name: 'pricePerLitre', label: 'Price per litre', type: 'number', help: 'Empty = the trip average', xs: 4 },
          { name: 'currency', label: 'Currency', type: 'select', options: CURRENCY_OPTIONS, xs: 4 },
          { name: 'detectedBy', label: 'Found by', type: 'select', required: true, options: [['MANUAL', 'Report / judgement'], ['STATEMENT', 'Provider statement'], ['DIP', 'Depot dip'], ['GPS', 'GPS / tracker']].map(([value, label]) => ({ value, label })), xs: 6 },
          { name: 'cause', label: 'Likely cause', type: 'select', options: LOSS_CAUSES.map(([value, label]) => ({ value, label })), xs: 6 },
          { name: 'note', label: 'What was found', type: 'textarea', required: true },
        ]}
        submitLabel="Open case"
        onClose={() => setOpening(false)}
        onSubmit={async (v) => {
          const { data } = await api.post('/fleet/fuel-module/loss', { ...v, excessLitres: Number(v.excessLitres), pricePerLitre: v.pricePerLitre ? Number(v.pricePerLitre) : undefined }, { _silent: true });
          toast.success(`Case ${data.data.number} opened`);
          list.refresh();
          setOpenId(data.data.id);
        }}
      />
    </Stack>
  );
}


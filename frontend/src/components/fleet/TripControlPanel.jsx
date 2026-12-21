/*
 * Trip Control — what this trip still owes, on the trip's own page.
 *
 * GET /fleet/trips/:id/control evaluates the trip live: fuel source, driver
 * mileage, expenses, rate, weights, proof of delivery, invoice and closure.
 * Each open item says what is missing, why it matters, which department must
 * act and offers the button that fixes it (opening the dialogs already on the
 * page where there is one). The same items are tracked actions on the
 * departments' desks and close themselves when done.
 *
 * Some items block: the truck cannot leave without a rate, a fuel source,
 * planned expenses and mileage; Finance cannot close the trip with money still
 * open. A blocking item offers "Request exception" (reason, corrective action,
 * due date); a manager with the right role approves or rejects it here. An
 * approved exception lets the trip pass the gate — the item stays open.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Box, Button, Chip, Collapse, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import ShieldIcon from '@mui/icons-material/VerifiedUserOutlined';
import CheckIcon from '@mui/icons-material/CheckCircleRounded';
import ExpandIcon from '@mui/icons-material/ExpandMoreRounded';
import ArrowIcon from '@mui/icons-material/ArrowForwardRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import PaymentProofFields, { emptyProof, proofBody, proofMissing } from './PaymentProofFields.jsx';

export const HEALTH = {
  HEALTHY: ['Healthy', 'success'],
  ATTENTION_REQUIRED: ['Attention required', 'info'],
  AT_RISK: ['At risk', 'warning'],
  CRITICAL: ['Critical', 'error'],
};
const SEVERITY = { CRITICAL: 'error', HIGH: 'warning', MEDIUM: 'info', LOW: 'default', INFO: 'default' };
const DEPARTMENT = { FLEET: 'Operations', FUEL: 'Fuel', TREASURY: 'Treasury', FINANCE: 'Finance', COMMERCIAL: 'Commercial' };
export const words = (s) => (s ? String(s).replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) : '—');
export const GATE = {
  DEPARTURE: { chip: 'Blocks departure', banner: 'The truck cannot leave yet' },
  FINANCIAL_CLOSE: { chip: 'Blocks financial close', banner: 'Finance cannot close this trip yet' },
};
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const money = (n, ccy) => (n == null ? null : `${ccy || ''} ${Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 })}`.trim());

function StatusTile({ label, value }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{label}</Typography>
      <Typography sx={{ fontWeight: 800, fontSize: 13.5 }} noWrap>{words(value)}</Typography>
    </Box>
  );
}

function ExceptionNote({ item, decision, onDecide, onWithdraw }) {
  const ex = item.exception;
  if (!ex) return null;
  const approved = ex.status === 'APPROVED';
  return (
    <Box sx={(t) => ({ mt: 0.75, p: 1, borderRadius: 2, bgcolor: alpha(t.palette[approved ? 'success' : 'warning'].main, 0.07), border: 1, borderColor: alpha(t.palette[approved ? 'success' : 'warning'].main, 0.35) })}>
      <Typography variant="caption" sx={{ display: 'block', fontWeight: 800 }}>
        {approved ? `Allowed by exception${ex.decidedByName ? ` (${ex.decidedByName})` : ''}` : `Exception requested${ex.requestedByName ? ` by ${ex.requestedByName}` : ''} — waiting for approval`}
      </Typography>
      <Typography variant="caption" sx={{ display: 'block' }}>{ex.reason}</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>To put right: {ex.correctiveAction} — by {day(ex.correctiveDueAt)}</Typography>
      {!approved && (decision?.canDecide || decision?.canWithdraw) && (
        <Stack direction="row" spacing={1} sx={{ mt: 0.75 }}>
          {decision.canDecide && <Button size="small" variant="contained" color="success" onClick={() => onDecide(ex, true)}>Approve</Button>}
          {decision.canDecide && <Button size="small" variant="outlined" color="error" onClick={() => onDecide(ex, false)}>Reject</Button>}
          {decision.canWithdraw && <Button size="small" color="inherit" onClick={() => onWithdraw(ex)}>Withdraw</Button>}
        </Stack>
      )}
    </Box>
  );
}

function Requirement({ item, onAction, decision, onRequest, onDecide, onWithdraw }) {
  const theme = useTheme();
  const tone = SEVERITY[item.severity] || 'default';
  const color = tone === 'default' ? theme.palette.text.secondary : theme.palette[tone].main;
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} alignItems={{ sm: 'center' }}
      sx={{ p: 1.5, borderRadius: 2.5, border: 1, borderColor: alpha(color, 0.3), bgcolor: alpha(color, 0.04) }}>
      <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: color, flexShrink: 0, display: { xs: 'none', sm: 'block' } }} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography sx={{ fontWeight: 800 }}>{item.label}</Typography>
          <Chip size="small" label={words(item.status)} color={tone === 'default' ? 'default' : tone} variant="outlined" sx={{ height: 20, fontSize: 11 }} />
          <Chip size="small" label={DEPARTMENT[item.department] || words(item.department)} sx={{ height: 20, fontSize: 11 }} />
          {item.blocks && <Chip size="small" color="error" label={GATE[item.blocks]?.chip || 'Blocks'} sx={{ height: 20, fontSize: 11, fontWeight: 800 }} />}
          {item.amount ? <Typography variant="caption" fontWeight={800}>{money(item.amount, item.currency)}</Typography> : null}
        </Stack>
        <Typography variant="body2" sx={{ mt: 0.25 }}>{item.detail}</Typography>
        {item.why && <Typography variant="caption" color="text.secondary">{item.why}</Typography>}
        <ExceptionNote item={item} decision={decision} onDecide={onDecide} onWithdraw={onWithdraw} />
      </Box>
      <Stack spacing={0.75} sx={{ flexShrink: 0 }}>
        {item.action && (
          <Button size="small" variant={item.severity === 'CRITICAL' ? 'contained' : 'outlined'} color={tone === 'default' ? 'primary' : tone}
            endIcon={<ArrowIcon />} onClick={() => onAction(item)} sx={{ whiteSpace: 'nowrap', borderRadius: 2 }}>
            {item.action.label}
          </Button>
        )}
        {item.blocks && !item.exception && onRequest && (
          <Button size="small" color="inherit" onClick={() => onRequest(item)} sx={{ whiteSpace: 'nowrap', borderRadius: 2, color: 'text.secondary' }}>
            Request exception
          </Button>
        )}
      </Stack>
    </Stack>
  );
}

const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

export function RequestDialog({ item, onClose, onSent, tripId }) {
  const [reason, setReason] = useState('');
  const [fix, setFix] = useState('');
  const [due, setDue] = useState(inDays(2));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setReason(''); setFix(''); setDue(inDays(2)); setError(''); }, [item]);
  const send = async () => {
    setBusy(true); setError('');
    try {
      await api.post(`/fleet/trips/${tripId}/control/exceptions`, { gate: item.blocks, code: item.code, chargeId: item.chargeId, reason, correctiveAction: fix, correctiveDueAt: new Date(`${due}T17:00:00`).toISOString() }, { _silent: true });
      onSent();
    } catch (e) { setError(e?.response?.data?.message || 'Could not send the request'); } finally { setBusy(false); }
  };
  return (
    <Dialog open={!!item} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle sx={{ fontWeight: 900 }}>Request an exception · {item?.label}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {item?.chargeId
            ? 'This charge stays in the plan until an authorized manager approves its exclusion for this trip.'
            : 'Approval lifts this check only. The item stays open until corrected. Safety and legal checks cannot be waived.'}
        </Typography>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2}>
          <TextField label={item?.chargeId ? 'Why does this charge not apply?' : 'Why must the trip go ahead without it?'} value={reason} onChange={(e) => setReason(e.target.value)} multiline minRows={2} fullWidth required />
          <TextField label="What will be done to put it right?" value={fix} onChange={(e) => setFix(e.target.value)} fullWidth required />
          <TextField label="Put right by" type="date" value={due} onChange={(e) => setDue(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ min: inDays(0), max: inDays(30) }} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || reason.trim().length < 10 || fix.trim().length < 5 || !due} onClick={send}>Send for approval</Button>
      </DialogActions>
    </Dialog>
  );
}

function RejectDialog({ ex, onClose, onDone }) {
  const [note, setNote] = useState('');
  useEffect(() => setNote(''), [ex]);
  return (
    <Dialog open={!!ex} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle sx={{ fontWeight: 900 }}>Reject the exception</DialogTitle>
      <DialogContent>
        <TextField autoFocus label="Reason" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} fullWidth sx={{ mt: 1 }} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" color="error" disabled={!note.trim()} onClick={() => onDone(note.trim())}>Reject</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Finance records the driver's excess advance as recovered: cash handed back (with proof) or from pay. */
export function RecoverAdvanceDialog({ tripId, open, onClose, onDone }) {
  const toast = useToast()?.toast;
  const [st, setSt] = useState(null);
  const [method, setMethod] = useState('PAYROLL');
  const [amount, setAmount] = useState('');
  const [instalments, setInstalments] = useState(1);
  const [proof, setProof] = useState(emptyProof('CASH'));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open || !tripId) return undefined;
    let live = true;
    setSt(null); setProof(emptyProof('CASH')); setInstalments(1);
    Promise.resolve(api.get(`/fleet/trips/${tripId}/advances`, { _silent: true }))
      .then((r) => { if (!live) return; const d = r?.data?.data; setSt(d || null); setAmount(d ? String(d.owedByDriver) : ''); setMethod(d?.onPayroll ? 'PAYROLL' : 'CASH_RETURNED'); })
      .catch(() => { if (live) setSt(null); });
    return () => { live = false; };
  }, [open, tripId]);
  const n = Number(amount);
  const missing = !st ? 'Loading' : !(n > 0) ? 'Enter the amount' : n > st.owedByDriver + 0.005 ? 'More than the driver owes'
    : method === 'CASH_RETURNED' ? proofMissing(proof) : null;
  const save = async () => {
    setBusy(true);
    try {
      const body = method === 'CASH_RETURNED'
        ? { method, amount: n, ...proofBody(proof) }
        : { method, amount: n, instalments: Number(instalments) || 1 };
      await api.post(`/fleet/trips/${tripId}/advances/recover`, body, { _silent: true });
      toast?.success(method === 'PAYROLL' ? 'Deduction added to the driver\'s pay' : 'Cash returned recorded');
      onDone?.();
    } catch (e) { toast?.error(e?.response?.data?.message || 'Could not record the recovery'); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle sx={{ fontWeight: 900 }}>Recover the driver&apos;s advance</DialogTitle>
      <DialogContent>
        {!st ? <LinearProgress sx={{ mt: 1 }} /> : (
          <Stack spacing={1.5} sx={{ mt: 0.5 }}>
            <Typography variant="body2" color="text.secondary">
              Advanced {money(st.advanced, st.currency)} · covered by mileage {money(st.settled, st.currency)}
              {st.recovered > 0 ? ` · already recovered ${money(st.recovered, st.currency)}` : ''}
            </Typography>
            <Typography sx={{ fontWeight: 800 }}>The driver owes {money(st.owedByDriver, st.currency)}</Typography>
            {!st.canRecord && <Alert severity="info">Finance records advance recoveries.</Alert>}
            {st.canRecord && (<>
              <TextField select size="small" label="How it is recovered" value={method} onChange={(e) => setMethod(e.target.value)} SelectProps={{ native: true }}>
                <option value="PAYROLL" disabled={!st.onPayroll}>From the driver&apos;s pay{st.onPayroll ? '' : ' (driver not on payroll)'}</option>
                <option value="CASH_RETURNED">Cash handed back</option>
              </TextField>
              <TextField size="small" type="number" label={`Amount (${st.currency || 'TZS'})`} value={amount} onChange={(e) => setAmount(e.target.value)} />
              {method === 'PAYROLL'
                ? <TextField size="small" type="number" label="Over how many pay runs" value={instalments} onChange={(e) => setInstalments(e.target.value)} inputProps={{ min: 1, max: 12 }} helperText="1 takes it all from the next pay run; up to 12" />
                : <PaymentProofFields value={proof} onChange={setProof} uploadUrl="/finance/payments/proof" />}
            </>)}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Close</Button>
        {st?.canRecord && <Button variant="contained" disabled={busy || !!missing} title={missing || ''} onClick={save}>Record recovery</Button>}
      </DialogActions>
    </Dialog>
  );
}

/**
 * @param tripId       the trip
 * @param version      bump to reload (after fuel, expense or mileage changes on the page)
 * @param onIssueFuel  opens the page's Issue fuel dialog (when the user may issue fuel)
 * @param onAddExpense opens the page's Add expense dialog
 * @param onMileage    scrolls to the page's mileage card
 */
export default function TripControlPanel({ tripId, version = 0, onIssueFuel, onAddExpense, onMileage }) {
  const navigate = useNavigate();
  const toast = useToast()?.toast;
  const [data, setData] = useState(null);
  const [exceptions, setExceptions] = useState([]);
  const [showDone, setShowDone] = useState(false);
  const [asking, setAsking] = useState(null);
  const [rejecting, setRejecting] = useState(null);
  const [recovering, setRecovering] = useState(false);
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    if (!tripId) return undefined;
    let live = true;
    Promise.resolve(api.get(`/fleet/trips/${tripId}/control`, { _silent: true }))
      .then((r) => { if (live) setData(r?.data?.data || null); })
      .catch(() => { if (live) setData(null); });
    Promise.resolve(api.get(`/fleet/trips/${tripId}/control/exceptions`, { _silent: true }))
      .then((r) => { if (live) setExceptions(Array.isArray(r?.data?.data) ? r.data.data : []); })
      .catch(() => { if (live) setExceptions([]); });
    return () => { live = false; };
  }, [tripId, version, reload]);

  const decide = async (ex, approve, note) => {
    if (!approve && note == null) { setRejecting(ex); return; }
    try {
      await api.post(`/fleet/trip-control/exceptions/${ex.id}/decide`, { approve, note }, { _silent: true });
      toast?.success(approve ? 'Exception approved' : 'Exception rejected');
      setRejecting(null); refresh();
    } catch (e) { toast?.error(e?.response?.data?.message || 'Could not record the decision'); }
  };
  const withdraw = async (ex) => {
    try { await api.post(`/fleet/trip-control/exceptions/${ex.id}/cancel`, {}, { _silent: true }); refresh(); } catch (e) { toast?.error(e?.response?.data?.message || 'Could not withdraw'); }
  };

  if (!data) return null;
  const { requirements = [], summary = {} } = data;
  const rank = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3, INFO: 4 };
  const open = requirements.filter((r) => r.open).sort((a, b) => (rank[a.severity] ?? 9) - (rank[b.severity] ?? 9));
  const done = requirements.filter((r) => !r.open && r.status !== 'NOT_APPLICABLE');
  const [healthLabel, healthTone] = HEALTH[summary.health] || HEALTH.HEALTHY;
  const blocking = open.filter((r) => r.blocks);
  const gate = blocking[0]?.blocks;
  // Names and who may decide, from the trip's exception list.
  const byId = new Map(exceptions.map((e) => [e.id, e]));
  const enrich = (item) => (item.exception ? { ...item, exception: { ...item.exception, ...(byId.get(item.exception.id) || {}) } } : item);

  const act = (item) => {
    const kind = item.action?.kind;
    if (kind === 'issueFuel' && onIssueFuel) return onIssueFuel();
    if (kind === 'addExpense' && onAddExpense) return onAddExpense();
    if (kind === 'mileage' && onMileage) return onMileage();
    if (kind === 'advanceRecovery') return setRecovering(true);
    if (kind === 'planFromRoute') {
      return Promise.resolve(api.post(`/fleet/trips/${tripId}/plan-from-route`, {}, { _silent: true }))
        .then((r) => {
          const lines = r?.data?.data?.lines || 0;
          if (lines) toast?.success(`${lines} expense line${lines === 1 ? '' : 's'} planned from the route`);
          else toast?.warning('None of the route\'s standard expenses apply to this trip');
          refresh();
        })
        .catch((e) => toast?.error(e?.response?.data?.message || 'Could not plan the expenses'));
    }
    if (kind === 'approveTripRate') {
      return Promise.resolve(api.post(`/fleet/trips/${tripId}/rate/approve`, {}, { _silent: true }))
        .then(() => { toast?.success('Trip rate approved'); refresh(); })
        .catch((e) => toast?.error(e?.response?.data?.message || 'Could not approve the rate'));
    }
    if (item.action?.to) navigate(item.action.to);
    return null;
  };

  return (
    <Box sx={{ p: 2, mb: 2, borderRadius: '18px', border: 1, borderColor: (t) => alpha(t.palette[healthTone].main, 0.35), bgcolor: 'background.paper', boxShadow: '0 14px 30px -28px rgba(15,23,42,.55)' }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={(t) => ({ width: 44, height: 44, borderRadius: 3, display: 'grid', placeItems: 'center', bgcolor: alpha(t.palette[healthTone].main, 0.12), color: `${healthTone}.main`, flexShrink: 0 })}>
            <ShieldIcon />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontWeight: 900, fontSize: 18 }}>Trip control</Typography>
            <Typography variant="body2" color="text.secondary">
              {open.length ? `${open.length} open item${open.length === 1 ? '' : 's'}${summary.criticalCount ? ` · ${summary.criticalCount} critical` : ''}` : 'Nothing outstanding on this trip'}
              {summary.outstanding ? ` · ${money(summary.outstanding)} still to approve or pay` : ''}
            </Typography>
          </Box>
        </Stack>
        <Chip label={healthLabel} color={healthTone} sx={{ fontWeight: 800 }} />
        <Tooltip title="Requirements met out of those that apply at this stage">
          <Box sx={{ minWidth: 140 }}>
            <Stack direction="row" justifyContent="space-between"><Typography variant="caption" color="text.secondary">Control readiness</Typography><Typography variant="caption" fontWeight={800}>{summary.readinessPct ?? 0}%</Typography></Stack>
            <LinearProgress variant="determinate" value={summary.readinessPct ?? 0} color={healthTone} sx={{ height: 6, borderRadius: 3 }} />
          </Box>
        </Tooltip>
      </Stack>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', md: 'repeat(5, 1fr)' }, gap: 1.5, mt: 2, p: 1.5, borderRadius: 2.5, bgcolor: 'action.hover' }}>
        <StatusTile label="Operations" value={summary.operational} />
        <StatusTile label="Fuel" value={summary.fuel} />
        <StatusTile label="Expenses" value={summary.expense} />
        <StatusTile label="Billing" value={summary.billing} />
        <StatusTile label="Financial" value={summary.financial} />
      </Box>

      {blocking.length > 0 && (
        <Alert severity="error" sx={{ mt: 2, borderRadius: 2.5 }}>
          <strong>{GATE[gate]?.banner || 'Blocked'}</strong> — {blocking.length} item{blocking.length === 1 ? '' : 's'} must be fixed first, or an exception approved:{' '}
          {blocking.map((b) => b.label).join(', ')}.
        </Alert>
      )}

      {open.length > 0 && (
        <Stack spacing={1} sx={{ mt: 2 }}>
          {open.map((raw) => {
            const item = enrich(raw);
            return (
              <Requirement key={item.code} item={item} onAction={act} decision={item.exception ? byId.get(item.exception.id) : null}
                onRequest={setAsking} onDecide={(ex, approve) => decide(ex, approve)} onWithdraw={withdraw} />
            );
          })}
        </Stack>
      )}

      <RequestDialog item={asking} tripId={tripId} onClose={() => setAsking(null)}
        onSent={() => { setAsking(null); toast?.success('Exception sent for approval'); refresh(); }} />
      <RecoverAdvanceDialog tripId={tripId} open={recovering} onClose={() => setRecovering(false)}
        onDone={() => { setRecovering(false); refresh(); }} />
      <RejectDialog ex={rejecting} onClose={() => setRejecting(null)} onDone={(note) => decide(rejecting, false, note)} />

      {done.length > 0 && (
        <>
          <Button size="small" color="inherit" onClick={() => setShowDone((v) => !v)} sx={{ mt: 1.5, color: 'text.secondary' }}
            endIcon={<ExpandIcon sx={{ transform: showDone ? 'rotate(180deg)' : 'none', transition: '.2s' }} />}>
            {done.length} done or not yet due
          </Button>
          <Collapse in={showDone} unmountOnExit>
            <Stack spacing={0.75} sx={{ mt: 1 }}>
              {done.map((item) => (
                <Stack key={item.code} direction="row" spacing={1} alignItems="center">
                  <CheckIcon fontSize="small" color={item.status === 'COMPLETED' ? 'success' : 'disabled'} />
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>{item.label}</Typography>
                  <Typography variant="body2" color="text.secondary" noWrap>· {item.status === 'COMPLETED' ? item.detail : item.detail || words(item.status)}</Typography>
                </Stack>
              ))}
            </Stack>
          </Collapse>
        </>
      )}
    </Box>
  );
}

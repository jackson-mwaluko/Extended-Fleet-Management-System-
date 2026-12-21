/*
 * Trip Control Centre: every open trip's health in one place, the money still
 * owed on them and the revenue waiting to be billed; each department's queue
 * of Trip Control items (escalated and overdue first); exceptions waiting for
 * a decision; and the remediation report of finished trips that were never
 * completed (with a CSV export).
 *
 * GET /fleet/trip-control/centre, /fleet/trip-control/remediation,
 * /fleet/trip-control/exceptions.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Checkbox, FormControlLabel, Grid, LinearProgress, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import ControlIcon from '@mui/icons-material/AdminPanelSettingsOutlined';
import CriticalIcon from '@mui/icons-material/ReportOutlined';
import OverdueIcon from '@mui/icons-material/AlarmOutlined';
import EscalatedIcon from '@mui/icons-material/TrendingUpOutlined';
import InvoiceIcon from '@mui/icons-material/RequestQuoteOutlined';
import BlockIcon from '@mui/icons-material/DoNotDisturbOnOutlined';
import ExceptionIcon from '@mui/icons-material/GppMaybeOutlined';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import QueueIcon from '@mui/icons-material/AssignmentLateOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import LossIcon from '@mui/icons-material/TrendingDownOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  ActionButton, PageHero, Paging, PillTabs, Picker, SearchField, StatCard, TableCard, TableScroll, TonePill,
} from '../../components/design/index.jsx';
import { HEALTH, words } from '../../components/fleet/TripControlPanel.jsx';

export const DEPARTMENT = { FLEET: 'Operations', FUEL: 'Fuel', COMMERCIAL: 'Commercial', FINANCE: 'Finance', TREASURY: 'Treasury' };
const PRIORITY = { CRITICAL: 'error', HIGH: 'warning', MEDIUM: 'info', LOW: 'primary' };
const n = (v) => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const isoDay = (d) => new Date(d).toISOString().slice(0, 10);
/** "USD 4,200 · TZS 1,500,000" from { USD: 4200, TZS: 1500000 }. */
export const moneyText = (bag) => {
  const parts = Object.entries(bag || {}).filter(([, v]) => Number(v)).map(([c, v]) => `${c} ${n(v)}`);
  return parts.length ? parts.join(' · ') : '—';
};
const PAGE = 15;

/* ── Department queues ───────────────────────────────────────────────── */

function Queues({ queues, initialFilter }) {
  const navigate = useNavigate();
  const busiest = [...queues].sort((a, b) => b.escalated - a.escalated || b.overdue - a.overdue || b.open - a.open)[0];
  const [dept, setDept] = useState(initialFilter === 'all' ? busiest?.department || 'FLEET' : 'ALL');
  const [filter, setFilter] = useState(initialFilter || 'all');
  const [page, setPage] = useState(1);
  const matches = (i) => filter === 'overdue' ? i.overdue : filter === 'escalated' ? i.escalationLevel > 0 : true;
  const departments = queues.map((q) => ({ ...q, items: q.items.filter(matches) }));
  const all = departments.flatMap((q) => q.items.map((i) => ({ ...i, department: q.label })))
    .sort((a, b) => b.escalationLevel - a.escalationLevel || Number(b.overdue) - Number(a.overdue) || b.ageDays - a.ageDays);
  const q = departments.find((x) => x.department === dept);
  const items = dept === 'ALL' ? all : q?.items || [];
  useEffect(() => setPage(1), [dept, filter]);
  return (
    <>
      <PillTabs value={dept} onChange={setDept} tabs={[
        { key: 'ALL', label: 'All departments', count: all.length },
        ...departments.map((x) => ({ key: x.department, label: DEPARTMENT[x.department] || x.label, count: x.items.length })),
      ]} />
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ my: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          {dept === 'ALL' ? `${items.length} across all departments` : q?.open ? `${q.open} open · ${q.overdue} overdue · ${q.escalated} escalated · oldest ${q.oldestDays} day${q.oldestDays === 1 ? '' : 's'}` : 'Nothing waiting on this department.'}
        </Typography>
        <Picker label="Show" value={filter} onChange={setFilter} options={{ all: 'All items', overdue: 'Overdue', escalated: 'Escalated' }} />
      </Stack>
      <TableCard>
        <TableScroll>
          <Table size="small">
            <TableHead><TableRow><TableCell>Priority</TableCell><TableCell>Item</TableCell><TableCell>Trip</TableCell><TableCell>Waiting</TableCell><TableCell>Due</TableCell><TableCell align="right" /></TableRow></TableHead>
            <TableBody>
              {items.slice((page - 1) * PAGE, page * PAGE).map((i) => (
                <TableRow key={i.id} hover>
                  <TableCell>
                    <Stack spacing={0.5} alignItems="flex-start">
                      <TonePill style={{ label: words(i.priority), color: PRIORITY[i.priority] || 'primary' }} />
                      {i.escalationLevel > 0 && <TonePill style={{ label: i.escalationLevel >= 2 ? 'Escalated to management' : 'Escalated to managers', color: 'error' }} />}
                    </Stack>
                  </TableCell>
                  <TableCell sx={{ minWidth: 260 }}>
                    {i.department && <Typography variant="caption" color="text.secondary">{i.department}</Typography>}
                    <Typography fontWeight={800}>{String(i.title || '').split(' · ')[0]}</Typography>
                    <Typography variant="body2" color="text.secondary">{i.detail}</Typography>
                    {i.amount ? <Typography variant="caption" color="text.secondary">{i.currency} {n(i.amount)}</Typography> : null}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    <Typography fontWeight={700}>{i.trip?.number || '—'}</Typography>
                    <Typography variant="caption" color="text.secondary">{[i.trip?.truck, i.trip?.client].filter(Boolean).join(' · ')}</Typography>
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{i.ageDays} day{i.ageDays === 1 ? '' : 's'}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{i.dueAt ? <TonePill style={{ label: i.overdue ? `Overdue · ${day(i.dueAt)}` : day(i.dueAt), color: i.overdue ? 'error' : 'info' }} /> : '—'}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    <Button size="small" onClick={() => navigate(i.trip?.id ? `/fleet/trips/${i.trip.id}/updates` : '/fleet/trips')}>Open trip</Button>
                    {i.link && !i.link.startsWith('/fleet/trips/') && <Button size="small" variant="outlined" sx={{ ml: 1, borderRadius: '10px' }} onClick={() => navigate(i.link)}>Fix it</Button>}
                  </TableCell>
                </TableRow>
              ))}
              {!items.length && <TableRow><TableCell colSpan={6}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No items here.</Typography></TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableScroll>
        <Paging page={page} total={items.length} pageSize={PAGE} onChange={setPage} noun="item" />
      </TableCard>
    </>
  );
}

/* ── Trips ───────────────────────────────────────────────────────────── */

const TRIP_FILTERS = { unbilled: 'Delivered, not invoiced', blockedDeparture: 'Cannot depart', owed: 'Still to pay or approve' };

function Trips({ trips, requested }) {
  const navigate = useNavigate();
  const [health, setHealth] = useState(requested === 'risk' ? 'RISK' : '');
  const [focus, setFocus] = useState(Object.hasOwn(TRIP_FILTERS, requested) ? requested : '');
  const [lossOnly, setLossOnly] = useState(requested === 'loss');
  const [dept, setDept] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const rows = trips.filter((t) => (!health || t.health === health || (health === 'RISK' && ['CRITICAL', 'AT_RISK'].includes(t.health)))
    && (!focus || (focus === 'owed' ? Object.keys(t.owed || {}).length > 0 : t[focus])) && (!dept || t.departments.includes(dept)) && (!lossOnly || t.loss)
    && (!search || [t.number, t.truck, t.driver, t.client].filter(Boolean).join(' ').toLowerCase().includes(search.toLowerCase())));
  useEffect(() => setPage(1), [health, dept, search, lossOnly, focus]);
  return (
    <>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <SearchField value={search} onChange={setSearch} placeholder="Search trip, truck, driver or customer" />
        <Picker label="Health" value={health} onChange={setHealth} options={{ '': 'Any health', RISK: 'Critical or at risk', ...Object.fromEntries(Object.entries(HEALTH).map(([k, [l]]) => [k, l])) }} />
        <Picker label="Trip filter" value={focus} onChange={setFocus} options={{ '': 'All trips', ...TRIP_FILTERS }} />
        <Picker label="Waiting on" value={dept} onChange={setDept} options={{ '': 'Any department', ...DEPARTMENT }} />
        <FormControlLabel control={<Checkbox checked={lossOnly} onChange={(e) => setLossOnly(e.target.checked)} />} label="Making a loss" sx={{ whiteSpace: 'nowrap' }} />
      </Stack>
      <TableCard>
        <TableScroll>
          <Table size="small">
            <TableHead><TableRow><TableCell>Trip</TableCell><TableCell>Status</TableCell><TableCell>Health</TableCell><TableCell>Ready</TableCell><TableCell>Most urgent</TableCell><TableCell>Billing</TableCell></TableRow></TableHead>
            <TableBody>
              {rows.slice((page - 1) * PAGE, page * PAGE).map((t) => {
                const [label, color] = HEALTH[t.health] || [t.health, 'primary'];
                return (
                  <TableRow key={t.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/fleet/trips/${t.id}/updates`)}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      <Typography fontWeight={800}>{t.number}</Typography>
                      <Typography variant="caption" color="text.secondary">{[t.truck, t.driver, t.client].filter(Boolean).join(' · ')}</Typography>
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{words(t.status)}</TableCell>
                    <TableCell><TonePill style={{ label, color: color === 'default' ? 'primary' : color }} /></TableCell>
                    <TableCell sx={{ minWidth: 110 }}>
                      <Typography variant="body2" fontWeight={700}>{t.readinessPct}%</Typography>
                      <LinearProgress variant="determinate" value={t.readinessPct} sx={{ height: 6, borderRadius: 3 }} color={t.readinessPct >= 80 ? 'success' : t.readinessPct >= 50 ? 'warning' : 'error'} />
                    </TableCell>
                    <TableCell sx={{ minWidth: 240 }}>
                      {t.top ? (<>
                        <Typography variant="body2" fontWeight={800}>{t.top.label} <Typography component="span" variant="caption" color="text.secondary">· {DEPARTMENT[t.top.department] || t.top.department}</Typography></Typography>
                        <Typography variant="caption" color="text.secondary">{t.top.detail}</Typography>
                        {t.openCount > 1 && <Typography variant="caption" color="text.secondary" display="block">+{t.openCount - 1} more</Typography>}
                      </>) : <Typography variant="body2" color="text.secondary">Nothing pending</Typography>}
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {words(t.billing)}
                      {focus === 'owed' && <Typography variant="body2">{moneyText(t.owed)}</Typography>}
                      {t.loss && <Box sx={{ mt: 0.5 }}><TonePill style={{ label: `Loss ${t.loss.currency} ${n(t.loss.amount)}`, color: 'error' }} /></Box>}
                    </TableCell>
                  </TableRow>
                );
              })}
              {!rows.length && <TableRow><TableCell colSpan={6}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No trips match.</Typography></TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableScroll>
        <Paging page={page} total={rows.length} pageSize={PAGE} onChange={setPage} noun="trip" />
      </TableCard>
    </>
  );
}

/* ── Exceptions waiting for a decision ───────────────────────────────── */

function Exceptions({ onChanged }) {
  const toast = useToast()?.toast;
  const navigate = useNavigate();
  const [rows, setRows] = useState(null);
  const [notes, setNotes] = useState({});
  const load = useCallback(() => {
    Promise.resolve(api.get('/fleet/trip-control/exceptions', { params: { status: 'PENDING' }, _silent: true }))
      .then((r) => setRows(r?.data?.data || [])).catch(() => setRows([]));
  }, []);
  useEffect(() => { load(); }, [load]);
  const decide = async (ex, approve) => {
    const note = (notes[ex.id] || '').trim();
    if (!approve && note.length < 5) { toast?.error('Give the reason for rejecting (5 characters or more)'); return; }
    try {
      await api.post(`/fleet/trip-control/exceptions/${ex.id}/decide`, { approve, note: note || undefined }, { _silent: true });
      toast?.success(approve ? 'Exception approved' : 'Exception rejected');
      load(); onChanged?.();
    } catch (e) { toast?.error(e?.response?.data?.message || 'Could not record the decision'); }
  };
  if (!rows) return <LinearProgress />;
  if (!rows.length) return <Alert severity="success" sx={{ borderRadius: '14px' }}>No exception is waiting for a decision.</Alert>;
  return (
    <Stack spacing={1.5}>
      {rows.map((ex) => (
        <Card key={ex.id} variant="outlined" sx={{ p: 2, borderRadius: '16px' }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
            <Box sx={{ flex: 1 }}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography fontWeight={850}>{ex.gate === 'EXPENSE_PLAN' ? 'Exclude standard charge' : words(ex.code)}</Typography>
                <TonePill style={{ label: ex.gate === 'EXPENSE_PLAN' ? 'Trip plan' : ex.gate === 'DEPARTURE' ? 'Departure' : 'Financial close', color: 'warning' }} />
                <Button size="small" onClick={() => navigate(`/fleet/trips/${ex.tripId}/updates`)}>{ex.trip?.number || 'Open trip'}</Button>
              </Stack>
              <Typography variant="body2" sx={{ mt: 0.5 }}>{ex.reason}</Typography>
              <Typography variant="caption" color="text.secondary">Corrective action: {ex.correctiveAction} · by {day(ex.correctiveDueAt)} · asked by {ex.requestedByName || 'someone'} on {day(ex.requestedAt)}</Typography>
            </Box>
            {ex.canDecide ? (
              <Stack spacing={1} sx={{ minWidth: 260 }}>
                <TextField size="small" label="Note (needed to reject)" value={notes[ex.id] || ''} onChange={(e) => setNotes((m) => ({ ...m, [ex.id]: e.target.value }))} />
                <Stack direction="row" spacing={1} justifyContent="flex-end">
                  <Button color="error" onClick={() => decide(ex, false)}>Reject</Button>
                  <Button variant="contained" color="success" disableElevation onClick={() => decide(ex, true)}>Approve</Button>
                </Stack>
              </Stack>
            ) : <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>Another approver decides</Typography>}
          </Stack>
        </Card>
      ))}
    </Stack>
  );
}

/* ── Historical remediation ──────────────────────────────────────────── */

function Remediation() {
  const toast = useToast()?.toast;
  const navigate = useNavigate();
  const today = new Date();
  const [from, setFrom] = useState(isoDay(new Date(today.getFullYear() - 1, today.getMonth(), today.getDate())));
  const [to, setTo] = useState(isoDay(today));
  const [dept, setDept] = useState('');
  const [issue, setIssue] = useState('');
  const [reconciled, setReconciled] = useState(true);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const params = useMemo(() => ({ from, to, ...(dept ? { department: dept } : {}), ...(issue ? { issue } : {}), ...(reconciled ? {} : { reconciled: '0' }) }), [from, to, dept, issue, reconciled]);
  const run = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.get('/fleet/trip-control/remediation', { params, _silent: true });
      setData(r?.data?.data || null); setPage(1);
    } catch (e) { toast?.error(e?.response?.data?.message || 'Could not build the report'); } finally { setLoading(false); }
  }, [params, toast]);
  useEffect(() => { run(); }, [run]);
  const exportCsv = async () => {
    try {
      const res = await api.get('/fleet/trip-control/remediation', { params: { ...params, format: 'csv' }, responseType: 'blob', _silent: true });
      const url = URL.createObjectURL(new Blob([res.data], { type: 'text/csv' }));
      const a = document.createElement('a');
      a.href = url; a.download = `trip-remediation-${from}-to-${to}.csv`; a.click();
      URL.revokeObjectURL(url);
    } catch { toast?.error('Could not export the report'); }
  };
  const labels = data?.issueLabels || {};
  return (
    <>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Finished trips that were never completed: what is missing on each, by issue. Work through it department by department, then export it for the record.
      </Typography>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
        <TextField size="small" type="date" label="From" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '14px' } }} />
        <TextField size="small" type="date" label="To" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '14px' } }} />
        <Picker label="Department" value={dept} onChange={setDept} options={{ '': 'Every department', ...DEPARTMENT }} />
        <Picker label="Issue" value={issue} onChange={setIssue} options={{ '': 'Every issue', ...labels }} sx={{ minWidth: 220 }} />
        <FormControlLabel control={<Checkbox checked={reconciled} onChange={(e) => setReconciled(e.target.checked)} />} label="Include trips Finance has closed" />
        <Box sx={{ flex: 1 }} />
        <ActionButton startIcon={<DownloadIcon />} onClick={exportCsv} disabled={!data?.withGaps}>Export CSV</ActionButton>
      </Stack>
      {loading && <LinearProgress sx={{ mb: 2 }} />}
      {data?.truncated && <Alert severity="warning" sx={{ mb: 2, borderRadius: '14px' }}>More than {n(data.checked)} finished trips in this period: only the newest {n(data.checked)} were checked. Narrow the dates to see the rest.</Alert>}
      {data && (
        <>
          <Grid container spacing={1.5} sx={{ mb: 2 }}>
            {data.issues.map((i) => (
              <Grid item xs={12} sm={6} md={4} lg={3} key={i.code}>
                <Card variant="outlined" onClick={() => setIssue(issue === i.code ? '' : i.code)} sx={{ p: 1.5, borderRadius: '14px', cursor: 'pointer', borderColor: issue === i.code ? 'primary.main' : 'divider' }}>
                  <Typography fontWeight={850}>{i.label}</Typography>
                  <Typography variant="body2">{i.trips} trip{i.trips === 1 ? '' : 's'} · {DEPARTMENT[i.department] || i.department}</Typography>
                  {moneyText(i.amounts) !== '—' && <Typography variant="caption" color="text.secondary">{moneyText(i.amounts)}</Typography>}
                </Card>
              </Grid>
            ))}
          </Grid>
          <TableCard>
            <TableScroll>
              <Table size="small">
                <TableHead><TableRow><TableCell>Trip</TableCell><TableCell>Date</TableCell><TableCell>Status</TableCell><TableCell>What is missing</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.trips.slice((page - 1) * PAGE, page * PAGE).map((t) => (
                    <TableRow key={t.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/fleet/trips/${t.id}/updates`)}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        <Typography fontWeight={800}>{t.number}</Typography>
                        <Typography variant="caption" color="text.secondary">{[t.truck, t.driver, t.client].filter(Boolean).join(' · ')}</Typography>
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(t.date)}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{words(t.status)}</TableCell>
                      <TableCell>
                        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                          {t.gaps.map((g) => <TonePill key={g.code} style={{ label: g.amount ? `${g.label} · ${g.currency || ''} ${n(g.amount)}` : g.label, color: PRIORITY[g.severity] || 'primary' }} />)}
                        </Stack>
                      </TableCell>
                    </TableRow>
                  ))}
                  {!data.trips.length && <TableRow><TableCell colSpan={4}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No finished trip in this period is missing anything.</Typography></TableCell></TableRow>}
                </TableBody>
              </Table>
            </TableScroll>
            <Paging page={page} total={data.trips.length} pageSize={PAGE} onChange={setPage} noun="trip" extra={`${data.checked} finished trips checked`} />
          </TableCard>
        </>
      )}
    </>
  );
}

/* ── The page ────────────────────────────────────────────────────────── */

export default function TripControlCentre() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('view');
  const { key } = useLocation();
  const view = ['trips', 'risk', 'loss', ...Object.keys(TRIP_FILTERS)].includes(requested)
    ? 'trips' : ['exceptions', 'remediation'].includes(requested) ? requested : 'queues';
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.get('/fleet/trip-control/centre', { _silent: true });
      setData(r?.data?.data || null); setError(null);
    } catch (e) { setError(e?.response?.data?.message || 'Could not load the Trip Control Centre'); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const go = (target) => {
    const next = new URLSearchParams(params);
    if (target === 'queues') next.delete('view');
    else next.set('view', target);
    setParams(next, { replace: true });
  };
  const t = data?.totals;
  return (
    <Box>
      <PageHero icon={ControlIcon} title="Trip Control Centre" art="chart"
        subtitle="What every trip still owes, who it is waiting on, and what was never completed."
        actions={<ActionButton startIcon={<RefreshIcon />} onClick={load} disabled={loading}>Refresh</ActionButton>} />
      {loading && !data && <LinearProgress sx={{ mt: 2 }} />}
      {error && <Alert severity="error" sx={{ mt: 2, borderRadius: '14px' }}>{error}</Alert>}
      {t && (
        <Grid container spacing={2} sx={{ mt: 0.5, mb: 2.5 }}>
          <Grid item xs={12} sm={6} lg={3}><StatCard icon={TruckIcon} label="Trips watched" value={n(t.trips)} hint={`${t.health.HEALTHY || 0} healthy · ${t.health.ATTENTION_REQUIRED || 0} need attention`} onClick={() => go('trips')} /></Grid>
          <Grid item xs={12} sm={6} lg={3}><StatCard icon={CriticalIcon} tone="error" label="Critical or at risk" value={n((t.health.CRITICAL || 0) + (t.health.AT_RISK || 0))} hint={`${t.health.CRITICAL || 0} critical`} onClick={() => go('risk')} /></Grid>
          <Grid item xs={12} sm={6} lg={3}><StatCard icon={OverdueIcon} tone="warning" label="Overdue items" value={n(t.overdueActions)} hint={`${t.openActions} open across departments`} onClick={() => go('overdue')} /></Grid>
          <Grid item xs={12} sm={6} lg={3}><StatCard icon={EscalatedIcon} tone="error" label="Escalated" value={n(t.escalatedActions)} hint="Overdue past their due time" onClick={() => go('escalated')} /></Grid>
          <Grid item xs={12} sm={6} lg={3}><StatCard icon={InvoiceIcon} tone="info" label="Delivered, not invoiced" value={n(t.deliveredNotInvoiced)} size={22} hint={moneyText(t.unbilled)} onClick={() => go('unbilled')} /></Grid>
          <Grid item xs={12} sm={6} lg={3}><StatCard icon={BlockIcon} tone="warning" label="Cannot depart" value={n(t.blockedDeparture)} size={22} hint={`${t.noRate} without a rate · ${t.fuelNotIssued} without fuel`} onClick={() => go('blockedDeparture')} /></Grid>
          <Grid item xs={12} sm={6} lg={3}><StatCard icon={QueueIcon} tone="success" label="Still to pay or approve" value={moneyText(t.owed)} size={18} hint="Mileage, expenses and advances" onClick={() => go('owed')} /></Grid>
          <Grid item xs={12} sm={6} lg={3}><StatCard icon={ExceptionIcon} tone="primary" label="Exceptions to decide" value={n(t.pendingExceptions)} size={22} onClick={() => go('exceptions')} /></Grid>
          <Grid item xs={12} sm={6} lg={3}><StatCard icon={LossIcon} tone="error" label="Making a loss" value={n(t.lossTrips)} size={22} hint={t.lossTrips ? `${moneyText(t.losses)} lost · provisional until Finance closes` : 'No delivered trip is below cost'} onClick={() => go('loss')} /></Grid>
        </Grid>
      )}
      <Box sx={{ mb: 2 }}>
        <PillTabs value={view} onChange={go} tabs={[
          { key: 'queues', label: 'Department queues', icon: QueueIcon, count: t?.openActions },
          { key: 'trips', label: 'Trips', icon: TruckIcon, count: t?.trips },
          { key: 'exceptions', label: 'Exceptions', icon: ExceptionIcon, count: t?.pendingExceptions },
          { key: 'remediation', label: 'Remediation', icon: HistoryIcon },
        ]} />
      </Box>
      {view === 'queues' && data && <Queues key={key} queues={data.queues} initialFilter={requested === 'escalated' ? 'escalated' : requested === 'overdue' ? 'overdue' : 'all'} />}
      {view === 'trips' && data && <Trips key={key} trips={data.trips} requested={requested} />}
      {view === 'exceptions' && <Exceptions onChanged={load} />}
      {view === 'remediation' && <Remediation />}
    </Box>
  );
}

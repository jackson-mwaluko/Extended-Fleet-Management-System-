/*
 * Payroll Runs: the latest run's figures, every run with what it covers and
 * where it stands, filters, export, a three-field "New Run" panel, and the
 * payroll periods (create, close, reopen) on their own tab.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Autocomplete, Box, Button, Card, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Drawer, IconButton,
  InputAdornment, Menu, MenuItem, Pagination, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs,
  TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddRounded';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/CloseRounded';
import RunsIcon from '@mui/icons-material/StorageRounded';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import GrossIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import NetIcon from '@mui/icons-material/PaymentsOutlined';
import YearIcon from '@mui/icons-material/SellOutlined';
import ListIcon from '@mui/icons-material/ListAltRounded';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import ExportIcon from '@mui/icons-material/FileDownloadOutlined';
import ImportIcon from '@mui/icons-material/NoteAddOutlined';
import ResetIcon from '@mui/icons-material/RestartAltRounded';
import DocIcon from '@mui/icons-material/DescriptionOutlined';
import ViewIcon from '@mui/icons-material/VisibilityOutlined';
import MoreIcon from '@mui/icons-material/MoreVertRounded';
import UpIcon from '@mui/icons-material/ArrowUpwardRounded';
import DownIcon from '@mui/icons-material/ArrowDownwardRounded';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import { api, downloadFile } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';
import { useEmployeeOptions, useDepartments, empName } from './payrollLookups.js';
import { TYPE } from '../../theme/typeScale.js';

/* ── Look ───────────────────────────────────────────────────────────────── */

const card = {
  borderRadius: '18px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), backgroundImage: 'none',
  boxShadow: (t) => (t.palette.mode === 'light' ? '0 1px 2px rgba(16,24,40,.04), 0 8px 24px rgba(16,24,40,.05)' : 'none'),
};
const btn = { borderRadius: '12px', textTransform: 'none', fontWeight: 800, boxShadow: 'none', height: 44, px: 2.25, fontSize: TYPE.body };
const field = { '& .MuiOutlinedInput-root': { borderRadius: '12px' }, '& .MuiInputBase-input': { fontSize: TYPE.body }, '& .MuiInputLabel-root': { fontSize: TYPE.body } };
const PAGE_SIZE = 10;

const CATEGORIES = ['NORMAL_STAFF', 'DRIVER', 'TRANSPORT_COORDINATOR', 'WORKSHOP_STAFF', 'MECHANIC', 'CASUAL_WORKER', 'MANAGEMENT', 'EXECUTIVE'];
const SCOPES = [['COMPANY', 'Whole company'], ['CATEGORY', 'One category'], ['DEPARTMENT', 'One department'], ['EMPLOYEES', 'Named employees']];
const words = (s) => String(s || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

/** Where a run stands, grouped the way people talk about it. */
export const STATUS_GROUPS = [
  { key: 'DRAFT', label: 'Draft', color: '#64748b', statuses: ['DRAFT', 'IMPORTING_INPUTS', 'CALCULATING'] },
  { key: 'CALCULATED', label: 'Calculated', color: '#4f46e5', statuses: ['CALCULATED'] },
  { key: 'REVIEW', label: 'In review', color: '#d97706', statuses: ['REVIEW_REQUIRED', 'PENDING_HR_REVIEW', 'PENDING_FINANCE_REVIEW', 'PENDING_GENERAL_MANAGER_REVIEW', 'PENDING_FINAL_APPROVAL'] },
  { key: 'APPROVED', label: 'Approved', color: '#16a34a', statuses: ['APPROVED', 'LOCKED', 'PAYSLIPS_GENERATED'] },
  { key: 'PAYING', label: 'Paying', color: '#2563eb', statuses: ['PAYMENT_FILE_GENERATED', 'PAYMENT_SUBMITTED', 'PARTIALLY_PAID'] },
  { key: 'PAID', label: 'Paid', color: '#15803d', statuses: ['PAID', 'STATUTORY_REMITTANCE_PENDING', 'COMPLETED'] },
  { key: 'STOPPED', label: 'Cancelled / reversed', color: '#dc2626', statuses: ['CANCELLED', 'REVERSED'] },
];
const GROUP_OF = Object.fromEntries(STATUS_GROUPS.flatMap((g) => g.statuses.map((s) => [s, g])));
const CANCELLABLE = ['DRAFT', 'IMPORTING_INPUTS', 'CALCULATED', 'REVIEW_REQUIRED'];
const LIVE = (r) => r.status !== 'CANCELLED' && r.status !== 'REVERSED';
export const coverKind = (r) => (r.employeeIds?.length ? 'EMPLOYEES' : r.departmentId ? 'DEPARTMENT' : r.category ? 'CATEGORY' : 'COMPANY');

/* ── Helpers ────────────────────────────────────────────────────────────── */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDate(v) {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : `${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2, '0')}, ${d.getFullYear()}`;
}
/** "2026-01" → "Jan 2026"; falls back to the period's name. */
export function periodText(p) {
  const m = String(p?.periodCode || '').match(/^(\d{4})-(\d{2})$/);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : p?.name || p?.periodCode || '—';
}
const money = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
const initials = (name) => String(name || '?').split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

/** Runs started this year, and the change against the same point last year. */
export function runsThisYear(runs, now = new Date()) {
  const y = now.getFullYear();
  const live = runs.filter(LIVE);
  const thisYear = live.filter((r) => new Date(r.createdAt).getFullYear() === y).length;
  const sameDayLastYear = new Date(now); sameDayLastYear.setFullYear(y - 1);
  const lastYear = live.filter((r) => { const d = new Date(r.createdAt); return d.getFullYear() === y - 1 && d <= sameDayLastYear; }).length;
  return { count: thisYear, change: lastYear ? Math.round(((thisYear - lastYear) / lastYear) * 100) : null };
}

/* ── Small pieces ───────────────────────────────────────────────────────── */

function Pill({ status }) {
  const g = GROUP_OF[status] || STATUS_GROUPS[0];
  const label = status === 'CANCELLED' ? 'Cancelled' : status === 'REVERSED' ? 'Reversed' : status === 'LOCKED' ? 'Locked' : status === 'REVIEW_REQUIRED' ? 'Needs review' : g.label;
  return (
    <Tooltip title={words(status)}>
      <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6, px: 1.1, py: 0.35, borderRadius: '8px', fontSize: TYPE.small, fontWeight: 800, whiteSpace: 'nowrap', color: g.color, bgcolor: alpha(g.color, 0.1) }}>
        <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: g.color }} />{label}
      </Box>
    </Tooltip>
  );
}

function Figure({ icon: Icon, color, label, value, hint, change }) {
  return (
    <Card sx={{ ...card, p: 2, display: 'flex', alignItems: 'center', gap: 1.75, minWidth: 0, background: (t) => `linear-gradient(135deg, ${alpha(color, t.palette.mode === 'dark' ? 0.14 : 0.07)}, transparent 70%)` }}>
      <Box sx={{ width: 52, height: 52, borderRadius: '14px', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, 0.13) }}><Icon /></Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography sx={{ fontSize: TYPE.body, fontWeight: 750 }} noWrap>{label}</Typography>
        <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, lineHeight: 1.15, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }} noWrap>{value}</Typography>
        {hint && <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }} noWrap>{hint}</Typography>}
      </Box>
      {change != null && (
        <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, px: 1, py: 0.4, borderRadius: '10px', fontSize: TYPE.small, fontWeight: 850, color: change >= 0 ? '#15803d' : '#b91c1c', bgcolor: alpha(change >= 0 ? '#16a34a' : '#dc2626', 0.1) }}>
          {change >= 0 ? <UpIcon sx={{ fontSize: 16 }} /> : <DownIcon sx={{ fontSize: 16 }} />}{change >= 0 ? '+' : ''}{change}%
        </Box>
      )}
    </Card>
  );
}

/* ── New run panel ──────────────────────────────────────────────────────── */

function NewRunPanel({ open, onClose, periods, presetPeriodId, onCreated }) {
  const { toast } = useToast();
  const employees = useEmployeeOptions();
  const departments = useDepartments();
  const [form, setForm] = useState({ periodId: '', scope: 'COMPANY', category: '', departmentId: '', employees: [] });
  const [saving, setSaving] = useState(false);
  const openPeriods = periods.filter((p) => !p.isClosed);

  useEffect(() => {
    if (open) setForm({ periodId: presetPeriodId || openPeriods[0]?.id || '', scope: 'COMPANY', category: '', departmentId: '', employees: [] });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const ready = form.periodId && (form.scope !== 'CATEGORY' || form.category) && (form.scope !== 'DEPARTMENT' || form.departmentId) && (form.scope !== 'EMPLOYEES' || form.employees.length);
  const create = async () => {
    const body = { periodId: form.periodId };
    if (form.scope === 'CATEGORY') body.category = form.category;
    if (form.scope === 'DEPARTMENT') body.departmentId = form.departmentId;
    if (form.scope === 'EMPLOYEES') body.employeeIds = form.employees.map((e) => e.id);
    setSaving(true);
    try {
      const r = await api.post('/payroll/runs', body, { _silent: true });
      toast.success(`Run ${r.data.data.reference} created`);
      onCreated(r.data.data);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create the run'); } finally { setSaving(false); }
  };

  return (
    <Drawer anchor="right" open={open} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 440 }, borderTopLeftRadius: { sm: 20 }, borderBottomLeftRadius: { sm: 20 } } }}>
      <Stack sx={{ height: '100%' }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 3, pt: 2.5, pb: 1.5 }}>
          <Typography component="h2" sx={{ fontSize: TYPE.section, fontWeight: 900 }}>New Payroll Run</Typography>
          <IconButton onClick={onClose} aria-label="Close"><CloseIcon /></IconButton>
        </Stack>
        <Divider />
        <Stack spacing={2.25} sx={{ flex: 1, overflow: 'auto', px: 3, py: 2.5 }}>
          <TextField select label="Period *" value={form.periodId} onChange={(e) => setForm({ ...form, periodId: e.target.value })} sx={field}
            helperText={openPeriods.length ? 'Closed periods cannot take new runs.' : 'No open period. Create one on the Payroll Periods tab first.'}>
            {openPeriods.map((p) => <MenuItem key={p.id} value={p.id}>{p.name} ({p.periodCode})</MenuItem>)}
          </TextField>
          <TextField select label="Covers *" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })} sx={field}>
            {SCOPES.map(([v, t]) => <MenuItem key={v} value={v}>{t}</MenuItem>)}
          </TextField>
          {form.scope === 'CATEGORY' && (
            <TextField select label="Category *" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} sx={field}>
              {CATEGORIES.map((c) => <MenuItem key={c} value={c}>{words(c)}</MenuItem>)}
            </TextField>
          )}
          {form.scope === 'DEPARTMENT' && (
            <TextField select label="Department *" value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })} sx={field}>
              {departments.map((d) => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
            </TextField>
          )}
          {form.scope === 'EMPLOYEES' && (
            <Autocomplete multiple options={employees} value={form.employees} onChange={(_e, v) => setForm({ ...form, employees: v })}
              getOptionLabel={(o) => `${empName(o)} (${o.employeeNo || ''})`} isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(params) => <TextField {...params} label="Employees *" sx={field} />} />
          )}
          <Box sx={{ p: 1.5, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.primary.main, 0.05) }}>
            <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>
              The run starts as a draft. Open it to calculate, review exceptions and send it for approval. Anyone already in another payroll for this period is left out, so nobody is paid twice.
            </Typography>
          </Box>
        </Stack>
        <Divider />
        <Stack direction="row" spacing={1.5} justifyContent="flex-end" sx={{ px: 3, py: 2 }}>
          <Button onClick={onClose} sx={btn} variant="outlined" color="inherit">Cancel</Button>
          <Button variant="contained" sx={btn} disabled={!ready || saving} onClick={create}>{saving ? 'Creating…' : 'Create Run'}</Button>
        </Stack>
      </Stack>
    </Drawer>
  );
}

/* ── Periods tab ────────────────────────────────────────────────────────── */

const BLANK_PERIOD = { name: '', periodCode: '', startDate: '', endDate: '', payDate: '' };
/** "2026-01" → the month's name and first/last days, to fill the period form. */
export function periodFromCode(code) {
  const m = String(code || '').match(/^(\d{4})-(\d{2})$/);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
  const y = Number(m[1]); const mo = Number(m[2]);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const names = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return { name: `${names[mo - 1]} ${y}`, startDate: `${m[1]}-${m[2]}-01`, endDate: `${m[1]}-${m[2]}-${String(last).padStart(2, '0')}`, payDate: `${m[1]}-${m[2]}-${String(last).padStart(2, '0')}` };
}

function PeriodsTab({ periods, loading, currency, canCreate, canClose, onNewRun, onChanged }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(BLANK_PERIOD);
  const [saving, setSaving] = useState(false);

  const setCode = (code) => {
    const auto = periodFromCode(code);
    setForm((f) => ({ ...f, periodCode: code, ...(auto && !f.name && !f.startDate ? auto : {}) }));
  };
  const create = async () => {
    setSaving(true);
    try { await api.post('/payroll/periods', form, { _silent: true }); toast.success('Period created'); setOpen(false); setForm(BLANK_PERIOD); onChanged(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not create the period'); } finally { setSaving(false); }
  };
  const toggle = async (p) => {
    try { await api.patch(`/payroll/periods/${p.id}`, { isClosed: !p.isClosed }, { _silent: true }); toast.success(p.isClosed ? 'Period reopened' : 'Period closed'); onChanged(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not change the period'); }
  };

  return (
    <>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ p: 2 }}>
        <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>A period is the month being paid. Runs are made inside an open period; close it once everyone is paid.</Typography>
        {canCreate && <Button variant="outlined" startIcon={<AddIcon />} sx={{ ...btn, height: 40, flexShrink: 0 }} onClick={() => { setForm(BLANK_PERIOD); setOpen(true); }}>New Period</Button>}
      </Stack>
      <TableContainer>
        <Table sx={{ minWidth: 860, '& td': { fontSize: TYPE.body } }}>
          <TableHead>
            <TableRow>
              <TableCell>Period</TableCell><TableCell>Dates</TableCell><TableCell>Pay date</TableCell><TableCell align="right">Runs</TableCell>
              <TableCell align="right">Employees</TableCell><TableCell align="right">Gross ({currency})</TableCell><TableCell align="right">Net ({currency})</TableCell>
              <TableCell>Status</TableCell><TableCell align="right">Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && <TableRow><TableCell colSpan={9} align="center" sx={{ py: 5 }}><CircularProgress size={26} /></TableCell></TableRow>}
            {!loading && !periods.length && (
              <TableRow><TableCell colSpan={9} align="center" sx={{ py: 5 }}>
                <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 800 }}>No payroll periods yet</Typography>
                <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>Create the month you are paying, then start a run in it.</Typography>
              </TableCell></TableRow>
            )}
            {!loading && periods.map((p) => (
              <TableRow key={p.id} hover>
                <TableCell><Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>{p.name || periodText(p)}</Typography><Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }}>{p.periodCode}</Typography></TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(p.startDate)} – {fmtDate(p.endDate)}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(p.payDate)}</TableCell>
                <TableCell align="right">{p.runCount ?? 0}</TableCell>
                <TableCell align="right">{p.employees ?? 0}</TableCell>
                <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{money(p.totalGross)}</TableCell>
                <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{money(p.totalNet)}</TableCell>
                <TableCell>
                  <Box component="span" sx={{ px: 1.1, py: 0.35, borderRadius: '8px', fontSize: TYPE.small, fontWeight: 800, color: p.isClosed ? '#64748b' : '#16a34a', bgcolor: alpha(p.isClosed ? '#64748b' : '#16a34a', 0.1) }}>{p.isClosed ? 'Closed' : 'Open'}</Box>
                </TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                  {canCreate && !p.isClosed && <Button size="small" startIcon={<AddIcon />} sx={{ textTransform: 'none', fontWeight: 800, fontSize: TYPE.small }} onClick={() => onNewRun(p.id)}>New run</Button>}
                  {canClose && <Button size="small" color={p.isClosed ? 'primary' : 'inherit'} sx={{ textTransform: 'none', fontWeight: 800, fontSize: TYPE.small }} onClick={() => toggle(p)}>{p.isClosed ? 'Reopen' : 'Close'}</Button>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="xs" PaperProps={{ sx: { borderRadius: '18px' } }}>
        <DialogTitle sx={{ fontSize: TYPE.section, fontWeight: 900 }}>New payroll period</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="Month (YYYY-MM) *" placeholder="2026-01" value={form.periodCode} onChange={(e) => setCode(e.target.value.trim())} sx={field} helperText="Typing the month fills in the rest." />
            <TextField label="Name" placeholder="January 2026" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} sx={field} />
            <Stack direction="row" spacing={1.5}>
              <TextField type="date" label="Start *" InputLabelProps={{ shrink: true }} value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} sx={field} fullWidth />
              <TextField type="date" label="End *" InputLabelProps={{ shrink: true }} value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} sx={field} fullWidth />
            </Stack>
            <TextField type="date" label="Pay date" InputLabelProps={{ shrink: true }} value={form.payDate} onChange={(e) => setForm({ ...form, payDate: e.target.value })} sx={field} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={() => setOpen(false)} sx={btn} color="inherit" variant="outlined">Cancel</Button>
          <Button variant="contained" sx={btn} disabled={saving || !form.periodCode || !form.startDate || !form.endDate || form.endDate < form.startDate} onClick={create}>{saving ? 'Creating…' : 'Create'}</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

/* ── Page ───────────────────────────────────────────────────────────────── */

export default function PayrollRuns() {
  const nav = useNavigate();
  const { toast } = useToast();
  const { can } = usePayrollPermissions();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'periods' ? 'periods' : 'runs';
  const [runs, setRuns] = useState([]);
  const [periods, setPeriods] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [cover, setCover] = useState('');
  const [status, setStatus] = useState('');
  const [periodId, setPeriodId] = useState('');
  const [page, setPage] = useState(1);
  const [newRun, setNewRun] = useState(null); // { periodId } when open
  const [menu, setMenu] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [reason, setReason] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importPeriod, setImportPeriod] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const [r, p] = await Promise.all([
      api.get('/payroll/runs').then((x) => x.data?.data || []).catch(() => []),
      api.get('/payroll/periods').then((x) => x.data?.data || []).catch(() => []),
    ]);
    setRuns(r); setPeriods(p); setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPage(1); }, [search, cover, status, periodId]);

  const currency = useMemo(() => {
    const count = {};
    runs.forEach((r) => { count[r.currency || 'TZS'] = (count[r.currency || 'TZS'] || 0) + 1; });
    return Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0] || 'TZS';
  }, [runs]);
  const latest = runs.find((r) => LIVE(r) && Number(r.employeeCount) > 0) || runs.find(LIVE) || null;
  const year = runsThisYear(runs);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const group = STATUS_GROUPS.find((g) => g.key === status);
    return runs.filter((r) => {
      if (cover && coverKind(r) !== cover) return false;
      if (group && !group.statuses.includes(r.status)) return false;
      if (periodId && r.periodId !== periodId) return false;
      if (!q) return true;
      return [r.reference, r.covers, words(r.status), GROUP_OF[r.status]?.label, r.createdByName, periodText(r.period)].join(' ').toLowerCase().includes(q);
    });
  }, [runs, search, cover, status, periodId]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const filtered = Boolean(search || cover || status || periodId);

  const exportRuns = async () => {
    const q = new URLSearchParams();
    const group = STATUS_GROUPS.find((g) => g.key === status);
    if (group?.statuses.length === 1) q.set('status', group.statuses[0]);
    if (periodId) q.set('periodId', periodId);
    try { await downloadFile(`/payroll/runs/export.xlsx${q.toString() ? `?${q}` : ''}`, 'payroll-runs.xlsx'); }
    catch { toast.error('Could not export the runs'); }
  };
  const runImport = async () => {
    setBusy(true);
    try {
      const { data } = await api.post('/payroll/trip-inputs/import-fleet', { periodId: importPeriod }, { _silent: true });
      const d = data?.data || {};
      toast.success(`Driver trip pay imported${d.imported != null ? `: ${d.imported} added` : ''}${d.skipped?.length ? `, ${d.skipped.length} skipped` : ''}`);
      setImportOpen(false);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not import from Fleet'); } finally { setBusy(false); }
  };
  const cancelRun = async () => {
    setBusy(true);
    try {
      await api.post(`/payroll/runs/${cancelling.id}/cancel`, { reason: reason.trim() }, { _silent: true });
      toast.success(`${cancelling.reference} cancelled`);
      setCancelling(null); setReason(''); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not cancel the run'); } finally { setBusy(false); }
  };
  const openPeriods = periods.filter((p) => !p.isClosed);
  const setTab = (v) => setParams(v === 'periods' ? { tab: 'periods' } : {}, { replace: true });

  return (
    <Box>
      {/* Hero */}
      <Card sx={{
        ...card, position: 'relative', overflow: 'hidden', p: { xs: 2.5, md: 3 }, mb: 2.5,
        background: (t) => (t.palette.mode === 'light'
          ? `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.08)}, ${alpha('#c4b5fd', 0.35)})`
          : `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.14)}, ${alpha('#4c1d95', 0.35)})`),
      }}
      >
        <Box component="svg" viewBox="0 0 600 120" preserveAspectRatio="none" aria-hidden sx={{ position: 'absolute', right: 0, bottom: 0, width: { xs: '100%', md: '60%' }, height: '100%', pointerEvents: 'none' }}>
          <path d="M0 120 C 120 110, 200 40, 330 50 S 520 20, 600 0 L 600 120 Z" fill={alpha('#7c3aed', 0.08)} />
          <path d="M120 120 C 240 112, 320 70, 430 76 S 560 60, 600 46 L 600 120 Z" fill={alpha('#a855f7', 0.1)} />
        </Box>
        <Stack aria-hidden direction="row" spacing={-1} sx={{ position: 'absolute', right: { md: 32 }, bottom: 6, display: { xs: 'none', md: 'flex' }, color: (t) => alpha(t.palette.primary.main, 0.55) }}>
          {[44, 52, 60, 70].map((s) => <TruckIcon key={s} sx={{ fontSize: s }} />)}
        </Stack>
        <Stack direction="row" spacing={2} alignItems="center" sx={{ position: 'relative' }}>
          <Box sx={{ width: 64, height: 64, flexShrink: 0, borderRadius: '16px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.background.paper, 0.85), boxShadow: '0 4px 14px rgba(79,70,229,.15)' }}>
            <RunsIcon sx={{ fontSize: 34 }} />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.025em', lineHeight: 1.15 }}>Payroll Runs</Typography>
            <Typography color="text.secondary" sx={{ fontSize: TYPE.lede }}>Create, calculate and process payroll runs</Typography>
          </Box>
        </Stack>
      </Card>

      {/* Figures */}
      <Box sx={{ display: 'grid', gap: 2, mb: 2.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(4, 1fr)' } }}>
        <Figure icon={PeopleIcon} color="#4f46e5" label="Employees" value={latest ? Number(latest.employeeCount).toLocaleString() : '—'} hint={latest ? `Latest run · ${periodText(latest.period)}` : 'No run yet'} />
        <Figure icon={GrossIcon} color="#16a34a" label="Total Gross" value={latest ? `${latest.currency || currency} ${money(latest.totalGross)}` : '—'} hint={latest ? latest.reference : null} />
        <Figure icon={NetIcon} color="#2563eb" label="Total Net Pay" value={latest ? `${latest.currency || currency} ${money(latest.totalNet)}` : '—'} hint={latest ? latest.covers : null} />
        <Figure icon={YearIcon} color="#d97706" label="Runs This Year" value={year.count} hint="Cancelled and reversed runs not counted" change={year.change} />
      </Box>

      <Card sx={{ ...card }}>
        <Stack direction={{ xs: 'column', md: 'row' }} alignItems={{ md: 'center' }} justifyContent="space-between" spacing={1.5} sx={{ px: 2, pt: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
          <Tabs value={tab} onChange={(_e, v) => setTab(v)}>
            <Tab value="runs" icon={<ListIcon />} iconPosition="start" label="Payroll Runs" sx={{ textTransform: 'none', fontWeight: 800, fontSize: TYPE.body, minHeight: 56 }} />
            <Tab value="periods" icon={<CalendarIcon />} iconPosition="start" label="Payroll Periods" sx={{ textTransform: 'none', fontWeight: 800, fontSize: TYPE.body, minHeight: 56 }} />
          </Tabs>
          <Stack direction="row" spacing={1} sx={{ pb: { xs: 1.5, md: 0 } }} flexWrap="wrap" useFlexGap>
            <Button variant="outlined" startIcon={<ExportIcon />} sx={btn} onClick={exportRuns} disabled={!runs.length}>Export</Button>
            {can('payroll.driverinput.manage') && <Button variant="outlined" startIcon={<ImportIcon />} sx={btn} onClick={() => { setImportPeriod(openPeriods[0]?.id || ''); setImportOpen(true); }}>Import</Button>}
            {can('payroll.run.create') && <Button variant="contained" startIcon={<AddIcon />} sx={btn} onClick={() => setNewRun({ periodId: '' })}>New Run</Button>}
          </Stack>
        </Stack>

        {tab === 'periods' ? (
          <PeriodsTab periods={periods} loading={loading} currency={currency} canCreate={can('payroll.run.create')} canClose={can('payroll.lock')} onNewRun={(id) => setNewRun({ periodId: id })} onChanged={load} />
        ) : (
          <>
            {/* Filters */}
            <Box sx={{ p: 2, display: 'grid', gap: 1.5, alignItems: 'center', gridTemplateColumns: { xs: '1fr', md: '2fr 1fr 1fr 1.2fr auto' } }}>
              <TextField size="small" placeholder="Search by reference, covers or status…" value={search} onChange={(e) => setSearch(e.target.value)} sx={field}
                inputProps={{ 'aria-label': 'Search runs' }} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
              <TextField select size="small" label="Covers" InputLabelProps={{ sx: { fontSize: TYPE.body } }} value={cover} onChange={(e) => setCover(e.target.value)} sx={field}>
                <MenuItem value="">All Covers</MenuItem>
                {SCOPES.map(([v, t]) => <MenuItem key={v} value={v}>{t}</MenuItem>)}
              </TextField>
              <TextField select size="small" label="Status" InputLabelProps={{ sx: { fontSize: TYPE.body } }} value={status} onChange={(e) => setStatus(e.target.value)} sx={field}>
                <MenuItem value="">All Statuses</MenuItem>
                {STATUS_GROUPS.map((g) => <MenuItem key={g.key} value={g.key}>{g.label}</MenuItem>)}
              </TextField>
              <TextField select size="small" label="Period" InputLabelProps={{ sx: { fontSize: TYPE.body } }} value={periodId} onChange={(e) => setPeriodId(e.target.value)} sx={field}
                InputProps={{ startAdornment: <InputAdornment position="start"><CalendarIcon fontSize="small" /></InputAdornment> }}>
                <MenuItem value="">All Periods</MenuItem>
                {periods.map((p) => <MenuItem key={p.id} value={p.id}>{p.name || periodText(p)}</MenuItem>)}
              </TextField>
              <Button startIcon={<ResetIcon />} variant="outlined" color="inherit" sx={{ ...btn, height: 40 }} disabled={!filtered}
                onClick={() => { setSearch(''); setCover(''); setStatus(''); setPeriodId(''); }}>Reset</Button>
            </Box>

            <TableContainer>
              <Table sx={{ minWidth: 1080, '& td': { fontSize: TYPE.body } }}>
                <TableHead>
                  <TableRow>
                    <TableCell>Reference</TableCell><TableCell>Covers</TableCell><TableCell>Period</TableCell><TableCell align="right">Employees</TableCell>
                    <TableCell align="right">Gross ({currency})</TableCell><TableCell align="right">Net ({currency})</TableCell><TableCell>Status</TableCell>
                    <TableCell>Created By</TableCell><TableCell>Created On</TableCell><TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {loading && <TableRow><TableCell colSpan={10} align="center" sx={{ py: 6 }}><CircularProgress size={28} /></TableCell></TableRow>}
                  {!loading && !shown.length && (
                    <TableRow><TableCell colSpan={10} align="center" sx={{ py: 6 }}>
                      <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 800 }}>{runs.length ? 'No runs match these filters' : 'No payroll runs yet'}</Typography>
                      <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>{runs.length ? 'Clear a filter or press Reset.' : 'Create a payroll period, then a run in it.'}</Typography>
                    </TableCell></TableRow>
                  )}
                  {!loading && shown.map((r) => (
                    <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => nav(`/payroll/runs/${r.id}`)}>
                      <TableCell>
                        <Stack direction="row" spacing={1.25} alignItems="center">
                          <Box sx={{ width: 32, height: 32, borderRadius: '9px', display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.08) }}><DocIcon sx={{ fontSize: 18 }} /></Box>
                          <Typography sx={{ fontSize: TYPE.body, fontWeight: 750, whiteSpace: 'nowrap' }}>{r.reference}</Typography>
                        </Stack>
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.covers || 'Whole company'}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{periodText(r.period)}</TableCell>
                      <TableCell align="right">{Number(r.employeeCount || 0).toLocaleString()}</TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{money(r.totalGross)}</TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{money(r.totalNet)}</TableCell>
                      <TableCell><Pill status={r.status} /></TableCell>
                      <TableCell>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <Box aria-hidden sx={{ width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, fontSize: TYPE.tiny, fontWeight: 850, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}>{initials(r.createdByName)}</Box>
                          <Typography sx={{ fontSize: TYPE.body, whiteSpace: 'nowrap' }}>{r.createdByName || '—'}</Typography>
                        </Stack>
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(r.createdAt)}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                        <Tooltip title="Open run"><IconButton size="small" aria-label={`Open ${r.reference}`} onClick={() => nav(`/payroll/runs/${r.id}`)}><ViewIcon fontSize="small" /></IconButton></Tooltip>
                        <IconButton size="small" aria-label={`More for ${r.reference}`} onClick={(e) => setMenu({ anchor: e.currentTarget, run: r })}><MoreIcon fontSize="small" /></IconButton>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center" justifyContent="space-between" sx={{ px: 2.5, py: 2, borderTop: '1px solid', borderColor: 'divider' }}>
              <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>
                {rows.length ? `Showing ${(page - 1) * PAGE_SIZE + 1} – ${Math.min(page * PAGE_SIZE, rows.length)} of ${rows.length} runs` : 'No runs'}
              </Typography>
              {pages > 1 && <Pagination count={pages} page={page} onChange={(_e, p) => setPage(p)} shape="rounded" color="primary" />}
            </Stack>
          </>
        )}
      </Card>

      <Menu anchorEl={menu?.anchor} open={Boolean(menu)} onClose={() => setMenu(null)}>
        <MenuItem onClick={() => { const { run } = menu; setMenu(null); nav(`/payroll/runs/${run.id}`); }}>Open run</MenuItem>
        {menu && can('payroll.run.create') && CANCELLABLE.includes(menu.run.status) && (
          <MenuItem sx={{ color: 'error.main' }} onClick={() => { const { run } = menu; setMenu(null); setReason(''); setCancelling(run); }}>Cancel run</MenuItem>
        )}
      </Menu>

      <NewRunPanel open={Boolean(newRun)} onClose={() => setNewRun(null)} periods={periods} presetPeriodId={newRun?.periodId}
        onCreated={(r) => { setNewRun(null); nav(`/payroll/runs/${r.id}`); }} />

      <Dialog open={Boolean(cancelling)} onClose={() => setCancelling(null)} fullWidth maxWidth="xs" PaperProps={{ sx: { borderRadius: '18px' } }}>
        <DialogTitle sx={{ fontSize: TYPE.section, fontWeight: 900 }}>Cancel {cancelling?.reference}?</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary', mb: 2 }}>The run is kept for the record but stops counting. Its people can be paid in a new run for the same period.</Typography>
          <TextField label="Reason *" fullWidth multiline minRows={2} value={reason} onChange={(e) => setReason(e.target.value.slice(0, 300))} sx={field} />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={() => setCancelling(null)} sx={btn} color="inherit" variant="outlined">Keep it</Button>
          <Button color="error" variant="contained" sx={btn} disabled={busy || !reason.trim()} onClick={cancelRun}>Cancel run</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={importOpen} onClose={() => setImportOpen(false)} fullWidth maxWidth="xs" PaperProps={{ sx: { borderRadius: '18px' } }}>
        <DialogTitle sx={{ fontSize: TYPE.section, fontWeight: 900 }}>Import driver trip pay</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary', mb: 2 }}>Brings completed trips from Fleet into the period as driver earnings, waiting for approval before the run uses them.</Typography>
          <TextField select fullWidth label="Period *" value={importPeriod} onChange={(e) => setImportPeriod(e.target.value)} sx={field}>
            {openPeriods.map((p) => <MenuItem key={p.id} value={p.id}>{p.name} ({p.periodCode})</MenuItem>)}
          </TextField>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={() => setImportOpen(false)} sx={btn} color="inherit" variant="outlined">Cancel</Button>
          <Button variant="contained" sx={btn} disabled={busy || !importPeriod} onClick={runImport}>{busy ? 'Importing…' : 'Import'}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

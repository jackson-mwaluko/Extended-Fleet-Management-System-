/*
 * Treasury payments: prepared, awaiting release, released, at the bank,
 * completed, cancelled. Counts by status, this month's completions and money
 * paid against the same days of last month, filters, and a preview panel:
 * tap a payment to see its lines, release steps and documents without
 * leaving the list (and release it, when it is your turn).
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Chip, Divider, Drawer, Grid, IconButton, InputAdornment, LinearProgress, ListItemIcon, Menu, MenuItem, Pagination,
  Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import SearchIcon from '@mui/icons-material/Search';
import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import DocIcon from '@mui/icons-material/DescriptionOutlined';
import DraftIcon from '@mui/icons-material/NoteAltOutlined';
import HourglassIcon from '@mui/icons-material/HourglassTopOutlined';
import SendIcon from '@mui/icons-material/SendOutlined';
import DoneIcon from '@mui/icons-material/CheckCircleOutline';
import BlockIcon from '@mui/icons-material/BlockOutlined';
import FolderIcon from '@mui/icons-material/FolderOpenOutlined';
import CoinsIcon from '@mui/icons-material/SavingsOutlined';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import GridIcon from '@mui/icons-material/GridViewOutlined';
import FlagIcon from '@mui/icons-material/FlagOutlined';
import AddIcon from '@mui/icons-material/Add';
import MoreIcon from '@mui/icons-material/MoreVert';
import OpenIcon from '@mui/icons-material/OpenInNew';
import PdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import BankIcon from '@mui/icons-material/AccountBalanceOutlined';
import CloseIcon from '@mui/icons-material/Close';
import UpIcon from '@mui/icons-material/ArrowUpward';
import DownIcon from '@mui/icons-material/ArrowDownward';
import ClockIcon from '@mui/icons-material/ScheduleOutlined';
import { api, downloadFile } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { DEPARTMENT_LABEL, LINE_STATUS, METHOD_LABEL, SOURCE_LABEL, TonePill, TreasuryHero, day, errorText, inkOf, money } from './_ui.jsx';

const PAGE_SIZE = 10;
const OPEN = 'DRAFT,PENDING_APPROVAL,APPROVED,SUBMITTED';
const TABS = [
  { key: OPEN, label: 'Open', icon: FolderIcon, count: (c) => ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SUBMITTED'].reduce((s, k) => s + (c[k] || 0), 0) },
  { key: 'DRAFT', label: 'Drafts', icon: DraftIcon, count: (c) => c.DRAFT || 0 },
  { key: 'PENDING_APPROVAL', label: 'Awaiting release', icon: HourglassIcon, count: (c) => c.PENDING_APPROVAL || 0 },
  { key: 'APPROVED,SUBMITTED', label: 'Released', icon: SendIcon, count: (c) => (c.APPROVED || 0) + (c.SUBMITTED || 0) },
  { key: 'COMPLETED', label: 'Completed', icon: DoneIcon, count: (c) => c.COMPLETED || 0 },
  { key: 'CANCELLED', label: 'Cancelled', icon: BlockIcon, count: (c) => c.CANCELLED || 0 },
];
const S = (sx) => ({ sx: { fontSize: '15px !important', ...sx } });
export const PAY_PILL = {
  DRAFT: { label: 'Draft', color: 'info', icon: <DraftIcon {...S()} /> },
  PENDING_APPROVAL: { label: 'Awaiting release', color: 'warning', icon: <ClockIcon {...S()} /> },
  APPROVED: { label: 'Released', color: 'primary', icon: <SendIcon {...S()} /> },
  SUBMITTED: { label: 'At the bank', color: 'info', icon: <BankIcon {...S()} /> },
  COMPLETED: { label: 'Completed', color: 'success', icon: <DoneIcon {...S()} /> },
  CANCELLED: { label: 'Cancelled', color: 'error', icon: <BlockIcon {...S()} /> },
};
const LIVE = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SUBMITTED'];
const RELEASED = ['APPROVED', 'SUBMITTED', 'COMPLETED'];
const DUE = { '': 'Any pay-on date', OVERDUE: 'Overdue', WEEK: 'Next 7 days', MONTH: 'Next 30 days' };
const PRIORITY = { '': 'Any priority', URGENT: 'Urgent or emergency', EMERGENCY: 'Emergency only' };
const pct = (now, before) => (before > 0 ? Math.round(((now - before) / before) * 1000) / 10 : null);
const today0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const overdue = (p) => LIVE.includes(p.status) && p.payOn && new Date(p.payOn) < today0();

function ChangePill({ value, goodWhenUp = true }) {
  const theme = useTheme();
  if (value == null) return null;
  const up = value >= 0;
  const tone = up === goodWhenUp ? 'success' : 'error';
  return (
    <Tooltip title="Against the same days of last month">
      <Chip size="small" icon={up ? <UpIcon {...S()} /> : <DownIcon {...S()} />} label={`${up ? '+' : ''}${value}%`}
        sx={{ height: 24, fontWeight: 800, bgcolor: alpha(theme.palette[tone].main, 0.12), color: inkOf(theme, tone), '& .MuiChip-icon': { color: 'inherit' } }} />
    </Tooltip>
  );
}

function Stat({ icon: Icon, label, tone, value, change, hint, onClick }) {
  const theme = useTheme();
  const c = theme.palette[tone].main;
  return (
    <Box onClick={onClick} sx={{ p: 2, borderRadius: '18px', height: '100%', display: 'flex', gap: 1.75, alignItems: 'center', cursor: onClick ? 'pointer' : 'default', border: 1, borderColor: alpha(c, 0.2), background: `linear-gradient(135deg, ${alpha(c, theme.palette.mode === 'dark' ? 0.16 : 0.08)} 0%, ${theme.palette.background.paper} 75%)`, '&:hover': onClick ? { borderColor: alpha(c, 0.5) } : {} }}>
      <Box sx={{ width: 52, height: 52, borderRadius: '16px', display: 'grid', placeItems: 'center', bgcolor: alpha(c, 0.14), color: c, flexShrink: 0 }}><Icon sx={{ fontSize: 27 }} /></Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant="body2" fontWeight={800} noWrap>{label}</Typography>
        <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
          <Box sx={{ fontWeight: 900, fontSize: 25, lineHeight: 1.3 }}>{value}</Box>
          <ChangePill value={change} />
        </Stack>
        {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
      </Box>
    </Box>
  );
}

function Picker({ value, onChange, options, icon, label, sx }) {
  return (
    <TextField select size="small" value={value} onChange={(e) => onChange(e.target.value)} inputProps={{ 'aria-label': label }} SelectProps={{ displayEmpty: true }}
      InputProps={{ startAdornment: <InputAdornment position="start">{icon}</InputAdornment> }}
      sx={{ minWidth: 170, '& .MuiOutlinedInput-root': { borderRadius: '14px', fontWeight: 700, bgcolor: 'background.paper' }, ...sx }}>
      {Object.entries(options).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
    </TextField>
  );
}

export default function TreasuryPayments() {
  const navigate = useNavigate();
  const theme = useTheme();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') || OPEN;
  const openId = params.get('open');
  const [rows, setRows] = useState(null);
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [due, setDue] = useState('');
  const [dept, setDept] = useState('');
  const [kind, setKind] = useState('');
  const [priority, setPriority] = useState('');
  const [page, setPage] = useState(1);
  const [menu, setMenu] = useState(null);

  const load = () => {
    setRows(null);
    api.get('/treasury/payments', { params: { status }, _silent: true }).then((r) => setRows(r.data.data || [])).catch((e) => { setRows([]); setError(errorText(e, 'Could not load payments.')); });
    api.get('/treasury/payments/summary', { _silent: true }).then((r) => setSummary(r.data.data)).catch(() => null);
  };
  useEffect(load, [status]);
  useEffect(() => { setPage(1); }, [status, q, due, dept, kind, priority]);

  const setParam = (patch) => {
    const next = Object.fromEntries(params.entries());
    for (const [k, v] of Object.entries(patch)) { if (v == null) delete next[k]; else next[k] = v; }
    setParams(next);
  };
  const all = rows || [];
  const departments = useMemo(() => [...new Set(all.flatMap((p) => p.departments || []))].sort(), [all]);
  const kinds = useMemo(() => [...new Set(all.flatMap((p) => p.kinds || []))].sort(), [all]);
  const filtered = useMemo(() => {
    const search = q.trim().toLowerCase();
    const t0 = today0();
    const days = (p) => (p.payOn ? (new Date(p.payOn) - t0) / 864e5 : null);
    return all.filter((p) => {
      if (search && !`${p.number} ${p.name} ${p.payee || ''} ${p.description || ''}`.toLowerCase().includes(search)) return false;
      if (due === 'OVERDUE' && !overdue(p)) return false;
      if (due === 'WEEK' && !(days(p) != null && days(p) >= 0 && days(p) <= 7)) return false;
      if (due === 'MONTH' && !(days(p) != null && days(p) >= 0 && days(p) <= 30)) return false;
      if (dept && !(p.departments || []).includes(dept)) return false;
      if (kind && !(p.kinds || []).includes(kind)) return false;
      if (priority === 'URGENT' && p.priority === 'NORMAL') return false;
      if (priority === 'EMERGENCY' && p.priority !== 'EMERGENCY') return false;
      return true;
    });
  }, [all, q, due, dept, kind, priority]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const shown = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const c = summary?.counts || {};
  const paidNow = Object.entries(summary?.paid?.thisMonth || {}).sort((a, b) => b[1] - a[1]);
  const mainCcy = paidNow[0]?.[0];
  const get = (p, path, name) => downloadFile(`/treasury/payments/${p.id}/${path}`, name).catch(() => toast.error('Could not download it.'));

  return (
    <Stack spacing={2.25}>
      <TreasuryHero compact icon={WalletIcon} art="card" title="Payments" subtitle="Every payment Treasury makes, from preparation to completion." />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}

      <Grid container spacing={1.75}>
        <Grid item xs={6} md={4} lg={2.4}><Stat icon={DocIcon} label="Open" tone="primary" value={summary ? TABS[0].count(c) : '—'} onClick={() => setParam({ status: OPEN })} /></Grid>
        <Grid item xs={6} md={4} lg={2.4}><Stat icon={HourglassIcon} label="Awaiting release" tone="warning" value={summary ? c.PENDING_APPROVAL || 0 : '—'} onClick={() => setParam({ status: 'PENDING_APPROVAL' })} /></Grid>
        <Grid item xs={6} md={4} lg={2.4}><Stat icon={SendIcon} label="Released" tone="info" value={summary ? (c.APPROVED || 0) + (c.SUBMITTED || 0) : '—'} hint={c.SUBMITTED ? `${c.SUBMITTED} at the bank` : null} onClick={() => setParam({ status: 'APPROVED,SUBMITTED' })} /></Grid>
        <Grid item xs={6} md={6} lg={2.4}><Stat icon={DoneIcon} label="Completed" tone="success" value={summary ? c.COMPLETED || 0 : '—'} change={summary ? pct(summary.completed.thisMonth, summary.completed.lastMonth) : null} hint={summary ? `${summary.completed.thisMonth} this month` : null} onClick={() => setParam({ status: 'COMPLETED' })} /></Grid>
        <Grid item xs={12} md={6} lg={2.4}>
          <Stat icon={CoinsIcon} label="Total paid (MTD)" tone="primary" change={mainCcy ? pct(summary.paid.thisMonth[mainCcy], summary.paid.lastMonth[mainCcy] || 0) : null}
            value={!paidNow.length ? '—' : <Box>{paidNow.map(([cc, v]) => <Box key={cc} sx={{ fontSize: paidNow.length > 1 ? 18 : 22, whiteSpace: 'nowrap' }}>{money(v, cc)}</Box>)}</Box>} />
        </Grid>
      </Grid>

      <Stack direction="row" spacing={1.25} sx={{ overflowX: 'auto', pb: 0.5 }}>
        {TABS.map((t) => {
          const active = t.key === status;
          const n = summary ? t.count(c) : null;
          return (
            <Button key={t.key} onClick={() => setParam({ status: t.key, open: null })} startIcon={<t.icon />}
              variant={active ? 'contained' : 'outlined'} disableElevation
              sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '14px', px: 2, py: 0.9, whiteSpace: 'nowrap', flexShrink: 0, ...(active ? {} : { bgcolor: 'background.paper', borderColor: 'divider', color: 'text.primary' }) }}>
              {t.label}
              {n != null && <Box component="span" sx={{ ml: 1, px: 1, borderRadius: '8px', fontSize: 12.5, fontWeight: 900, bgcolor: active ? alpha('#fff', 0.22) : alpha(theme.palette.primary.main, 0.1), color: active ? 'inherit' : 'primary.main' }}>{n}</Box>}
            </Button>
          );
        })}
      </Stack>

      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.25} alignItems={{ lg: 'center' }}>
        <TextField size="small" placeholder="Search number, payee or description" value={q} onChange={(e) => setQ(e.target.value)}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          sx={{ flex: 1, minWidth: 220, '& .MuiOutlinedInput-root': { borderRadius: '14px', bgcolor: 'background.paper' } }} />
        <Picker label="Pay-on date" value={due} onChange={setDue} options={DUE} icon={<CalendarIcon fontSize="small" />} />
        <Picker label="Department" value={dept} onChange={setDept} options={{ '': 'Any department', ...Object.fromEntries(departments.map((d) => [d, DEPARTMENT_LABEL[d] || d])) }} icon={<LayersIcon fontSize="small" />} />
        <Picker label="Payment type" value={kind} onChange={setKind} options={{ '': 'Any payment type', ...Object.fromEntries(kinds.map((k) => [k, SOURCE_LABEL[k] || k])) }} icon={<GridIcon fontSize="small" />} />
        <Picker label="Priority" value={priority} onChange={setPriority} options={PRIORITY} icon={<FlagIcon fontSize="small" />} sx={{ minWidth: 160 }} />
        <Tooltip title="Payments are prepared from the payment queue">
          <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => navigate('/treasury/queue')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '14px', px: 2.5, py: 1, whiteSpace: 'nowrap' }}>Create payment</Button>
        </Tooltip>
      </Stack>

      <Card variant="outlined" sx={{ borderRadius: '20px', boxShadow: theme.palette.mode === 'dark' ? 'none' : '0 1px 2px rgba(16,24,40,.04), 0 8px 24px rgba(16,24,40,.04)' }}>
        {!rows ? <LinearProgress sx={{ m: 2 }} /> : !filtered.length ? (
          <Typography color="text.secondary" sx={{ p: 5, textAlign: 'center' }}>{all.length ? 'Nothing matches these filters.' : 'No payments here.'}</Typography>
        ) : (
          <>
            <Box sx={{ overflowX: 'auto', px: 1, pt: 1 }}>
              <Table size="small" sx={{ '& td': { borderColor: 'divider', py: 1.25 }, '& th': { border: 0, bgcolor: 'action.hover', fontWeight: 800, fontSize: 12, letterSpacing: 0.4, textTransform: 'uppercase', color: 'text.secondary', py: 1.25 }, '& th:first-of-type': { borderRadius: '12px 0 0 12px' }, '& th:last-of-type': { borderRadius: '0 12px 12px 0' } }}>
                <TableHead>
                  <TableRow><TableCell>Number</TableCell><TableCell>Pay to</TableCell><TableCell>For</TableCell><TableCell>Pay on</TableCell><TableCell align="right">Amount</TableCell><TableCell>Status</TableCell><TableCell align="right">Actions</TableCell></TableRow>
                </TableHead>
                <TableBody>
                  {shown.map((p) => {
                    const pill = PAY_PILL[p.status] || { label: p.status, color: 'info' };
                    return (
                      <TableRow key={p.id} hover selected={openId === p.id} onClick={() => setParam({ open: p.id })} sx={{ cursor: 'pointer' }}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          <Stack direction="row" spacing={1.25} alignItems="center">
                            <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: alpha(theme.palette.primary.main, 0.1), color: 'primary.main', flexShrink: 0 }}><DocIcon fontSize="small" /></Box>
                            <Box>
                              <Typography variant="body2" fontWeight={900}>{p.number}</Typography>
                              <Typography variant="caption" color="text.secondary">{(p.kinds || []).length === 1 ? SOURCE_LABEL[p.kinds[0]] || p.kinds[0] : `${p.count} payments`} · {METHOD_LABEL[p.method] || p.method}</Typography>
                            </Box>
                          </Stack>
                        </TableCell>
                        <TableCell><Typography variant="body2" fontWeight={700}>{p.payee || '—'}</Typography><Typography variant="caption" color="text.secondary">{p.company}</Typography></TableCell>
                        <TableCell sx={{ maxWidth: 320 }}><Typography variant="body2" noWrap title={p.description || p.name}>{p.description || p.name}</Typography></TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          {p.payOn ? <TonePill style={{ label: day(p.payOn), icon: <CalendarIcon {...S()} />, color: overdue(p) ? 'error' : 'info' }} /> : <Typography variant="body2" color="text.secondary">—</Typography>}
                        </TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}><Typography variant="body2" fontWeight={900}>{money(p.total, p.currency)}</Typography></TableCell>
                        <TableCell>
                          <Stack direction="row" spacing={0.75} alignItems="center">
                            <TonePill style={pill} />
                            {p.priority !== 'NORMAL' && LIVE.includes(p.status) && <TonePill style={{ label: p.priority === 'EMERGENCY' ? 'Emergency' : 'Urgent', color: 'error' }} />}
                          </Stack>
                          {p.status === 'PENDING_APPROVAL' && p.release.total > 0 && <Typography variant="caption" color="text.secondary">{p.release.done} of {p.release.total} released</Typography>}
                          {!!p.failed && <Typography variant="caption" color="error.main" sx={{ display: 'block' }}>{p.failed} refused by the bank</Typography>}
                        </TableCell>
                        <TableCell align="right" onClick={(e) => e.stopPropagation()}>
                          <IconButton size="small" aria-label={`Actions for ${p.number}`} onClick={(e) => setMenu({ anchor: e.currentTarget, p })}><MoreIcon fontSize="small" /></IconButton>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </Box>
            <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems="center" spacing={1} sx={{ px: 2.5, py: 2 }}>
              <Typography variant="body2" fontWeight={600}>Showing {(page - 1) * PAGE_SIZE + 1} – {Math.min(page * PAGE_SIZE, filtered.length)} of {filtered.length} payment{filtered.length === 1 ? '' : 's'}</Typography>
              {pages > 1 && <Pagination count={pages} page={page} onChange={(_, v) => setPage(v)} shape="rounded" color="primary" sx={{ '& .MuiPaginationItem-root': { borderRadius: '10px', fontWeight: 800 } }} />}
            </Stack>
          </>
        )}
      </Card>

      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)}>
        {menu && <MenuItem onClick={() => { setParam({ open: menu.p.id }); setMenu(null); }}><ListItemIcon><DocIcon fontSize="small" /></ListItemIcon>Quick view</MenuItem>}
        {menu && <MenuItem onClick={() => { navigate(`/treasury/payments/${menu.p.id}`); setMenu(null); }}><ListItemIcon><OpenIcon fontSize="small" /></ListItemIcon>Open the payment</MenuItem>}
        {menu && <MenuItem onClick={() => { get(menu.p, 'voucher.pdf', `${menu.p.number}-voucher.pdf`); setMenu(null); }}><ListItemIcon><PdfIcon fontSize="small" /></ListItemIcon>Payment voucher</MenuItem>}
        {menu && RELEASED.includes(menu.p.status) && <MenuItem onClick={() => { get(menu.p, 'bank-instruction.pdf', `${menu.p.number}-bank-instruction.pdf`); setMenu(null); }}><ListItemIcon><BankIcon fontSize="small" /></ListItemIcon>Bank instruction</MenuItem>}
      </Menu>

      <PaymentPreview id={openId} onClose={() => setParam({ open: null })} onChanged={load} />
    </Stack>
  );
}

/** The side panel opened by tapping a payment: what it pays, from where, who released it, its documents. */
export function PaymentPreview({ id, onClose, onChanged }) {
  const navigate = useNavigate();
  const theme = useTheme();
  const { toast } = useToast();
  const [p, setP] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!id) return undefined;
    let live = true;
    setP(null); setError('');
    api.get(`/treasury/payments/${id}`, { _silent: true }).then((r) => live && setP(r.data.data)).catch((e) => live && setError(errorText(e, 'Could not open the payment.')));
    return () => { live = false; };
  }, [id]);
  const release = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/treasury/payments/${id}/release/approve`, {}, { _silent: true });
      setP(r.data.data); toast.success('Released'); onChanged?.();
    } catch (e) { toast.error(errorText(e, 'Could not release it.')); } finally { setBusy(false); }
  };
  const get = (path, name) => downloadFile(`/treasury/payments/${id}/${path}`, name).catch(() => toast.error('Could not download it.'));
  const pill = p ? PAY_PILL[p.status] || { label: p.status, color: 'info' } : null;
  const lines = (p?.lines || []).filter((l) => l.status !== 'REMOVED' || p.status === 'CANCELLED');
  return (
    <Drawer anchor="right" open={!!id} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 480 }, borderRadius: { sm: '20px 0 0 20px' } } }}>
      <Stack sx={{ height: '100%' }}>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2.5, pt: 2, pb: 1 }}>
          <Typography sx={{ fontWeight: 900, fontSize: 18, flex: 1 }} noWrap>{p ? p.number : 'Payment'}</Typography>
          <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
        </Stack>
        <Divider />
        <Box sx={{ flex: 1, overflowY: 'auto', px: 2.5, py: 2 }}>
          {error ? <Alert severity="error">{error}</Alert> : !p ? <LinearProgress /> : (
            <Stack spacing={2.25}>
              <Box sx={{ p: 2, borderRadius: '16px', background: `linear-gradient(135deg, ${alpha(theme.palette.primary.main, 0.12)}, ${alpha(theme.palette.primary.main, 0.03)})` }}>
                <Typography variant="body2" color="text.secondary" fontWeight={700}>{p.name}</Typography>
                <Typography sx={{ fontWeight: 900, fontSize: 28, lineHeight: 1.3 }}>{money(p.total, p.currency)}</Typography>
                <Stack direction="row" spacing={0.75} sx={{ mt: 0.75 }} flexWrap="wrap" useFlexGap>
                  <TonePill style={pill} />
                  {p.priority !== 'NORMAL' && <TonePill style={{ label: p.priority === 'EMERGENCY' ? 'Emergency' : 'Urgent', color: 'error' }} />}
                </Stack>
              </Box>
              {p.returnedReason && p.status === 'DRAFT' && <Alert severity="warning">Returned: {p.returnedReason}</Alert>}
              {p.cancelReason && <Alert severity="info">{p.cancelReason}</Alert>}
              <Box sx={{ display: 'grid', gridTemplateColumns: '120px 1fr', rowGap: 1, columnGap: 1.5 }}>
                {[
                  ['Company', p.company?.name],
                  ['Paid from', p.account ? `${p.account.name}${p.account.bankName ? ` · ${p.account.bankName}` : ''}` : '—'],
                  ['Method', METHOD_LABEL[p.method] || p.method],
                  ['Pay on', day(p.payOn)],
                  ['Prepared by', `${p.preparedBy || '—'} · ${day(p.createdAt)}`],
                  ...(p.completedAt ? [['Completed', day(p.completedAt)]] : []),
                ].map(([k, v]) => [
                  <Typography key={`${k}k`} variant="body2" color="text.secondary">{k}</Typography>,
                  <Typography key={`${k}v`} variant="body2" fontWeight={700}>{v || '—'}</Typography>,
                ])}
              </Box>
              {p.funds && LIVE.includes(p.status) && (
                <Alert severity={p.funds.enough ? 'info' : 'error'} sx={{ borderRadius: '12px' }}>{money(p.funds.available, p.currency)} available in the account{p.funds.enough ? '' : ': not enough for this payment'}.</Alert>
              )}

              <Box>
                <Typography variant="caption" fontWeight={900} color="text.secondary">{lines.length} PAYMENT{lines.length === 1 ? '' : 'S'}</Typography>
                <Stack spacing={1} sx={{ mt: 0.75 }}>
                  {lines.map((l) => (
                    <Box key={l.id} sx={{ p: 1.25, borderRadius: '12px', border: 1, borderColor: 'divider' }}>
                      <Stack direction="row" spacing={1} alignItems="flex-start">
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography variant="body2" fontWeight={800} noWrap>{l.beneficiaryName || '—'}</Typography>
                          <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }} noWrap>{[l.sourceNumber, SOURCE_LABEL[l.sourceType], l.department ? DEPARTMENT_LABEL[l.department] || l.department : null].filter(Boolean).join(' · ')}</Typography>
                          {(l.bankName || l.accountNumber) && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{[l.bankName, l.accountNumber].filter(Boolean).join(' ')}</Typography>}
                        </Box>
                        <Box sx={{ textAlign: 'right' }}>
                          <Typography variant="body2" fontWeight={900} sx={{ whiteSpace: 'nowrap' }}>{money(l.amount, l.currency || p.currency)}</Typography>
                          <Typography variant="caption" color={l.status === 'FAILED' ? 'error.main' : l.status === 'PAID' ? 'success.main' : 'text.secondary'}>{LINE_STATUS[l.status] || l.status}{l.reference && l.status === 'PAID' ? ` · ${l.reference}` : ''}</Typography>
                        </Box>
                      </Stack>
                      {l.failureReason && <Typography variant="caption" color="error.main">{l.failureReason}</Typography>}
                    </Box>
                  ))}
                </Stack>
              </Box>

              {!!p.release?.levels?.length && (
                <Box>
                  <Typography variant="caption" fontWeight={900} color="text.secondary">RELEASE</Typography>
                  <Stack spacing={0.75} sx={{ mt: 0.75 }}>
                    {p.release.levels.map((l) => {
                      const a = (p.release.approvals || []).find((x) => x.step === l.step);
                      return (
                        <Stack key={l.step} direction="row" spacing={1} alignItems="center">
                          {l.done ? <DoneIcon fontSize="small" color="success" /> : <ClockIcon fontSize="small" color="disabled" />}
                          <Typography variant="body2" fontWeight={700} sx={{ flex: 1 }}>{l.label}</Typography>
                          <Typography variant="caption" color="text.secondary">{a ? `${a.by?.name || ''} · ${day(a.at)}${a.emergency ? ' (emergency)' : ''}` : 'Waiting'}</Typography>
                        </Stack>
                      );
                    })}
                  </Stack>
                </Box>
              )}

              <Box>
                <Typography variant="caption" fontWeight={900} color="text.secondary">DOCUMENTS</Typography>
                <Stack direction="row" spacing={1} sx={{ mt: 0.75 }} flexWrap="wrap" useFlexGap>
                  <Button size="small" variant="outlined" startIcon={<PdfIcon />} onClick={() => get('voucher.pdf', `${p.number}-voucher.pdf`)} sx={{ textTransform: 'none', borderRadius: '10px' }}>Payment voucher</Button>
                  {RELEASED.includes(p.status) && <Button size="small" variant="outlined" startIcon={<BankIcon />} onClick={() => get('bank-instruction.pdf', `${p.number}-bank-instruction.pdf`)} sx={{ textTransform: 'none', borderRadius: '10px' }}>Bank instruction</Button>}
                  {RELEASED.includes(p.status) && <Button size="small" variant="outlined" onClick={() => get('bank-file.csv', `${p.number}-bank-file.csv`)} sx={{ textTransform: 'none', borderRadius: '10px' }}>Bank file (CSV)</Button>}
                </Stack>
              </Box>
            </Stack>
          )}
        </Box>
        {p && (
          <>
            <Divider />
            <Stack direction="row" spacing={1} sx={{ p: 2 }}>
              {p.me?.canDecide && <Button variant="contained" color="success" disableElevation disabled={busy} onClick={release} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px' }}>{p.release?.actsAsEmergency ? 'Release (emergency)' : 'Release'}</Button>}
              <Button variant={p.me?.canDecide ? 'outlined' : 'contained'} disableElevation endIcon={<OpenIcon />} onClick={() => navigate(`/treasury/payments/${p.id}`)} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px', flex: 1 }}>
                {p.me?.canExecute ? 'Open to confirm or fail lines' : p.me?.canSubmit ? 'Open to edit or send for release' : 'Open the payment'}
              </Button>
            </Stack>
          </>
        )}
      </Stack>
    </Drawer>
  );
}

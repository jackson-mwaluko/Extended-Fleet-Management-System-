/*
 * Treasury report centre: Treasury payments or payment requests, in full
 * detail, with filters (period and the date it applies to, company, status
 * or pending / completed / rejected, kind, department, currency, method,
 * paying account, requester, amount, search), grouped by day, week, month,
 * company, status and more, and downloaded as PDF or Excel. Tapping a row
 * opens everything known about it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Badge, Box, Button, Collapse, Grid, LinearProgress, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { api, downloadFile } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Facts, Paging, Picker, SearchField, SidePanel, StatCard, TableCard, TableScroll, TonePill, pillIcon } from '../../components/design/index.jsx';
import TuneIcon from '@mui/icons-material/TuneOutlined';
import PdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import ExcelIcon from '@mui/icons-material/TableViewOutlined';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import GroupIcon from '@mui/icons-material/WorkspacesOutlined';
import SumIcon from '@mui/icons-material/FunctionsOutlined';
import DoneIcon from '@mui/icons-material/TaskAltOutlined';
import ClockIcon from '@mui/icons-material/ScheduleOutlined';
import BlockIcon from '@mui/icons-material/BlockOutlined';
import OpenIcon from '@mui/icons-material/OpenInNewOutlined';
import ClearIcon from '@mui/icons-material/FilterAltOffOutlined';
import { DEPARTMENT_LABEL, METHOD_LABEL, day, errorText, money } from './_ui.jsx';

const BLANK = {
  period: 'this_month', from: '', to: '', dateBy: '', companyId: '', status: '', q: '', kind: [], department: [], currency: [], method: [],
  accountId: '', requester: '', minAmount: '', maxAmount: '', groupBy: '', sort: 'date_desc',
};
const GROUP_TONE = { pending: 'warning', completed: 'success', rejected: 'error' };
const GROUP_ICON = { pending: ClockIcon, completed: DoneIcon, rejected: BlockIcon };
const SORTS = { date_desc: 'Newest first', date_asc: 'Oldest first', amount_desc: 'Largest amount', amount_asc: 'Smallest amount', beneficiary: 'Beneficiary A–Z' };
const field = { '& .MuiOutlinedInput-root': { borderRadius: '14px', bgcolor: 'background.paper' } };

/** The query string for the filters (arrays joined, blanks left out). */
export function queryOf(report, f, extra = {}) {
  const p = new URLSearchParams();
  const all = { report, ...f, ...extra };
  if (all.period !== 'custom') { delete all.from; delete all.to; }
  for (const [k, v] of Object.entries(all)) {
    const s = Array.isArray(v) ? v.join(',') : String(v ?? '');
    if (s) p.set(k, s);
  }
  return p.toString();
}

/** Amounts in several currencies, one per line. */
function Sums({ list, empty = '—', size }) {
  if (!list?.length) return <Box component="span">{empty}</Box>;
  return <Box>{list.map((a) => <Box key={a.currency} sx={{ whiteSpace: 'nowrap', fontSize: size }}>{money(a.amount, a.currency)}</Box>)}</Box>;
}

function Multi({ label, value, onChange, options }) {
  return (
    <TextField select fullWidth size="small" label={label} value={value} onChange={(e) => onChange(typeof e.target.value === 'string' ? e.target.value.split(',') : e.target.value)}
      SelectProps={{ multiple: true, renderValue: (v) => (v.length > 2 ? `${v.length} chosen` : v.map((k) => options.find((o) => o.key === k)?.label || k).join(', ')) }} sx={field}>
      {options.map((o) => <MenuItem key={o.key} value={o.key}>{o.label}</MenuItem>)}
    </TextField>
  );
}

export default function TreasuryReportCentre({ report = 'payments' }) {
  const { toast } = useToast();
  const theme = useTheme();
  const navigate = useNavigate();
  const [opts, setOpts] = useState(null);
  const [f, setF] = useState(BLANK);
  const [typed, setTyped] = useState({ q: '', requester: '' });
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState('');
  const seq = useRef(0);
  const side = opts?.[report];
  const isRequests = report === 'requests';

  useEffect(() => { api.get('/treasury/reports/centre/options', { _silent: true }).then((r) => setOpts(r.data.data)).catch(() => setOpts({})); }, []);
  // Each report keeps its own date choice: reset what does not apply when switching.
  useEffect(() => { setF((x) => ({ ...x, dateBy: '', kind: [], status: '' })); setPage(1); }, [report]);
  // Typing waits a moment before searching.
  useEffect(() => {
    const t = setTimeout(() => { setF((x) => (x.q === typed.q && x.requester === typed.requester ? x : { ...x, ...typed })); setPage(1); }, 400);
    return () => clearTimeout(t);
  }, [typed]);

  const qs = useMemo(() => queryOf(report, f), [report, f]);
  useEffect(() => {
    if (f.period === 'custom' && (!f.from || !f.to)) return;
    const mine = ++seq.current;
    setError('');
    setData((d) => (d ? { ...d, loading: true } : null));
    api.get(`/treasury/reports/centre?${qs}&page=${page}&pageSize=25`, { _silent: true })
      .then((r) => { if (mine === seq.current) setData(r.data.data); })
      .catch((e) => { if (mine === seq.current) { setData({ rows: [], totals: [], stages: [], groups: [], total: 0 }); setError(errorText(e, 'Could not load the report.')); } });
  }, [qs, page]);

  const set = (patch) => { setF((x) => ({ ...x, ...patch })); setPage(1); };
  const download = async (format) => {
    setBusy(format);
    try { await downloadFile(`/treasury/reports/centre/export?${queryOf(report, f, { format })}`, `${isRequests ? 'payment-requests' : 'treasury-payments'}.${format}`); } catch { toast.error('Could not make the file.'); } finally { setBusy(''); }
  };
  const extraCount = ['kind', 'department', 'currency', 'method'].filter((k) => f[k].length).length + ['accountId', 'requester', 'minAmount', 'maxAmount'].filter((k) => f[k]).length + (f.sort !== 'date_desc' ? 1 : 0);
  const stageOf = (key) => side?.stages.find((s) => s.key === key);
  const pill = (key) => { const s = stageOf(key); const Icon = GROUP_ICON[s?.group] || ClockIcon; return { label: s?.label || key, color: key === 'AWAITING_TREASURY' ? 'info' : GROUP_TONE[s?.group] || 'primary', icon: pillIcon(Icon) }; };
  const sumOf = (key) => (data?.totals || []).filter((t) => t[key]).map((t) => ({ currency: t.currency, amount: t[key] }));
  const statusChips = [{ key: '', label: 'All' }, ...(opts?.groups || [])];
  const statusActive = (key) => f.status === key;

  if (!opts) return <LinearProgress />;
  return (
    <Stack spacing={2}>
      {/* Filters */}
      <TableCard sx={{ p: 2 }}>
        <Stack spacing={1.5}>
          <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.25} alignItems={{ lg: 'center' }}>
            <SearchField value={typed.q} onChange={(q) => setTyped((t) => ({ ...t, q }))} placeholder={isRequests ? 'Search number, reason, beneficiary, account, requester' : 'Search beneficiary, reason, reference, account, requester'} />
            <Stack direction="row" spacing={1.25} flexWrap="wrap" useFlexGap>
              <Picker label="Period" icon={<CalendarIcon fontSize="small" />} value={f.period} onChange={(period) => set({ period })} options={Object.fromEntries(opts.periods.map((p) => [p.key, p.label]))} />
              <Picker label="Dates by" value={f.dateBy || side.dateBy[0].key} onChange={(dateBy) => set({ dateBy })} options={Object.fromEntries(side.dateBy.map((d) => [d.key, d.label]))} sx={{ minWidth: 150 }} />
              {opts.companies.length > 1 && <Picker label="Company" icon={<BusinessIcon fontSize="small" />} value={f.companyId} onChange={(companyId) => set({ companyId, accountId: '' })} options={{ '': 'All companies', ...Object.fromEntries(opts.companies.map((c) => [c.id, c.name])) }} />}
              <Badge color="primary" badgeContent={extraCount} invisible={!extraCount}>
                <Button variant={more ? 'contained' : 'outlined'} disableElevation startIcon={<TuneIcon />} onClick={() => setMore((m) => !m)} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '14px', whiteSpace: 'nowrap', ...(more ? {} : { bgcolor: 'background.paper' }) }}>More filters</Button>
              </Badge>
            </Stack>
            <Box sx={{ flex: 1 }} />
            <Stack direction="row" spacing={1}>
              <Button variant="outlined" color="error" startIcon={<PdfIcon />} disabled={!!busy || !data?.total} onClick={() => download('pdf')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '14px', whiteSpace: 'nowrap', bgcolor: 'background.paper' }}>{busy === 'pdf' ? 'Making PDF…' : 'PDF'}</Button>
              <Button variant="outlined" color="success" startIcon={<ExcelIcon />} disabled={!!busy || !data?.total} onClick={() => download('xlsx')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '14px', whiteSpace: 'nowrap', bgcolor: 'background.paper' }}>{busy === 'xlsx' ? 'Making Excel…' : 'Excel'}</Button>
            </Stack>
          </Stack>

          {f.period === 'custom' && (
            <Stack direction="row" spacing={1.25}>
              {['from', 'to'].map((k) => <TextField key={k} size="small" type="date" label={k === 'from' ? 'From' : 'To'} InputLabelProps={{ shrink: true }} value={f[k]} onChange={(e) => set({ [k]: e.target.value })} sx={field} />)}
            </Stack>
          )}

          <Collapse in={more} unmountOnExit>
            <Grid container spacing={1.25} sx={{ pt: 0.5 }}>
              <Grid item xs={12} sm={6} md={3}><Multi label={isRequests ? 'Kind of request' : 'Kind of payment'} value={f.kind} onChange={(kind) => set({ kind })} options={side.kinds} /></Grid>
              <Grid item xs={12} sm={6} md={3}><Multi label="Department" value={f.department} onChange={(department) => set({ department })} options={opts.departments} /></Grid>
              <Grid item xs={6} md={3}><Multi label="Currency" value={f.currency} onChange={(currency) => set({ currency })} options={opts.currencies.map((c) => ({ key: c, label: c }))} /></Grid>
              <Grid item xs={6} md={3}><Multi label="Method" value={f.method} onChange={(method) => set({ method })} options={opts.methods} /></Grid>
              {!isRequests && (
                <Grid item xs={12} sm={6} md={3}>
                  <TextField select fullWidth size="small" label="Paid from" value={f.accountId} onChange={(e) => set({ accountId: e.target.value })} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={field}>
                    <MenuItem value="">Any account</MenuItem>
                    {opts.accounts.filter((a) => !f.companyId || a.companyId === f.companyId).map((a) => <MenuItem key={a.id} value={a.id}>{a.name} ({a.currency})</MenuItem>)}
                  </TextField>
                </Grid>
              )}
              <Grid item xs={12} sm={6} md={3}><TextField fullWidth size="small" label="Requested by" placeholder="Name" value={typed.requester} onChange={(e) => setTyped((t) => ({ ...t, requester: e.target.value }))} sx={field} /></Grid>
              <Grid item xs={6} md={isRequests ? 2 : 2}><TextField fullWidth size="small" type="number" label="Amount from" value={f.minAmount} onChange={(e) => set({ minAmount: e.target.value })} sx={field} /></Grid>
              <Grid item xs={6} md={2}><TextField fullWidth size="small" type="number" label="Amount to" value={f.maxAmount} onChange={(e) => set({ maxAmount: e.target.value })} sx={field} /></Grid>
              <Grid item xs={12} sm={6} md={isRequests ? 3 : 2}>
                <TextField select fullWidth size="small" label="Sort" value={f.sort} onChange={(e) => set({ sort: e.target.value })} sx={field}>
                  {Object.entries(SORTS).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
                </TextField>
              </Grid>
              <Grid item xs={12} md="auto" sx={{ display: 'flex', alignItems: 'center' }}>
                <Button startIcon={<ClearIcon />} onClick={() => { setF({ ...BLANK, period: f.period, from: f.from, to: f.to }); setTyped({ q: '', requester: '' }); setPage(1); }} sx={{ textTransform: 'none', fontWeight: 800 }}>Clear filters</Button>
              </Grid>
            </Grid>
          </Collapse>

          {/* Status: the three groups, then each stage with its count. */}
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
            {statusChips.map((c) => {
              const active = statusActive(c.key);
              const tone = GROUP_TONE[c.key] || 'primary';
              const col = theme.palette[tone].main;
              return (
                <Button key={c.key || 'all'} size="small" onClick={() => set({ status: c.key })} variant={active ? 'contained' : 'outlined'} color={tone} disableElevation
                  sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '11px', ...(active ? {} : { borderColor: alpha(col, 0.35), bgcolor: alpha(col, 0.05) }) }}>
                  {c.key === 'rejected' ? (isRequests ? 'Rejected & cancelled' : 'Rejected & failed') : c.label}
                </Button>
              );
            })}
            <Box sx={{ width: 8 }} />
            {(data?.stages || []).map((s) => (
              <Box key={s.key} onClick={() => set({ status: f.status === s.key ? '' : s.key })} sx={{ cursor: 'pointer', opacity: f.status && f.status !== s.key && !['pending', 'completed', 'rejected'].includes(f.status) ? 0.5 : 1 }}>
                <TonePill style={{ ...pill(s.key), label: `${s.label} · ${s.count}` }} sx={f.status === s.key ? { outline: `2px solid ${theme.palette.primary.main}` } : null} />
              </Box>
            ))}
          </Stack>
        </Stack>
      </TableCard>

      {error && <Alert severity="error">{error}</Alert>}
      {!data ? <LinearProgress /> : (
        <>
          {data.loading && <LinearProgress sx={{ borderRadius: 2 }} />}
          {/* A Box around the grid: Stack's spacing would cancel the grid's negative margin. */}
          <Box>
          <Grid container spacing={1.75}>
            <Grid item xs={12} sm={6} lg={3}><StatCard icon={SumIcon} label={isRequests ? 'Requested' : 'Total'} tone="primary" size={19} value={<Sums list={(data.totals || []).map((t) => ({ currency: t.currency, amount: t.amount }))} />} hint={`${data.total} ${isRequests ? 'request' : 'payment line'}${data.total === 1 ? '' : 's'} · ${data.period?.label || ''}`} /></Grid>
            <Grid item xs={12} sm={6} lg={3}><StatCard icon={DoneIcon} label="Paid" tone="success" size={19} value={<Sums list={sumOf('completed')} />} onClick={() => set({ status: 'completed' })} /></Grid>
            <Grid item xs={12} sm={6} lg={3}><StatCard icon={ClockIcon} label={isRequests ? 'Still to pay' : 'Pending'} tone="warning" size={19} value={<Sums list={sumOf('pending')} />} onClick={() => set({ status: 'pending' })} /></Grid>
            <Grid item xs={12} sm={6} lg={3}><StatCard icon={BlockIcon} label={isRequests ? 'Rejected or cancelled' : 'Rejected or failed'} tone="error" size={19} value={<Sums list={sumOf('rejected')} />} onClick={() => set({ status: 'rejected' })} /></Grid>
          </Grid>
          </Box>

          {/* Summary: grouped */}
          <TableCard>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ px: 2, pt: 1.75, pb: data.groupBy ? 0.5 : 1.75 }}>
              <Box sx={{ flex: 1 }}>
                <Typography fontWeight={900}>Summary</Typography>
                <Typography variant="caption" color="text.secondary">Group the report daily, weekly, monthly, per company and more. The grouping goes into the PDF and Excel too.</Typography>
              </Box>
              <Picker label="Group by" icon={<GroupIcon fontSize="small" />} value={f.groupBy} onChange={(groupBy) => set({ groupBy })} options={{ '': 'No grouping', ...Object.fromEntries(opts.groupBy.filter((g) => !(isRequests && g.key === 'account')).map((g) => [g.key, g.label])) }} />
            </Stack>
            {data.groupBy && (
              <TableScroll>
                <Table size="small">
                  <TableHead><TableRow><TableCell>{opts.groupBy.find((g) => g.key === data.groupBy)?.label}</TableCell><TableCell align="right">Count</TableCell><TableCell align="right">Amount</TableCell><TableCell sx={{ width: '30%' }} /></TableRow></TableHead>
                  <TableBody>
                    {data.groups.map((g) => {
                      const top = Math.max(...data.groups.map((x) => x.count), 1);
                      return (
                        <TableRow key={g.key} hover>
                          <TableCell sx={{ fontWeight: 800 }}>{g.label}</TableCell>
                          <TableCell align="right">{g.count}</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 800 }}><Sums list={g.amounts} /></TableCell>
                          <TableCell><Box sx={{ height: 8, borderRadius: 4, bgcolor: 'action.hover' }}><Box sx={{ height: 8, borderRadius: 4, width: `${(g.count / top) * 100}%`, bgcolor: 'primary.main' }} /></Box></TableCell>
                        </TableRow>
                      );
                    })}
                    {!data.groups.length && <TableRow><TableCell colSpan={4} sx={{ color: 'text.secondary' }}>Nothing to group.</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </TableScroll>
            )}
          </TableCard>

          {/* Details */}
          <TableCard>
            <Stack direction="row" alignItems="center" sx={{ px: 2, pt: 1.75 }}>
              <Typography fontWeight={900} sx={{ flex: 1 }}>{isRequests ? 'Payment requests' : 'Payments'}</Typography>
              {data.truncated && <Typography variant="caption" color="warning.main">Only the first 10,000 are included: narrow the filters.</Typography>}
            </Stack>
            <TableScroll>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>{isRequests ? 'Raised' : 'Date'}</TableCell>
                    <TableCell>{isRequests ? 'Request' : 'Reference'}</TableCell>
                    <TableCell>{isRequests ? 'Beneficiaries' : 'Paid to'}</TableCell>
                    <TableCell>Reason</TableCell>
                    <TableCell>Requested by</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell align="right">Amount</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.rows.map((r) => (
                    <TableRow key={r.key} hover onClick={() => setOpen(r)} sx={{ cursor: 'pointer' }}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(r.date)}</TableCell>
                      <TableCell>
                        <Typography variant="body2" fontWeight={800} noWrap>{r.number || '—'}</Typography>
                        <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{isRequests ? r.company : [r.payment, r.company].filter(Boolean).join(' · ')}</Typography>
                      </TableCell>
                      <TableCell sx={{ maxWidth: 230 }}>
                        <Typography variant="body2" fontWeight={700} noWrap>{r.beneficiary || '—'}</Typography>
                        <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{isRequests ? (r.beneficiaries > 1 ? `${r.beneficiaries} beneficiaries` : METHOD_LABEL[r.method] || r.method) : [r.bank, r.accountNumber].filter(Boolean).join(' ') || METHOD_LABEL[r.method] || ''}</Typography>
                      </TableCell>
                      <TableCell sx={{ maxWidth: 300 }}>
                        <Typography variant="body2" noWrap>{r.reason || '—'}</Typography>
                        <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{[r.kindLabel, DEPARTMENT_LABEL[r.department] || r.department].filter(Boolean).join(' · ')}</Typography>
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.requestedBy || '—'}</TableCell>
                      <TableCell sx={{ maxWidth: 220 }}>
                        <TonePill style={pill(r.stage)} />
                        {(r.note || (isRequests && r.decidedBy)) && <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', mt: 0.25 }}>{isRequests && r.decidedBy ? `${r.decidedBy}${r.note ? `: ${r.note}` : ''}` : r.note}</Typography>}
                      </TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <Typography variant="body2" fontWeight={900}>{money(r.amount, r.currency)}</Typography>
                        {isRequests && r.paid > 0 && r.paid < r.amount && <Typography variant="caption" color="success.main">Paid {money(r.paid, r.currency)}</Typography>}
                      </TableCell>
                    </TableRow>
                  ))}
                  {!data.rows.length && <TableRow><TableCell colSpan={7} sx={{ py: 5, textAlign: 'center', color: 'text.secondary' }}>Nothing matches these filters.</TableCell></TableRow>}
                </TableBody>
              </Table>
            </TableScroll>
            <Paging page={page} total={data.total} pageSize={25} onChange={setPage} noun={isRequests ? 'request' : 'payment line'} />
          </TableCard>
        </>
      )}

      <SidePanel open={!!open} onClose={() => setOpen(null)} title={open ? open.number || open.beneficiary || 'Payment' : ''} width={520}
        actions={open && (isRequests ? (
          <Button variant="contained" disableElevation endIcon={<OpenIcon />} onClick={() => navigate(`/payment-requests?id=${open.id}`)} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px' }}>Open the request</Button>
        ) : open.paymentId ? (
          <Button variant="contained" disableElevation endIcon={<OpenIcon />} onClick={() => navigate(`/treasury/payments/${open.paymentId}`)} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px' }}>Open payment {open.payment}</Button>
        ) : (
          <Button variant="contained" disableElevation endIcon={<OpenIcon />} onClick={() => navigate('/treasury/queue')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px' }}>Open the queue</Button>
        ))}>
        {open && (
          <Stack spacing={2}>
            <Box sx={{ p: 2, borderRadius: '16px', bgcolor: alpha(theme.palette.primary.main, 0.06) }}>
              <Typography variant="caption" color="text.secondary" fontWeight={800}>AMOUNT</Typography>
              <Typography sx={{ fontSize: 26, fontWeight: 900 }}>{money(open.amount, open.currency)}</Typography>
              <Box sx={{ mt: 0.5 }}><TonePill style={pill(open.stage)} /></Box>
            </Box>
            <Facts labelWidth={130} rows={isRequests ? [
              ['Company', open.company], ['Kind', open.kindLabel], ['Requested by', open.requestedBy], ['Department', DEPARTMENT_LABEL[open.department] || open.department],
              ['Reason', open.reason], open.justification && ['Why it is needed', open.justification], ['Beneficiaries', open.beneficiary],
              ['Method', METHOD_LABEL[open.method] || open.method], ['Priority', open.priority], ['Raised', day(open.date)], ['Due', open.dueDate ? day(open.dueDate) : null],
              ['Paid', money(open.paid, open.currency)], ['Outstanding', money(open.outstanding, open.currency)], open.paidAt && ['Paid on', day(open.paidAt)],
              open.reference && ['Payment reference', open.reference], open.decidedBy && ['Last decision', `${open.decidedBy}${open.decidedAt ? ` · ${day(open.decidedAt)}` : ''}`],
              open.note && ['Rejection / return reason', open.note],
            ] : [
              ['Company', open.company], ['Kind', open.kindLabel], ['Reference', open.number], ['Treasury payment', open.payment], ['Paid to', open.beneficiary],
              ['Bank / account', [open.bank, open.accountNumber].filter(Boolean).join(' · ') || null], ['Reason', open.reason], ['Department', DEPARTMENT_LABEL[open.department] || open.department],
              ['Requested by', open.requestedBy], ['Prepared by', open.preparedBy ? `${open.preparedBy}${open.preparedAt ? ` · ${day(open.preparedAt)}` : ''}` : null],
              ['Released by', open.releasedBy ? `${open.releasedBy}${open.releasedAt ? ` · ${day(open.releasedAt)}` : ''}` : null], ['Method', METHOD_LABEL[open.method] || open.method],
              ['Paid from', open.paidFrom], ['Due', open.dueDate ? day(open.dueDate) : null], ['Paid on', open.paidAt ? day(open.paidAt) : null], ['Bank reference', open.reference], open.note && ['Note', open.note],
            ]} />
            {isRequests && open.lines?.length > 1 && (
              <Box>
                <Typography fontWeight={900} sx={{ mb: 1 }}>Beneficiary lines</Typography>
                <Stack spacing={0.75}>
                  {open.lines.map((l) => (
                    <Stack key={l.sequence} direction="row" spacing={1} alignItems="center" sx={{ p: 1.25, borderRadius: '12px', border: 1, borderColor: 'divider' }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={800} noWrap>{l.sequence}. {l.beneficiaryName}</Typography>
                        <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{[METHOD_LABEL[l.paymentMethod] || l.paymentMethod, l.bankName, l.accountNumber || l.mobileNumber].filter(Boolean).join(' · ')}</Typography>
                      </Box>
                      <Typography variant="body2" fontWeight={900} sx={{ whiteSpace: 'nowrap' }}>{money(l.amount, open.currency)}</Typography>
                    </Stack>
                  ))}
                </Stack>
              </Box>
            )}
          </Stack>
        )}
      </SidePanel>
    </Stack>
  );
}

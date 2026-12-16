/*
 * The Treasury queue: everything approved on its own chain and verified by
 * Finance, still to pay. Choose one or several and prepare a payment (a batch
 * when several): the account it is paid from, how, when, and each
 * beneficiary's details. Someone else releases it.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Checkbox, Grid, IconButton, InputAdornment, LinearProgress, ListItemIcon, Menu, MenuItem,
  Pagination, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import SearchIcon from '@mui/icons-material/Search';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import ListIcon from '@mui/icons-material/AssignmentOutlined';
import HourglassIcon from '@mui/icons-material/HourglassTopOutlined';
import ReadyIcon from '@mui/icons-material/TaskAltOutlined';
import CoinsIcon from '@mui/icons-material/SavingsOutlined';
import DocIcon from '@mui/icons-material/DescriptionOutlined';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import ClockIcon from '@mui/icons-material/ScheduleOutlined';
import MoreIcon from '@mui/icons-material/MoreVert';
import PayIcon from '@mui/icons-material/PaymentsOutlined';
import OpenIcon from '@mui/icons-material/OpenInNew';
import { api } from '../../api/client.js';
import PreparePaymentDialog from './PreparePaymentDialog.jsx';
import { DEPARTMENT_LABEL, OBLIGATION_STATUS, SOURCE_LABEL, TonePill, TreasuryHero, day, errorText, money } from './_ui.jsx';

const PAGE_SIZE = 10;
const DUE_FILTERS = { '': 'Any due date', OVERDUE: 'Overdue', WEEK: 'Due in 7 days', MONTH: 'Due in 30 days', NONE: 'No due date' };
const SORTS = { DUE: 'Due date first', HIGH: 'Largest first', LOW: 'Smallest first' };
const STATUS_FILTERS = { '': 'Any status', AWAITING: 'Awaiting Treasury', IN_PAYMENT: 'In a payment', URGENT: 'Urgent only' };
const STATUS_ICON = { AWAITING_TREASURY: <ClockIcon sx={{ fontSize: '15px !important' }} />, PARTIALLY_PAID: <ClockIcon sx={{ fontSize: '15px !important' }} />, SCHEDULED: <ReadyIcon sx={{ fontSize: '15px !important' }} />, PROCESSING: <ClockIcon sx={{ fontSize: '15px !important' }} /> };
const inPayment = (r) => !!r.instruction;
const awaiting = (r) => !r.instruction && ['AWAITING_TREASURY', 'PARTIALLY_PAID', 'FAILED'].includes(r.status);

function Stat({ icon: Icon, label, tone, children }) {
  const theme = useTheme();
  const c = theme.palette[tone].main;
  return (
    <Box sx={{ p: 2, borderRadius: '18px', height: '100%', display: 'flex', gap: 2, alignItems: 'center', border: 1, borderColor: alpha(c, 0.2), background: `linear-gradient(135deg, ${alpha(c, theme.palette.mode === 'dark' ? 0.16 : 0.08)} 0%, ${theme.palette.background.paper} 75%)` }}>
      <Box sx={{ width: 56, height: 56, borderRadius: '16px', display: 'grid', placeItems: 'center', bgcolor: alpha(c, 0.14), color: c, flexShrink: 0 }}><Icon sx={{ fontSize: 28 }} /></Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="body2" fontWeight={800}>{label}</Typography>
        <Box sx={{ fontWeight: 900, fontSize: 26, lineHeight: 1.25 }}>{children}</Box>
      </Box>
    </Box>
  );
}

/** A rounded drop-down that reads like a button. */
function Picker({ value, onChange, options, icon, sx, label }) {
  return (
    <TextField select size="small" value={value} onChange={(e) => onChange(e.target.value)} inputProps={{ 'aria-label': label }} SelectProps={{ displayEmpty: true }}
      InputProps={{ startAdornment: icon ? <InputAdornment position="start">{icon}</InputAdornment> : null }}
      sx={{ minWidth: 170, '& .MuiOutlinedInput-root': { borderRadius: '14px', fontWeight: 700 }, ...sx }}>
      {Object.entries(options).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
    </TextField>
  );
}

export default function TreasuryQueue() {
  const navigate = useNavigate();
  const theme = useTheme();
  const [data, setData] = useState(null);
  const [q, setQ] = useState('');
  const [source, setSource] = useState('');
  const [due, setDue] = useState('');
  const [sort, setSort] = useState('DUE');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState([]);
  const [error, setError] = useState('');
  const [preparing, setPreparing] = useState(null);
  const [menu, setMenu] = useState(null);

  const load = useCallback(() => {
    setData(null); setPicked([]);
    api.get('/treasury/queue', { params: { q: q || undefined, source: source || undefined }, _silent: true })
      .then((r) => setData(r.data.data)).catch((e) => { setData({ rows: [] }); setError(errorText(e, 'Could not load the queue.')); });
  }, [q, source]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);
  useEffect(() => { setPage(1); }, [q, source, due, sort, status]);

  const all = data?.rows || [];
  const rows = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const days = (r) => (r.dueDate ? (new Date(r.dueDate) - today) / 864e5 : null);
    const out = all.filter((r) => {
      if (due === 'OVERDUE' && !r.overdue) return false;
      if (due === 'WEEK' && !(days(r) != null && days(r) <= 7)) return false;
      if (due === 'MONTH' && !(days(r) != null && days(r) <= 30)) return false;
      if (due === 'NONE' && r.dueDate) return false;
      if (status === 'AWAITING' && !awaiting(r)) return false;
      if (status === 'IN_PAYMENT' && !inPayment(r)) return false;
      if (status === 'URGENT' && r.priority === 'NORMAL') return false;
      return true;
    });
    if (sort === 'HIGH') return [...out].sort((a, b) => b.outstanding - a.outstanding);
    if (sort === 'LOW') return [...out].sort((a, b) => a.outstanding - b.outstanding);
    return out; // the server's order: priority, overdue, then due date
  }, [all, due, sort, status]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const keyOf = (r) => `${r.sourceType}:${r.sourceId}`;
  const chosen = all.filter((r) => picked.includes(keyOf(r)));
  const sameGroup = chosen.every((r) => r.companyId === chosen[0]?.companyId && r.currency === chosen[0]?.currency);
  const toggle = (r) => setPicked((p) => (p.includes(keyOf(r)) ? p.filter((x) => x !== keyOf(r)) : [...p, keyOf(r)]));
  const selectable = shown.filter((r) => !inPayment(r));
  const allOnPage = selectable.length > 0 && selectable.every((r) => picked.includes(keyOf(r)));
  const toggleAll = () => setPicked((p) => (allOnPage ? p.filter((k) => !selectable.some((r) => keyOf(r) === k)) : [...new Set([...p, ...selectable.map(keyOf)])]));
  const openRow = (row, event) => {
    event?.stopPropagation();
    if (row.instruction) navigate(`/treasury/payments/${row.instruction.id}`);
    else setPreparing([row]);
  };

  const totals = useMemo(() => {
    const out = {};
    for (const r of all) out[r.currency] = (out[r.currency] || 0) + Number(r.outstanding || 0);
    return Object.entries(out).sort((a, b) => b[1] - a[1]);
  }, [all]);

  return (
    <Stack spacing={2.25}>
      <TreasuryHero compact icon={LayersIcon} art="bank" title="Payment queue" subtitle="Approved on their department's chain and verified by Finance. Nothing pending, returned or rejected appears here." />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}

      <Grid container spacing={1.75}>
        <Grid item xs={6} md={3}><Stat icon={ListIcon} label="Total payments" tone="primary">{data ? all.length : '—'}</Stat></Grid>
        <Grid item xs={6} md={3}><Stat icon={HourglassIcon} label="Awaiting Treasury" tone="warning">{data ? all.filter(awaiting).length : '—'}</Stat></Grid>
        <Grid item xs={6} md={3}><Stat icon={ReadyIcon} label="In a payment" tone="success">{data ? all.filter(inPayment).length : '—'}</Stat></Grid>
        <Grid item xs={6} md={3}>
          <Stat icon={CoinsIcon} label="Total outstanding" tone="primary">
            {!totals.length ? '—' : totals.map(([c, v]) => <Box key={c} component="div" sx={{ fontSize: totals.length > 1 ? 19 : 26, whiteSpace: 'nowrap' }}>{money(v, c)}</Box>)}
          </Stat>
        </Grid>
      </Grid>

      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.25} alignItems={{ lg: 'center' }}>
        <TextField select size="small" value={source} onChange={(e) => setSource(e.target.value)} inputProps={{ 'aria-label': 'What' }} SelectProps={{ displayEmpty: true }}
          sx={{ minWidth: 190, '& .MuiOutlinedInput-root': { borderRadius: '14px', fontWeight: 800, bgcolor: 'primary.main', color: 'primary.contrastText', '& fieldset': { border: 0 }, '& svg': { color: 'primary.contrastText' } } }}>
          <MenuItem value="">All payments</MenuItem>
          {Object.entries(SOURCE_LABEL).map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)}
        </TextField>
        <TextField size="small" placeholder="Search number, payee or description" value={q} onChange={(e) => setQ(e.target.value)}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          sx={{ flex: 1, minWidth: 220, '& .MuiOutlinedInput-root': { borderRadius: '14px', bgcolor: 'background.paper' } }} />
        <Picker label="Due date" value={due} onChange={setDue} options={DUE_FILTERS} icon={<CalendarIcon fontSize="small" />} />
        <Picker label="Sort" value={sort} onChange={setSort} options={SORTS} sx={{ minWidth: 160 }} />
        <Picker label="Status" value={status} onChange={setStatus} options={STATUS_FILTERS} sx={{ minWidth: 170 }} />
        <Box sx={{ flex: { lg: '0 0 auto' } }} />
        <Button variant="contained" disableElevation startIcon={<PayIcon />} disabled={!picked.length || !sameGroup} onClick={() => setPreparing(chosen)}
          sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '14px', px: 2.5, py: 1, whiteSpace: 'nowrap' }}>
          {picked.length > 1 ? `Prepare a batch of ${picked.length}` : 'Prepare payment'}
        </Button>
      </Stack>
      {picked.length > 0 && !sameGroup && <Typography variant="caption" color="error" sx={{ mt: '-8px !important', textAlign: 'right' }}>One company and one currency per payment.</Typography>}

      <Card variant="outlined" sx={{ borderRadius: '20px', boxShadow: theme.palette.mode === 'dark' ? 'none' : '0 1px 2px rgba(16,24,40,.04), 0 8px 24px rgba(16,24,40,.04)' }}>
        {!data ? <LinearProgress sx={{ m: 2 }} /> : !rows.length ? (
          <Typography color="text.secondary" sx={{ p: 5, textAlign: 'center' }}>{all.length ? 'Nothing matches these filters.' : 'Nothing is waiting to be paid.'}</Typography>
        ) : (
          <>
            <Box sx={{ overflowX: 'auto', px: 1, pt: 1 }}>
              <Table size="small" sx={{ '& td': { borderColor: 'divider', py: 1.25 }, '& th': { border: 0, bgcolor: 'action.hover', fontWeight: 800, fontSize: 12, letterSpacing: 0.4, textTransform: 'uppercase', color: 'text.secondary', py: 1.25 }, '& th:first-of-type': { borderRadius: '12px 0 0 12px' }, '& th:last-of-type': { borderRadius: '0 12px 12px 0' } }}>
                <TableHead>
                  <TableRow>
                    <TableCell padding="checkbox"><Checkbox size="small" checked={allOnPage} indeterminate={!allOnPage && selectable.some((r) => picked.includes(keyOf(r)))} onChange={toggleAll} disabled={!selectable.length} inputProps={{ 'aria-label': 'Choose all on this page' }} /></TableCell>
                    <TableCell>Number</TableCell><TableCell>Pay to</TableCell><TableCell>For</TableCell><TableCell>Due date</TableCell>
                    <TableCell align="right">Outstanding</TableCell><TableCell>Status</TableCell><TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {shown.map((r) => {
                    const key = keyOf(r);
                    const st = OBLIGATION_STATUS[r.status] || { label: r.status, color: 'default' };
                    return (
                      <TableRow key={key} hover selected={picked.includes(key)} onClick={() => openRow(r)} sx={{ cursor: 'pointer' }}>
                        <TableCell padding="checkbox" onClick={(event) => event.stopPropagation()}>
                          {!inPayment(r) && <Checkbox size="small" checked={picked.includes(key)} onChange={() => toggle(r)} inputProps={{ 'aria-label': `Choose ${r.number}` }} />}
                        </TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          <Stack direction="row" spacing={1.25} alignItems="center">
                            <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: alpha(theme.palette.primary.main, 0.1), color: 'primary.main', flexShrink: 0 }}><DocIcon fontSize="small" /></Box>
                            <Box>
                              <Button size="small" onClick={(event) => openRow(r, event)}
                                aria-label={`${r.instruction ? 'Open payment for' : 'Prepare'} ${r.number}`}
                                sx={{ display: 'block', minWidth: 0, p: 0, textTransform: 'none', fontWeight: 900, textAlign: 'left', '&:hover': { textDecoration: 'underline' } }}>
                                {r.number}
                              </Button>
                              <Typography variant="caption" color="text.secondary">{SOURCE_LABEL[r.sourceType] || r.sourceType}{r.department ? ` · ${DEPARTMENT_LABEL[r.department] || r.department}` : ''}</Typography>
                            </Box>
                          </Stack>
                        </TableCell>
                        <TableCell><Typography variant="body2" fontWeight={700}>{r.beneficiary || '—'}</Typography><Typography variant="caption" color="text.secondary">{r.company}</Typography></TableCell>
                        <TableCell sx={{ maxWidth: 340 }}><Typography variant="body2" noWrap title={r.description}>{r.description}</Typography></TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          {r.dueDate ? <TonePill style={{ label: day(r.dueDate), icon: <CalendarIcon sx={{ fontSize: '15px !important' }} />, color: r.overdue ? 'error' : 'info' }} /> : <Typography variant="body2" color="text.secondary">No date</Typography>}
                        </TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                          <Typography variant="body2" fontWeight={900}>{money(r.outstanding, r.currency)}</Typography>
                          {r.outstanding < r.approved && <Typography variant="caption" color="text.secondary">of {money(r.approved, r.currency)}</Typography>}
                        </TableCell>
                        <TableCell>
                          <Stack direction="row" spacing={0.75} alignItems="center">
                            <TonePill style={{ label: st.label, icon: STATUS_ICON[r.status], color: st.color === 'default' ? 'info' : st.color }} />
                            {r.priority !== 'NORMAL' && <TonePill style={{ label: r.priority === 'EMERGENCY' ? 'Emergency' : 'Urgent', color: 'error' }} />}
                          </Stack>
                          {r.instruction && <Button size="small" onClick={(event) => openRow(r, event)} sx={{ textTransform: 'none', p: 0, minWidth: 0, mt: 0.25 }}>{r.instruction.number}</Button>}
                        </TableCell>
                        <TableCell align="right" padding="none" onClick={(event) => event.stopPropagation()}>
                          <IconButton size="small" aria-label={`More for ${r.number}`} onClick={(e) => setMenu({ anchor: e.currentTarget, row: r })}><MoreIcon fontSize="small" /></IconButton>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </Box>
            <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems="center" spacing={1} sx={{ px: 2.5, py: 2 }}>
              <Typography variant="body2" fontWeight={600}>
                Showing {(page - 1) * PAGE_SIZE + 1} – {Math.min(page * PAGE_SIZE, rows.length)} of {rows.length} payment{rows.length === 1 ? '' : 's'}{picked.length ? ` · ${picked.length} chosen` : ''}
              </Typography>
              {pages > 1 && <Pagination count={pages} page={page} onChange={(_, v) => setPage(v)} shape="rounded" color="primary" sx={{ '& .MuiPaginationItem-root': { borderRadius: '10px', fontWeight: 800 } }} />}
            </Stack>
          </>
        )}
      </Card>

      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)}>
        {menu && !inPayment(menu.row) && <MenuItem onClick={() => { openRow(menu.row); setMenu(null); }}><ListItemIcon><PayIcon fontSize="small" /></ListItemIcon>Prepare this payment</MenuItem>}
        {menu?.row.instruction && <MenuItem onClick={() => { openRow(menu.row); setMenu(null); }}><ListItemIcon><OpenIcon fontSize="small" /></ListItemIcon>Open {menu.row.instruction.number}</MenuItem>}
        {menu?.row.link && <MenuItem onClick={() => { navigate(menu.row.link); setMenu(null); }}><ListItemIcon><DocIcon fontSize="small" /></ListItemIcon>Open the {(SOURCE_LABEL[menu.row.sourceType] || 'record').toLowerCase()}</MenuItem>}
      </Menu>
      {preparing && <PreparePaymentDialog rows={preparing} onClose={() => setPreparing(null)} onDone={(p) => navigate(`/treasury/payments/${p.id}`)} />}
    </Stack>
  );
}

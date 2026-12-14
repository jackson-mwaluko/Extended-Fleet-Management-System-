/*
 * 13-week rolling cash forecast. Opens at today's bank and cash balances and
 * adds customer receipts, supplier bills, approved payment requests, open
 * purchase orders, payroll and Finance's own entries, week by week, with an
 * expected and a downside scenario.
 */
import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, DialogContent, Grid, IconButton, MenuItem, Stack, TextField, Tooltip, Typography, useTheme,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import {
  CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis,
} from 'recharts';
import ForecastIcon from '@mui/icons-material/QueryStatsOutlined';
import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import InIcon from '@mui/icons-material/SouthWestRounded';
import OutIcon from '@mui/icons-material/NorthEastRounded';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import AddIcon from '@mui/icons-material/AddRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutlineRounded';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { KpiCard, ModernTable, PageHeader, Panel, SegmentTabs, actionButtonSx } from './modernUi.jsx';
import { compact, fmtMoney } from './_ui.jsx';

// Same list as the API (services/finance/constants.js FINANCE_VERIFY_ROLES).
const VERIFY_ROLES = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'TREASURY', 'GCFO'];
// Validated pair (light / dark surfaces); the downside line is also dashed.
const LINE = { light: { expected: '#2563eb', downside: '#d97706' }, dark: { expected: '#3b82f6', downside: '#d97706' } };
const SOURCE = {
  INVOICE: 'Customer invoice', SUPPLIER_BILL: 'Supplier bill', PAYMENT_REQUEST: 'Payment request',
  PURCHASE_ORDER: 'Purchase order', PAYROLL: 'Payroll', MANUAL: 'Finance entry',
};
const CERTAINTY = { CONFIRMED: ['Confirmed', 'success'], EXPECTED: ['Expected', 'default'], SCENARIO: ['Scenario', 'warning'] };
const shortDay = (d) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const weekLabel = (w) => `W${w.week} · ${shortDay(w.from)}`;

/** The week with the lowest closing balance in a scenario (pure). */
export function lowestWeek(weeks = [], key = 'closingExpected') {
  return weeks.reduce((low, w) => (low == null || w[key] < low[key] ? w : low), null);
}

function AddEntryDialog({ open, onClose, onDone, currency }) {
  const { toast } = useToast();
  const blank = { direction: 'OUT', description: '', amount: '', entryDate: new Date().toISOString().slice(0, 10), repeatWeeks: 1, certainty: 'EXPECTED', category: '' };
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = async () => {
    setBusy(true);
    try {
      const { data } = await api.post('/finance/cash-forecast/entries', { ...form, amount: Number(form.amount), repeatWeeks: Number(form.repeatWeeks) });
      toast.success(data?.data?.created > 1 ? `${data.data.created} weekly entries added` : 'Entry added');
      setForm(blank);
      onDone();
    } catch (e) {
      toast.error(e?.response?.data?.message || 'Could not add the entry');
    } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Add to the forecast</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField select label="Money" value={form.direction} onChange={set('direction')}>
            <MenuItem value="IN">In</MenuItem>
            <MenuItem value="OUT">Out</MenuItem>
          </TextField>
          <TextField label="Description" value={form.description} onChange={set('description')} placeholder="e.g. Bank loan repayment" />
          <TextField label={`Amount (${currency || 'TZS'})`} type="number" value={form.amount} onChange={set('amount')} inputProps={{ min: 0 }} />
          <TextField label="Date" type="date" value={form.entryDate} onChange={set('entryDate')} InputLabelProps={{ shrink: true }} />
          <TextField select label="Repeat" value={form.repeatWeeks} onChange={set('repeatWeeks')}>
            {[1, 2, 4, 8, 13].map((n) => <MenuItem key={n} value={n}>{n === 1 ? 'Once' : `Weekly for ${n} weeks`}</MenuItem>)}
          </TextField>
          <TextField select label="Certainty" value={form.certainty} onChange={set('certainty')} helperText="Scenario entries count in the downside only.">
            <MenuItem value="CONFIRMED">Confirmed</MenuItem>
            <MenuItem value="EXPECTED">Expected</MenuItem>
            <MenuItem value="SCENARIO">Scenario (what if)</MenuItem>
          </TextField>
          <TextField label="Category (optional)" value={form.category} onChange={set('category')} placeholder="e.g. Loan, Tax, Fuel" />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !form.description.trim() || !(Number(form.amount) > 0)}>Add</Button>
      </DialogActions>
    </Dialog>
  );
}

function BalanceChart({ weeks, currency }) {
  const theme = useTheme();
  const c = LINE[theme.palette.mode === 'dark' ? 'dark' : 'light'];
  const data = weeks.map((w) => ({ label: weekLabel(w), expected: w.closingExpected, downside: w.closingDownside }));
  const tip = ({ active, payload, label }) => (active && payload?.length ? (
    <Box sx={{ p: 1.25, bgcolor: 'background.paper', border: 1, borderColor: 'divider', borderRadius: '10px' }}>
      <Typography variant="caption" fontWeight={800} display="block">{label}</Typography>
      {payload.map((p) => <Typography key={p.dataKey} variant="caption" display="block">{`${p.name}: ${fmtMoney(p.value, currency)}`}</Typography>)}
    </Box>
  ) : null);
  return (
    <Box sx={{ height: 280 }} role="img" aria-label="Closing cash balance by week, expected and downside">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={theme.palette.divider} />
          <XAxis dataKey="label" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={16} />
          <YAxis tickFormatter={compact} tick={{ fontSize: 11 }} width={52} tickLine={false} axisLine={false} />
          <ReferenceLine y={0} stroke={theme.palette.text.secondary} strokeWidth={1} />
          <ChartTooltip content={tip} />
          <Legend iconType="plainline" wrapperStyle={{ fontSize: 12 }} />
          <Line type="monotone" dataKey="expected" name="Expected" stroke={c.expected} strokeWidth={2} dot={false} activeDot={{ r: 5, strokeWidth: 2, stroke: theme.palette.background.paper }} />
          <Line type="monotone" dataKey="downside" name="Downside" stroke={c.downside} strokeWidth={2} strokeDasharray="6 4" dot={false} activeDot={{ r: 5, strokeWidth: 2, stroke: theme.palette.background.paper }} />
        </LineChart>
      </ResponsiveContainer>
    </Box>
  );
}

export default function CashForecast() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();
  const canEdit = VERIFY_ROLES.includes(user?.role);
  const res = useApiData('/finance/cash-forecast');
  const f = res.data;
  const ccy = f?.currency || 'TZS';
  const [view, setView] = useState('weeks');
  const [week, setWeek] = useState('ALL');
  const [adding, setAdding] = useState(false);
  const weeks = f?.weeks || [];
  const low = lowestWeek(weeks, 'closingExpected');
  const lines = useMemo(() => (f?.lines || []).filter((l) => week === 'ALL' || l.week === Number(week)), [f, week]);
  const totalOut = (f?.totals?.outConfirmed || 0) + (f?.totals?.outExpected || 0);

  const remove = async (entryId) => {
    try {
      await api.delete(`/finance/cash-forecast/entries/${entryId}`);
      toast.success('Entry removed');
      res.refresh();
    } catch (e) { toast.error(e?.response?.data?.message || 'Could not remove the entry'); }
  };

  const shortfall = f?.firstShortfall;
  return (
    <Box>
      <PageHeader
        icon={ForecastIcon} title="Cash forecast" subtitle="13 weeks ahead, from today's bank and cash balances"
        actions={canEdit && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)} sx={actionButtonSx}>Add entry</Button>}
      />
      {res.error && <Alert severity="error" sx={{ mb: 2 }}>{res.error}</Alert>}
      {shortfall?.expected && (
        <Alert severity="error" icon={<WarningIcon />} sx={{ mb: 1.5 }}>
          {`Cash runs short in week ${shortfall.expected.week} (from ${shortDay(shortfall.expected.from)}): closing ${fmtMoney(shortfall.expected.closing, ccy)} expected.`}
        </Alert>
      )}
      {!shortfall?.expected && shortfall?.downside && (
        <Alert severity="warning" icon={<WarningIcon />} sx={{ mb: 1.5 }}>
          {`In the downside, cash runs short in week ${shortfall.downside.week} (from ${shortDay(shortfall.downside.from)}): closing ${fmtMoney(shortfall.downside.closing, ccy)}.`}
        </Alert>
      )}
      {(f?.exceptions || []).map((e) => (
        <Alert key={e.code} severity="info" sx={{ mb: 1 }} action={e.link ? <Button size="small" onClick={() => navigate(e.link)}>Open</Button> : null}>{e.message}</Alert>
      ))}

      <Grid container spacing={1.5} sx={{ my: 1 }}>
        <Grid item xs={6} md={3}><KpiCard loading={res.loading} icon={WalletIcon} color="#0891b2" label="Cash today" value={compact(f?.opening?.total)} prefix={ccy} foot={<Typography variant="caption" color="text.secondary">{`${f?.opening?.accounts?.length || 0} account${f?.opening?.accounts?.length === 1 ? '' : 's'}`}</Typography>} onClick={() => navigate('/finance/cash')} /></Grid>
        <Grid item xs={6} md={3}><KpiCard loading={res.loading} icon={InIcon} color="#16a34a" label="Money in, 13 weeks" value={compact(f?.totals?.inExpected)} prefix={ccy} foot={<Typography variant="caption" color="text.secondary">{`Downside ${compact(f?.totals?.inDownside)}`}</Typography>} /></Grid>
        <Grid item xs={6} md={3}><KpiCard loading={res.loading} icon={OutIcon} color="#e11d48" label="Money out, 13 weeks" value={compact(totalOut)} prefix={ccy} foot={<Typography variant="caption" color="text.secondary">{`${compact(f?.totals?.outConfirmed)} confirmed`}</Typography>} /></Grid>
        <Grid item xs={6} md={3}><KpiCard loading={res.loading} icon={ForecastIcon} color="#2563eb" label="Cash in week 13" value={compact(f?.closing?.expected)} prefix={ccy} foot={<Typography variant="caption" color={low && low.closingExpected < 0 ? 'error.main' : 'text.secondary'} fontWeight={700}>{low ? `Lowest ${compact(low.closingExpected)} in week ${low.week}` : ''}</Typography>} /></Grid>
      </Grid>

      <Panel icon={ForecastIcon} title="Closing balance by week" hint="Expected: customers pay on time. Downside: customers pay 30 days late, plus scenario entries." loading={res.loading} sx={{ mb: 2 }}>
        {weeks.length > 0 && <BalanceChart weeks={weeks} currency={ccy} />}
      </Panel>

      <Box sx={{ mb: 1.5 }}><SegmentTabs tabs={[['weeks', 'By week'], ['lines', 'What makes it up']]} value={view} onChange={setView} /></Box>
      {view === 'weeks' ? (
        <ModernTable
          loading={res.loading} rows={weeks} rowKey="week" noun="weeks" defaultPageSize={13} pageSizes={[13]}
          onRowClick={(w) => { setWeek(String(w.week)); setView('lines'); }}
          columns={[
            { key: 'week', label: 'Week', render: (w) => <Box><Typography variant="body2" fontWeight={750}>{`Week ${w.week}`}</Typography><Typography variant="caption" color="text.secondary">{`${shortDay(w.from)} – ${shortDay(w.to)}`}</Typography></Box> },
            { key: 'open', label: 'Opening', align: 'right', render: (w) => fmtMoney(w.openingExpected, '') },
            { key: 'in', label: 'In', align: 'right', render: (w) => <Typography variant="body2" color="success.main">{w.inExpected ? `+ ${fmtMoney(w.inExpected, '')}` : '—'}</Typography> },
            { key: 'out', label: 'Out', align: 'right', render: (w) => <Tooltip title={`${fmtMoney(w.outConfirmed, ccy)} confirmed · ${fmtMoney(w.outExpected, ccy)} expected`}><Typography variant="body2" color="error.main">{w.outTotal ? `− ${fmtMoney(w.outTotal, '')}` : '—'}</Typography></Tooltip> },
            { key: 'close', label: 'Closing', align: 'right', render: (w) => <Typography variant="body2" fontWeight={800} color={w.closingExpected < 0 ? 'error.main' : 'text.primary'}>{fmtMoney(w.closingExpected, '')}</Typography> },
            { key: 'down', label: 'Downside', align: 'right', render: (w) => <Typography variant="body2" color={w.closingDownside < 0 ? 'error.main' : 'text.secondary'}>{fmtMoney(w.closingDownside, '')}</Typography> },
          ]}
        />
      ) : (
        <Panel
          icon={ForecastIcon} title="What makes it up" hint="Every amount, from the record it comes from."
          action={(
            <TextField select size="small" value={week} onChange={(e) => setWeek(e.target.value)} sx={{ minWidth: 150 }} inputProps={{ 'aria-label': 'Week' }}>
              <MenuItem value="ALL">All weeks</MenuItem>
              {weeks.map((w) => <MenuItem key={w.week} value={String(w.week)}>{weekLabel(w)}</MenuItem>)}
            </TextField>
          )}
        >
          <ModernTable
            loading={res.loading} rows={lines} noun="amounts" empty="Nothing in this week."
            onRowClick={(l) => l.link && navigate(l.link)}
            columns={[
              { key: 'source', label: 'From', render: (l) => <Box><Typography variant="body2" fontWeight={750}>{l.label}</Typography><Typography variant="caption" color="text.secondary">{[SOURCE[l.source] || l.source, l.ref].filter(Boolean).join(' · ')}</Typography></Box> },
              { key: 'date', label: 'Due', render: (l) => <Box><Typography variant="body2">{l.date ? shortDay(l.date) : 'No date'}</Typography>{l.overdueDays > 0 && <Typography variant="caption" color="error.main">{`${l.overdueDays} days overdue`}</Typography>}</Box> },
              { key: 'week', label: 'Week', render: (l) => (l.doubtful ? <Chip size="small" label="Doubtful" color="error" variant="outlined" /> : l.week ? `W${l.week}` : `W${l.downsideWeek} (downside)`) },
              { key: 'certainty', label: 'Certainty', render: (l) => { const [t, tone] = CERTAINTY[l.certainty] || [l.certainty, 'default']; return <Stack direction="row" spacing={0.5} alignItems="center"><Chip size="small" label={t} color={tone} variant="outlined" />{l.note && <Typography variant="caption" color="text.secondary">{l.note}</Typography>}</Stack>; } },
              { key: 'amount', label: 'Amount', align: 'right', render: (l) => <Typography variant="body2" fontWeight={750} color={l.direction === 'IN' ? 'success.main' : 'error.main'}>{`${l.direction === 'IN' ? '+' : '−'} ${fmtMoney(l.amount, l.currency)}`}</Typography> },
              ...(canEdit ? [{ key: 'del', label: '', align: 'right', render: (l) => (l.entryId ? <IconButton size="small" aria-label={`Remove ${l.label}`} onClick={(e) => { e.stopPropagation(); remove(l.entryId); }}><DeleteIcon fontSize="small" /></IconButton> : null) }] : []),
            ]}
          />
        </Panel>
      )}

      {f?.assumptions?.length > 0 && (
        <Box sx={{ mt: 2 }}>
          <Typography variant="caption" color="text.secondary" fontWeight={800} display="block">How it is worked out</Typography>
          {f.assumptions.map((a) => <Typography key={a} variant="caption" color="text.secondary" display="block">{`· ${a}`}</Typography>)}
        </Box>
      )}
      <AddEntryDialog open={adding} onClose={() => setAdding(false)} onDone={() => { setAdding(false); res.refresh(); }} currency={ccy} />
    </Box>
  );
}

/*
 * Finance → Cash & bank: company accounts and their balances, the cash
 * position and flow for a period, the register of every movement (receipts,
 * supplier payments, expenses, transfers, manual entries) and reconciliation
 * against the bank statement.
 */
import { ViewCurrencySelect } from './fxRates.jsx';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ReconcileIcon from '@mui/icons-material/FactCheckOutlined';
import {
  Alert, Box, Button, Card, Checkbox, Grid, IconButton, InputAdornment, LinearProgress, MenuItem, Stack, TextField, Tooltip, Typography, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddRounded';
import SwapIcon from '@mui/icons-material/SwapHorizRounded';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import BankIcon from '@mui/icons-material/AccountBalanceOutlined';
import CashIcon from '@mui/icons-material/PaymentsOutlined';
import MobileIcon from '@mui/icons-material/PhoneAndroidOutlined';
import InIcon from '@mui/icons-material/SouthWestRounded';
import OutIcon from '@mui/icons-material/NorthEastRounded';
import NetIcon from '@mui/icons-material/SyncAltRounded';
import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import TrendIcon from '@mui/icons-material/ShowChartRounded';
import FlowIcon from '@mui/icons-material/CallSplitRounded';
import ListIcon from '@mui/icons-material/ListAltOutlined';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import SearchIcon from '@mui/icons-material/SearchRounded';
import CheckIcon from '@mui/icons-material/CheckCircleRounded';
import {
  Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis,
} from 'recharts';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import {
  CURRENCY_OPTIONS, FormDialog, ReasonDialog, compact, fmt, fmtDate, isoDay, useFinanceAction, usePeriod,
} from './_ui.jsx';
import {
  CountPills, DateField, Delta, KpiCard, ModernTable, PageHeader, Panel, PresetPills, ProgressCell, actionButtonSx, cardSx, iconButtonSx, pageFieldSx, pctChange,
} from './modernUi.jsx';

const RECORD = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'];
const APPROVE = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO', 'GCEO'];
const KIND_OPTIONS = [{ value: 'BANK', label: 'Bank account' }, { value: 'CASH', label: 'Cash / petty cash' }, { value: 'MOBILE_MONEY', label: 'Mobile money' }];
const KIND = {
  BANK: { label: 'Bank', icon: BankIcon, color: '#3b82f6' },
  CASH: { label: 'Cash', icon: CashIcon, color: '#22c55e' },
  MOBILE_MONEY: { label: 'Mobile money', icon: MobileIcon, color: '#f59e0b' },
};
const SOURCE_LABEL = { RECEIPT: 'Customer receipt', SUPPLIER_PAYMENT: 'Supplier payment', EXPENSE: 'Expense', TRANSFER: 'Transfer', MANUAL: 'Manual', JOURNAL: 'Manual journal', REVERSAL: 'Reversal' };
const SOURCE_COLOUR = { RECEIPT: '#22c55e', SUPPLIER_PAYMENT: '#f97316', EXPENSE: '#ef4444', TRANSFER: '#64748b', MANUAL: '#8b5cf6', REVERSAL: '#94a3b8' };

function AccountCard({ a, selected, onClick }) {
  const k = KIND[a.kind] || KIND.BANK;
  const Icon = k.icon;
  const done = a.movements ? ((a.movements - a.unreconciled) / a.movements) * 100 : 100;
  return (
    <Card
      onClick={onClick}
      sx={{
        ...cardSx, p: 2, height: '100%', boxSizing: 'border-box', cursor: 'pointer', transition: 'border-color .15s, box-shadow .15s',
        borderColor: selected ? 'primary.main' : cardSx.borderColor,
        boxShadow: selected ? (t) => `0 0 0 3px ${alpha(t.palette.primary.main, 0.15)}` : cardSx.boxShadow,
        '&:hover': { borderColor: 'primary.main' },
      }}
    >
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.25 }}>
        <Box sx={{ width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center', color: k.color, bgcolor: alpha(k.color, 0.14), flexShrink: 0 }}><Icon fontSize="small" /></Box>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography fontWeight={850} noWrap>{a.name}</Typography>
          <Typography variant="caption" color="text.secondary" noWrap display="block">{[a.bankName, a.accountNumber].filter(Boolean).join(' · ') || k.label}</Typography>
        </Box>
        <Box component="span" sx={{ px: 0.9, py: 0.2, borderRadius: '6px', fontSize: 11.5, fontWeight: 800, color: 'text.secondary', bgcolor: (t) => alpha(t.palette.text.primary, 0.06) }}>{a.currency}</Box>
      </Stack>
      <Typography sx={{ fontSize: 22, fontWeight: 850, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums', color: Number(a.balance) < 0 ? 'error.main' : 'text.primary' }}>
        {fmt(a.balance)}
      </Typography>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
        Reconciled balance {fmt(a.reconciledBalance)}{a.lastMovementAt ? ` · last movement ${fmtDate(a.lastMovementAt)}` : ''}
      </Typography>
      <ProgressCell pct={done} color={a.unreconciled ? 'warning' : 'success'} caption={a.unreconciled ? `${a.unreconciled} open` : 'all matched'} minWidth={0} />
    </Card>
  );
}

export default function CashBank() {
  const { toast } = useToast();
  const { user } = useAuth();
  const theme = useTheme();
  const role = user?.role;
  const navigate = useNavigate();
  const [accountId, setAccountId] = useState(() => { try { return new URLSearchParams(window.location.search).get('account') || ''; } catch { return ''; } });
  const [view, setView] = useState(() => { const v = (() => { try { return new URLSearchParams(window.location.search).get('view'); } catch { return null; } })(); return ['all', 'true', 'false'].includes(v) ? v : 'all'; });
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState([]);
  const [dialog, setDialog] = useState(null); // 'account' | 'txn' | 'transfer'
  const [reversing, setReversing] = useState(null);
  const { period, setPeriod, params } = usePeriod('month');
  const scope = { ...params, ...(accountId ? { accountId } : {}) };
  const accounts = useApiData('/finance/accounts');
  const summary = useApiData('/finance/cash/summary', { params: scope });
  // Unmatched movements are shown whenever they happened; the rest follow the period.
  const txns = useApiData('/finance/cash', { params: view === 'false' ? { ...(accountId ? { accountId } : {}), reconciled: 'false' } : { from: params.from, to: params.to, ...(accountId ? { accountId } : {}) } });
  const refreshAll = () => { accounts.refresh(); txns.refresh(); summary.refresh(); setPicked([]); };
  const act = useFinanceAction(refreshAll);
  const list = accounts.data || [];
  const accountOptions = list.map((a) => ({ value: a.id, label: `${a.name} (${a.currency})` }));
  const canRecord = RECORD.includes(role);
  const s = summary.data;
  const c = s?.currency;
  const t = s?.totals || {};
  const pv = s?.previous || {};
  const chosen = list.find((a) => a.id === accountId);

  const rows = txns.data || [];
  const needle = q.trim().toLowerCase();
  const shown = rows.filter((r) => (view === 'true' ? r.reconciled : view === 'false' ? !r.reconciled : true)
    && (!needle || `${r.description} ${r.reference || ''} ${r.account?.name || ''}`.toLowerCase().includes(needle)));
  const views = [
    ['all', 'All in period', 'primary', view === 'false' ? null : rows.length],
    ['false', 'Not reconciled', 'warning', t.unreconciled],
    ['true', 'Reconciled', 'success', view === 'false' ? null : rows.filter((r) => r.reconciled).length],
  ];
  const tickLabel = (b) => (s?.series?.granularity === 'DAY' ? new Date(`${b}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short' }) : b);
  const sources = s?.bySource || [];
  const sourceMax = Math.max(1, ...sources.map((x) => Math.max(x.inflow, x.outflow)));
  const kindText = Object.entries(s?.byKind || {}).map(([k, v]) => `${KIND[k]?.label || k} ${compact(v)}`).join(' · ');
  const togglePick = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <Deck label="Cash & bank" loading={(summary.loading && !summary.data) || (accounts.loading && !accounts.data)}>
      <PageHeader
        icon={BankIcon}
        title="Cash & Bank"
        subtitle="Account balances, every cash and bank movement, and reconciliation."
        actions={(
          <>
            <Tooltip title="Refresh"><IconButton onClick={refreshAll} disabled={txns.refreshing || summary.refreshing} sx={iconButtonSx}><RefreshIcon /></IconButton></Tooltip>
            <Button variant="outlined" startIcon={<ReconcileIcon />} onClick={() => navigate(`/finance/bank-reconciliation${accountId ? `?account=${accountId}` : ''}`)} disabled={!list.length} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>Reconcile</Button>
            {canRecord && <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setDialog('account')} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>New account</Button>}
            {canRecord && <Button variant="outlined" startIcon={<SwapIcon />} onClick={() => setDialog('transfer')} disabled={list.length < 2} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>Transfer</Button>}
            {canRecord && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setDialog('txn')} disabled={!list.length} sx={actionButtonSx}>Record movement</Button>}
          </>
        )}
      />

      {/* Period, currency */}
      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.5} alignItems={{ lg: 'center' }} sx={{ mb: 1.5 }} useFlexGap flexWrap="wrap">
        <PresetPills period={period} setPeriod={setPeriod} />
        <DateField label="From" value={period.from} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, from: v }))} />
        <DateField label="To" value={period.to} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, to: v }))} />
        <ViewCurrencySelect emptyLabel={c || 'Company'} label="Currency" value={period.currency} onChange={(e) => setPeriod((x) => ({ ...x, currency: e.target.value }))} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ ...pageFieldSx, minWidth: 140 }} />
      </Stack>
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 2.5, color: 'text.secondary' }}>
        <InfoIcon sx={{ fontSize: 16 }} />
        <Typography variant="caption">FleetOps does not connect to your bank. Movements come from receipts, payments and expenses recorded here; tick them off against the bank statement to reconcile.</Typography>
      </Stack>

      {summary.error && <Alert severity="error" sx={{ mb: 2 }}>{summary.error}</Alert>}

      {/* KPIs */}
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {[
          { icon: WalletIcon, color: theme.palette.primary.main, label: `${chosen ? chosen.name : 'Cash position'} (${c || ''})`, value: compact(t.balance), foot: <Typography variant="caption" color="text.secondary" noWrap display="block">{kindText || `${fmt(t.accounts)} accounts`}</Typography> },
          { icon: InIcon, color: theme.palette.success.main, label: 'Money in', value: compact(t.inflow), foot: <Delta value={pctChange(t.inflow, pv.inflow)} suffix="vs last period" /> },
          { icon: OutIcon, color: theme.palette.error.main, label: 'Money out', value: compact(t.outflow), foot: <Delta value={pctChange(t.outflow, pv.outflow)} goodWhenUp={false} suffix="vs last period" /> },
          { icon: NetIcon, color: t.net < 0 ? theme.palette.error.main : '#7c3aed', label: 'Net cash flow', value: `${t.net > 0 ? '+' : ''}${compact(t.net)}`, foot: <Typography variant="caption" color="text.secondary">{compact(t.openingBalance)} → {compact(t.closingBalance)}</Typography> },
          { icon: CheckIcon, color: theme.palette.info.main, label: 'Reconciled balance', value: compact(t.reconciledBalance), foot: <Typography variant="caption" color="text.secondary">{t.balance != null && t.reconciledBalance != null ? `${compact(t.balance - t.reconciledBalance)} not yet matched` : '—'}</Typography> },
          { icon: WarnIcon, color: theme.palette.warning.main, label: 'Not reconciled', value: fmt(t.unreconciled), foot: <Typography variant="caption" fontWeight={700} color={t.unreconciled ? 'warning.main' : 'success.main'}>{t.unreconciled ? `${compact(t.unreconciledValue)} ${c || ''} to tick off` : 'all matched'}</Typography> },
        ].map((k) => <Grid item xs={6} sm={4} lg={2} key={k.label}><KpiCard {...k} /></Grid>)}
      </Grid>

      {/* Accounts */}
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.25 }}>
        <Typography fontWeight={850} sx={{ fontSize: 16, flex: 1 }}>Accounts</Typography>
        {accountId && <Button size="small" onClick={() => setAccountId('')} sx={{ textTransform: 'none', fontWeight: 700 }}>Show all accounts</Button>}
      </Stack>
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {list.map((a) => (
          <Grid item xs={12} sm={6} md={4} lg={3} key={a.id}>
            <AccountCard a={a} selected={accountId === a.id} onClick={() => { setAccountId(accountId === a.id ? '' : a.id); setPicked([]); }} />
          </Grid>
        ))}
        {!accounts.loading && !list.length && (
          <Grid item xs={12}>
            <Card sx={{ ...cardSx, p: 3, textAlign: 'center' }}>
              <Typography color="text.secondary">No accounts yet. Add your bank, cash and mobile-money accounts to track balances.</Typography>
            </Card>
          </Grid>
        )}
      </Grid>

      {/* Charts */}
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={12} lg={8}>
          <Panel icon={TrendIcon} title="Cash Flow & Balance" hint={chosen ? chosen.name : 'all accounts · transfers excluded'}>
            <Box sx={{ height: 260 }}>
              <ResponsiveContainer>
                <ComposedChart data={s?.series?.points || []} margin={{ left: 0, right: 0, top: 8 }}>
                  <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
                  <XAxis dataKey="bucket" tickFormatter={tickLabel} tick={{ fontSize: 12 }} tickLine={false} axisLine={false} minTickGap={24} />
                  <YAxis yAxisId="f" tickFormatter={compact} tick={{ fontSize: 12 }} width={48} tickLine={false} axisLine={false} />
                  <YAxis yAxisId="b" orientation="right" tickFormatter={compact} tick={{ fontSize: 12 }} width={52} tickLine={false} axisLine={false} />
                  <ChartTooltip formatter={(v) => `${c} ${fmt(v)}`} labelFormatter={tickLabel} />
                  <Legend iconType="circle" />
                  <Bar yAxisId="f" dataKey="inflow" name="Money in" fill="#22c55e" radius={[4, 4, 0, 0]} maxBarSize={18} />
                  <Bar yAxisId="f" dataKey="outflow" name="Money out" fill="#ef4444" radius={[4, 4, 0, 0]} maxBarSize={18} />
                  <Line yAxisId="b" type="monotone" dataKey="balance" name="Balance" stroke={theme.palette.primary.main} strokeWidth={2.5} dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </Box>
          </Panel>
        </Grid>
        <Grid item xs={12} lg={4}>
          <Panel icon={FlowIcon} title="Where Money Comes From & Goes" hint={`${fmt(t.movements)} movements`}>
            {!sources.length && <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>No movements in this period.</Typography>}
            <Stack spacing={1.5}>
              {sources.map((x) => (
                <Box key={x.source}>
                  <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
                    <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: SOURCE_COLOUR[x.source] || '#94a3b8' }} />
                    <Typography variant="body2" fontWeight={700} sx={{ flex: 1 }}>{SOURCE_LABEL[x.source] || x.source}</Typography>
                    <Typography variant="caption" color="text.secondary">{x.count}</Typography>
                  </Stack>
                  {x.inflow > 0 && (
                    <Stack direction="row" alignItems="center" spacing={1}>
                      <LinearProgress variant="determinate" value={(x.inflow / sourceMax) * 100} color="success" sx={{ flex: 1, height: 6, borderRadius: '6px', bgcolor: (th) => alpha(th.palette.success.main, 0.1) }} />
                      <Typography variant="caption" fontWeight={800} color="success.main" sx={{ minWidth: 64, textAlign: 'right' }}>+{compact(x.inflow)}</Typography>
                    </Stack>
                  )}
                  {x.outflow > 0 && (
                    <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 0.25 }}>
                      <LinearProgress variant="determinate" value={(x.outflow / sourceMax) * 100} color="error" sx={{ flex: 1, height: 6, borderRadius: '6px', bgcolor: (th) => alpha(th.palette.error.main, 0.1) }} />
                      <Typography variant="caption" fontWeight={800} color="error.main" sx={{ minWidth: 64, textAlign: 'right' }}>−{compact(x.outflow)}</Typography>
                    </Stack>
                  )}
                </Box>
              ))}
            </Stack>
          </Panel>
        </Grid>
      </Grid>

      {/* Register */}
      <Card sx={{ ...cardSx, p: 2.25 }}>
        <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5 }}>
          <ListIcon sx={{ color: 'primary.main' }} />
          <Typography fontWeight={850} sx={{ flex: 1, fontSize: 16 }}>Movements{chosen ? ` · ${chosen.name}` : ''}</Typography>
          {canRecord && picked.length > 0 && (
            <>
              <Typography variant="body2" color="text.secondary">{picked.length} selected</Typography>
              <Button size="small" onClick={() => act('/finance/cash/reconcile', { ids: picked, reconciled: false }, 'Unmarked')} sx={{ textTransform: 'none', fontWeight: 700 }}>Unmark</Button>
              <Button size="small" variant="contained" onClick={() => act('/finance/cash/reconcile', { ids: picked, reconciled: true }, `${picked.length} reconciled`)} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 800, boxShadow: 'none' }}>Mark reconciled</Button>
            </>
          )}
        </Stack>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
          <Box sx={{ flex: 1 }}><CountPills items={views} value={view} onChange={(v) => { setView(v); setPicked([]); }} /></Box>
          <TextField select size="small" label="Account" value={accountId} onChange={(e) => { setAccountId(e.target.value); setPicked([]); }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ ...pageFieldSx, minWidth: 200 }}>
            <MenuItem value="">All accounts</MenuItem>
            {accountOptions.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
          </TextField>
          <TextField
            size="small" placeholder="Search description or reference" value={q} onChange={(e) => setQ(e.target.value)} sx={{ ...pageFieldSx, minWidth: 240 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" sx={{ color: 'text.secondary' }} /></InputAdornment> }}
          />
        </Stack>
        {view === 'false' && <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>Showing every unmatched movement, whatever its date.</Typography>}
        <ModernTable
          loading={txns.loading}
          rows={shown}
          noun="movements"
          onRowClick={canRecord ? (r) => togglePick(r.id) : undefined}
          empty="No movements recorded."
          columns={[
            ...(canRecord ? [{ key: 'pick', label: '', render: (r) => <Checkbox size="small" checked={picked.includes(r.id)} sx={{ p: 0.25 }} /> }] : []),
            { key: 'txnDate', label: 'Date', render: (r) => fmtDate(r.txnDate) },
            { key: 'account', label: 'Account', render: (r) => r.account?.name },
            { key: 'description', label: 'Description', render: (r) => <Typography fontSize="inherit" noWrap sx={{ maxWidth: 320 }} title={r.description}>{r.description}</Typography> },
            {
              key: 'sourceType',
              label: 'Type',
              render: (r) => {
                const col = SOURCE_COLOUR[r.sourceType] || '#94a3b8';
                return <Box component="span" sx={{ px: 0.9, py: 0.25, borderRadius: '6px', fontSize: 12, fontWeight: 800, color: col, bgcolor: alpha(col, 0.12) }}>{SOURCE_LABEL[r.sourceType] || r.sourceType}</Box>;
              },
            },
            { key: 'reference', label: 'Reference', render: (r) => r.reference || <Typography variant="caption" color="text.disabled">—</Typography> },
            { key: 'in', label: 'In', align: 'right', render: (r) => (r.direction === 'IN' ? <Typography fontSize="inherit" fontWeight={800} color="success.main">+{fmt(r.amount)}</Typography> : '') },
            { key: 'out', label: 'Out', align: 'right', render: (r) => (r.direction === 'OUT' ? <Typography fontSize="inherit" fontWeight={800} color="error.main">−{fmt(r.amount)}</Typography> : '') },
            {
              key: 'reconciled',
              label: 'Matched',
              render: (r) => (r.reconciled
                ? <Stack direction="row" spacing={0.4} alignItems="center" sx={{ color: 'success.main' }}><CheckIcon sx={{ fontSize: 16 }} /><Typography variant="caption" fontWeight={700}>Reconciled</Typography></Stack>
                : <Typography variant="caption" fontWeight={700} color="warning.main">Open</Typography>),
            },
            {
              key: 'actions',
              label: '',
              align: 'right',
              render: (r) => (r.sourceType === 'MANUAL' && APPROVE.includes(role)
                ? <Button size="small" color="error" onClick={(e) => { e.stopPropagation(); setReversing(r); }} sx={{ textTransform: 'none', fontWeight: 700 }}>Reverse</Button>
                : null),
            },
          ]}
        />
      </Card>

      <FormDialog
        open={dialog === 'account'}
        title="New account"
        initial={{ kind: 'BANK', currency: 'TZS', openingBalance: 0, openingDate: isoDay() }}
        fields={[
          { name: 'name', label: 'Account name', required: true },
          { name: 'kind', label: 'Type', type: 'select', options: KIND_OPTIONS, required: true, xs: 6 },
          { name: 'currency', label: 'Currency', type: 'select', options: CURRENCY_OPTIONS, required: true, xs: 6 },
          { name: 'bankName', label: 'Bank / provider', xs: 6 },
          { name: 'accountNumber', label: 'Account number', xs: 6 },
          { name: 'openingBalance', label: 'Opening balance', type: 'number', xs: 6 },
          { name: 'openingDate', label: 'Opening date', type: 'date', xs: 6 },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={async (v) => { await api.post('/finance/accounts', v, { _silent: true }); toast.success('Account added'); refreshAll(); }}
      />
      <FormDialog
        open={dialog === 'txn'}
        title="Record a cash or bank movement"
        intro="Only for money that did not come through an invoice, a supplier bill or an expense (e.g. bank charges, interest, owner contributions)."
        initial={{ accountId: accountId || '', direction: 'OUT', txnDate: isoDay() }}
        fields={[
          { name: 'accountId', label: 'Account', type: 'select', options: accountOptions, required: true },
          { name: 'direction', label: 'Direction', type: 'select', options: [{ value: 'IN', label: 'Money in' }, { value: 'OUT', label: 'Money out' }], required: true, xs: 6 },
          { name: 'amount', label: 'Amount', type: 'number', required: true, xs: 6 },
          { name: 'txnDate', label: 'Date', type: 'date', required: true, xs: 6 },
          { name: 'reference', label: 'Reference', xs: 6 },
          { name: 'description', label: 'Description', required: true },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={async (v) => { await api.post('/finance/cash', v, { _silent: true }); toast.success('Movement recorded'); refreshAll(); }}
      />
      <FormDialog
        open={dialog === 'transfer'}
        title="Transfer between accounts"
        initial={{ txnDate: isoDay(), fromAccountId: accountId || '' }}
        fields={[
          { name: 'fromAccountId', label: 'From', type: 'select', options: accountOptions, required: true, xs: 6 },
          { name: 'toAccountId', label: 'To', type: 'select', options: accountOptions, required: true, xs: 6 },
          { name: 'amount', label: 'Amount', type: 'number', required: true, xs: 6 },
          { name: 'txnDate', label: 'Date', type: 'date', required: true, xs: 6 },
          { name: 'reference', label: 'Reference', xs: 6 },
          { name: 'description', label: 'Memo', xs: 6 },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={async (v) => { await api.post('/finance/cash/transfer', v, { _silent: true }); toast.success('Transfer recorded'); refreshAll(); }}
      />
      <ReasonDialog open={!!reversing} title="Reverse movement" confirmLabel="Reverse" onClose={() => setReversing(null)} onConfirm={(reason) => api.post(`/finance/cash/${reversing.id}/reverse`, { reason }, { _silent: true }).then(refreshAll)} />
    </Deck>
  );
}

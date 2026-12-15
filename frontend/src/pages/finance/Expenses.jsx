/*
 * Finance → Expenses: general, compliance and office expenses that no
 * operational module records (submit → verify → approve), plus the
 * operational feed — every fuel, trip, driver, fine and workshop cost read
 * from its own module, so Finance never re-enters them.
 */
import { ViewCurrencySelect } from './fxRates.jsx';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Grid, IconButton, InputAdornment, LinearProgress, MenuItem, Stack, TextField, Tooltip, Typography, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddRounded';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import ExpenseIcon from '@mui/icons-material/ReceiptLongOutlined';
import SpendIcon from '@mui/icons-material/LayersOutlined';
import OpsIcon from '@mui/icons-material/LocalShippingOutlined';
import OfficeIcon from '@mui/icons-material/BusinessCenterOutlined';
import VerifyIcon from '@mui/icons-material/FactCheckOutlined';
import ApprovalIcon from '@mui/icons-material/PendingActionsOutlined';
import DocIcon from '@mui/icons-material/AttachFileRounded';
import NoDocIcon from '@mui/icons-material/FilePresentOutlined';
import TrendIcon from '@mui/icons-material/BarChartRounded';
import PieIcon from '@mui/icons-material/DonutLargeOutlined';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import FeedIcon from '@mui/icons-material/DynamicFeedOutlined';
import SearchIcon from '@mui/icons-material/SearchRounded';
import CategoryIcon from '@mui/icons-material/CategoryOutlined';
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis,
} from 'recharts';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import {
  COST_GROUP_OPTIONS, COST_GROUPS, CURRENCY_OPTIONS, FormDialog, ReasonDialog, StatusChip, compact, downloadExport, fmt, fmtDate, isoDay, useFinanceAction, usePeriod,
} from './_ui.jsx';
import {
  CountPills, DateField, Delta, GROUP_COLOUR, KpiCard, ModernTable, PageHeader, Panel, PresetPills, SegmentTabs, actionButtonSx, cardSx, iconButtonSx, pageFieldSx, pctChange,
} from './modernUi.jsx';

const RECORD = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY'];
const VERIFY = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'TREASURY', 'GCFO'];
const APPROVE = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO', 'GCEO'];
const SOURCES = { FUEL: 'Fuel issued', DRIVER_EARNING: 'Driver mileage', TRIP_EXPENSE: 'Trip expense', FINE: 'Fine', WORKSHOP_JOB: 'Workshop job', FIN_EXPENSE: 'Finance expense', SUPPLIER_BILL: 'Supplier bill', DEPOT_LOSS: 'Depot loss' };
const SOURCE_COLOUR = { FUEL: '#8b5cf6', DRIVER_EARNING: '#3b82f6', TRIP_EXPENSE: '#14b8a6', FINE: '#ef4444', WORKSHOP_JOB: '#eab308', FIN_EXPENSE: '#f97316', SUPPLIER_BILL: '#64748b', DEPOT_LOSS: '#a855f7' };
const STATUS_VIEWS = [
  ['PENDING', 'Awaiting action', 'warning'],
  ['SUBMITTED', 'To verify', 'info'],
  ['VERIFIED', 'To approve', 'warning'],
  ['APPROVED', 'Approved', 'success'],
  ['REJECTED', 'Rejected', 'error'],
  ['REVERSED', 'Reversed', 'primary'],
  ['all', 'All in period', 'primary'],
];
const PENDING = ['SUBMITTED', 'VERIFIED'];

function Tag({ color, children }) {
  return <Box component="span" sx={{ px: 0.9, py: 0.25, borderRadius: '6px', fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', color, bgcolor: alpha(color, 0.12) }}>{children}</Box>;
}

function GroupLabel({ group }) {
  return (
    <Stack direction="row" spacing={0.75} alignItems="center">
      <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: GROUP_COLOUR[group] || '#94a3b8', flexShrink: 0 }} />
      <span>{COST_GROUPS[group] || group}</span>
    </Stack>
  );
}

export default function Expenses() {
  const { toast } = useToast();
  const { user } = useAuth();
  const theme = useTheme();
  const role = user?.role;
  const [search] = useSearchParams();
  const expenseId = search.get('expense');
  const [tab, setTab] = useState('company');
  const [view, setView] = useState(expenseId ? 'all' : 'PENDING');
  const [q, setQ] = useState('');
  const [source, setSource] = useState('all');
  const [group, setGroup] = useState('');
  const [creating, setCreating] = useState(false);
  const [rejecting, setRejecting] = useState(null);
  const [reversing, setReversing] = useState(null);
  const { period, setPeriod, params } = usePeriod('month');
  const summary = useApiData('/finance/expenses/summary', { params });
  // Expenses awaiting action are shown whenever submitted; the rest follow the period.
  const expenseParams = expenseId ? { id: expenseId } : { from: params.from, to: params.to };
  const expenses = useApiData('/finance/expenses', { params: ['PENDING', 'SUBMITTED', 'VERIFIED'].includes(view) ? { ...expenseParams, status: 'PENDING', from: undefined, to: undefined } : expenseParams });
  const feed = useApiData('/finance/expenses/feed', { params: { ...params, ...(group ? { group } : {}) }, enabled: tab === 'feed' });
  const lookups = useApiData('/finance/lookups');
  const accounts = useApiData('/finance/accounts');
  const refreshAll = () => { expenses.refresh(); summary.refresh(); if (tab === 'feed') feed.refresh(); };
  const act = useFinanceAction(refreshAll);
  const s = summary.data;
  const c = s?.currency;
  const t = s?.totals || {};
  const pv = s?.previous || {};

  const rows = expenses.data || [];
  const needle = q.trim().toLowerCase();
  const matches = (r) => !needle || `${r.number} ${r.description} ${r.payee || ''} ${r.subcategory || ''}`.toLowerCase().includes(needle);
  const inView = (r, v) => (v === 'all' ? true : v === 'PENDING' ? PENDING.includes(r.status) : r.status === v);
  const shown = rows.filter((r) => inView(r, view) && matches(r));
  const pendingView = ['PENDING', 'SUBMITTED', 'VERIFIED'].includes(view);
  const views = STATUS_VIEWS.map(([k, label, tone]) => {
    let n = null;
    if (k === 'PENDING') n = (t.awaitingVerification || 0) + (t.awaitingApproval || 0);
    else if (k === 'SUBMITTED') n = t.awaitingVerification;
    else if (k === 'VERIFIED') n = t.awaitingApproval;
    else if (!pendingView) n = rows.filter((r) => inView(r, k)).length;
    return [k, label, tone, n];
  });

  const feedRows = feed.data?.rows || [];
  const feedShown = feedRows.filter((r) => (source === 'all' || r.source === source) && (!needle || `${r.label || ''} ${r.vehicle || ''} ${r.groupLabel}`.toLowerCase().includes(needle)));
  const sourceViews = [['all', 'All sources', 'primary', feedRows.length], ...Object.keys(SOURCES).filter((k) => feedRows.some((r) => r.source === k)).map((k) => [k, SOURCES[k], 'primary', feedRows.filter((r) => r.source === k).length])];

  const groups = (s?.byGroup || []).filter((g) => g.amount > 0);
  const topGroups = groups.slice(0, 6).map((g) => g.group);
  const points = (s?.series?.points || []).map((p) => {
    const other = Object.entries(p).filter(([k]) => !['bucket', 'total', ...topGroups].includes(k)).reduce((x, [, v]) => x + v, 0);
    return { ...p, REST: other };
  });
  const hasRest = points.some((p) => p.REST > 0);
  const tickLabel = (b) => (s?.series?.granularity === 'DAY' ? new Date(`${b}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short' }) : b);
  const trucks = s?.topTrucks || [];
  const truckMax = Math.max(1, ...trucks.map((x) => x.amount));
  const TABS = [['company', 'Company expenses', OfficeIcon], ['feed', 'Operational feed', FeedIcon]];

  return (
    <Deck label="Expenses" loading={summary.loading && !summary.data}>
      <PageHeader
        icon={ExpenseIcon}
        title="Expenses"
        subtitle="Company expenses with approval, and every operational cost from Fleet, Fuel and Workshop."
        actions={(
          <>
            <Tooltip title="Refresh"><IconButton onClick={refreshAll} disabled={expenses.refreshing || summary.refreshing} sx={iconButtonSx}><RefreshIcon /></IconButton></Tooltip>
            <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => downloadExport('expenses', params, toast)} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>Expense report</Button>
            {RECORD.includes(role) && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)} sx={actionButtonSx}>New expense</Button>}
          </>
        )}
      />

      {/* Period, currency */}
      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.5} alignItems={{ lg: 'center' }} sx={{ mb: 2.5 }} useFlexGap flexWrap="wrap">
        <PresetPills period={period} setPeriod={setPeriod} />
        <DateField label="From" value={period.from} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, from: v }))} />
        <DateField label="To" value={period.to} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, to: v }))} />
        <ViewCurrencySelect emptyLabel={c || 'Company'} label="Currency" value={period.currency} onChange={(e) => setPeriod((x) => ({ ...x, currency: e.target.value }))} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ ...pageFieldSx, minWidth: 140 }} />
      </Stack>

      {summary.error && <Alert severity="error" sx={{ mb: 2 }}>{summary.error}</Alert>}

      {/* KPIs */}
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {[
          { icon: SpendIcon, color: theme.palette.error.main, label: `Total spend (${c || ''})`, value: compact(t.total), foot: <Delta value={pctChange(t.total, pv.total)} goodWhenUp={false} suffix="vs last period" /> },
          { icon: OpsIcon, color: '#8b5cf6', label: 'Operational costs', value: compact(t.operational), foot: <Typography variant="caption" color="text.secondary">{t.total ? `${((t.operational / t.total) * 100).toFixed(0)}% · ${fmt(t.trucks)} trucks` : 'fuel, trips, workshop, fines'}</Typography> },
          { icon: OfficeIcon, color: '#f97316', label: 'Company expenses', value: compact(t.company), foot: <Delta value={pctChange(t.company, pv.company)} goodWhenUp={false} suffix="approved" /> },
          { icon: VerifyIcon, color: theme.palette.info.main, label: 'To verify', value: fmt(t.awaitingVerification), foot: <Typography variant="caption" color="text.secondary">{t.awaitingVerification ? `${compact(t.awaitingVerificationValue)} ${c || ''}` : 'nothing waiting'}</Typography> },
          { icon: ApprovalIcon, color: theme.palette.warning.main, label: 'To approve', value: fmt(t.awaitingApproval), foot: <Typography variant="caption" color="text.secondary">{t.awaitingApproval ? `${compact(t.awaitingApprovalValue)} ${c || ''}` : 'nothing waiting'}</Typography> },
          { icon: NoDocIcon, color: '#ec4899', label: 'Without a document', value: fmt(t.withoutDocument), foot: <Typography variant="caption" fontWeight={700} color={t.withoutDocument ? 'warning.main' : 'success.main'}>{t.withoutDocument ? 'pending, no receipt attached' : 'all documented'}</Typography> },
        ].map((k) => <Grid item xs={6} sm={4} lg={2} key={k.label}><KpiCard {...k} /></Grid>)}
      </Grid>

      {/* Charts */}
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid item xs={12} lg={7}>
          <Panel icon={TrendIcon} title="Spending Over Time" hint={`${fmt(t.lines)} cost lines`}>
            <Box sx={{ height: 260 }}>
              <ResponsiveContainer>
                <BarChart data={points} margin={{ left: 0, right: 8, top: 8 }}>
                  <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
                  <XAxis dataKey="bucket" tickFormatter={tickLabel} tick={{ fontSize: 12 }} tickLine={false} axisLine={false} minTickGap={24} />
                  <YAxis tickFormatter={compact} tick={{ fontSize: 12 }} width={48} tickLine={false} axisLine={false} />
                  <ChartTooltip formatter={(v, name) => [`${c} ${fmt(v)}`, name]} labelFormatter={tickLabel} />
                  <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                  {topGroups.map((g, i) => <Bar key={g} dataKey={g} name={(COST_GROUPS[g] || g).split(' (')[0]} stackId="s" fill={GROUP_COLOUR[g] || '#94a3b8'} maxBarSize={22} radius={i === topGroups.length - 1 && !hasRest ? [4, 4, 0, 0] : 0} />)}
                  {hasRest && <Bar dataKey="REST" name="Other" stackId="s" fill="#cbd5e1" maxBarSize={22} radius={[4, 4, 0, 0]} />}
                </BarChart>
              </ResponsiveContainer>
            </Box>
          </Panel>
        </Grid>
        <Grid item xs={12} lg={5}>
          <Panel icon={PieIcon} title="Spend by Category" hint={`${c || ''} ${compact(t.total)}`}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
              <Box sx={{ width: 160, height: 160, flexShrink: 0, position: 'relative' }}>
                <ResponsiveContainer>
                  <PieChart>
                    <Pie data={groups} dataKey="amount" nameKey="label" innerRadius={50} outerRadius={76} paddingAngle={groups.length > 1 ? 2 : 0} stroke="none">
                      {groups.map((g) => <Cell key={g.group} fill={GROUP_COLOUR[g.group] || '#94a3b8'} />)}
                    </Pie>
                    <ChartTooltip formatter={(v) => `${c} ${fmt(v)}`} />
                  </PieChart>
                </ResponsiveContainer>
                <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none', textAlign: 'center' }}>
                  <Box>
                    <Typography sx={{ fontWeight: 850, fontSize: 17 }}>{compact(t.total)}</Typography>
                    <Typography variant="caption" color="text.secondary">spent</Typography>
                  </Box>
                </Box>
              </Box>
              <Stack spacing={0.9} sx={{ flex: 1, width: '100%', minWidth: 0 }}>
                {!groups.length && <Typography variant="body2" color="text.secondary">No costs in this period.</Typography>}
                {groups.slice(0, 7).map((g) => (
                  <Stack key={g.group} direction="row" alignItems="center" spacing={1}>
                    <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: GROUP_COLOUR[g.group] || '#94a3b8', flexShrink: 0 }} />
                    <Typography variant="body2" noWrap sx={{ flex: 1, minWidth: 0 }} title={g.label}>{g.label.split(' (')[0]}</Typography>
                    <Typography variant="body2" fontWeight={800} sx={{ fontVariantNumeric: 'tabular-nums' }}>{compact(g.amount)}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ width: 34, textAlign: 'right' }}>{t.total ? `${((g.amount / t.total) * 100).toFixed(0)}%` : ''}</Typography>
                  </Stack>
                ))}
              </Stack>
            </Stack>
            {trucks.length > 0 && (
              <Box sx={{ mt: 2, pt: 1.75, borderTop: '1px solid', borderColor: 'divider' }}>
                <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 1 }}>
                  <TruckIcon sx={{ fontSize: 18, color: 'text.secondary' }} />
                  <Typography variant="body2" fontWeight={800}>Trucks costing most</Typography>
                </Stack>
                <Stack spacing={0.75}>
                  {trucks.map((x) => (
                    <Stack key={x.vehicleId} direction="row" spacing={1} alignItems="center">
                      <Typography variant="body2" sx={{ width: 92, flexShrink: 0 }} noWrap>{x.vehicle}</Typography>
                      <LinearProgress variant="determinate" value={(x.amount / truckMax) * 100} sx={{ flex: 1, height: 6, borderRadius: '6px' }} />
                      <Typography variant="caption" fontWeight={800} sx={{ minWidth: 56, textAlign: 'right' }}>{compact(x.amount)}</Typography>
                    </Stack>
                  ))}
                </Stack>
              </Box>
            )}
          </Panel>
        </Grid>
      </Grid>

      <SegmentTabs tabs={TABS} value={tab} onChange={(v) => { setTab(v); setQ(''); }} />

      {tab === 'company' && (
        <Card sx={{ ...cardSx, p: 2.25 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
            <Box sx={{ flex: 1 }}><CountPills items={views} value={view} onChange={setView} /></Box>
            <TextField
              size="small" placeholder="Search ref, description or payee" value={q} onChange={(e) => setQ(e.target.value)} sx={{ ...pageFieldSx, minWidth: 240 }}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" sx={{ color: 'text.secondary' }} /></InputAdornment> }}
            />
          </Stack>
          {pendingView && <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>Showing every expense still waiting, whenever it was submitted.</Typography>}
          <ModernTable
            loading={expenses.loading}
            rows={shown}
            noun="expenses"
            empty={pendingView ? 'Nothing waiting for verification or approval.' : 'No company expenses in this period.'}
            columns={[
              { key: 'number', label: 'Ref', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.number}</Typography> },
              { key: 'expenseDate', label: 'Date', render: (r) => fmtDate(r.expenseDate) },
              { key: 'category', label: 'Category', render: (r) => <GroupLabel group={r.category} /> },
              {
                key: 'description',
                label: 'Description',
                render: (r) => (
                  <Box sx={{ maxWidth: 300, whiteSpace: 'normal' }}>
                    <Typography fontSize="inherit">{r.description}</Typography>
                    {r.subcategory && <Typography variant="caption" color="text.secondary" display="block">{r.subcategory}{r.department ? ` · ${r.department}` : ''}</Typography>}
                    {(r.rejectionReason || r.reversalReason) && <Typography variant="caption" color="error.main" display="block">{r.rejectionReason || r.reversalReason}</Typography>}
                  </Box>
                ),
              },
              { key: 'payee', label: 'Payee', render: (r) => r.payee || <Typography variant="caption" color="text.disabled">—</Typography> },
              {
                key: 'doc',
                label: 'Document',
                render: (r) => (r.documentKey
                  ? <Stack direction="row" spacing={0.4} alignItems="center" sx={{ color: 'success.main' }}><DocIcon sx={{ fontSize: 16 }} /><Typography variant="caption" fontWeight={700}>Attached</Typography></Stack>
                  : <Typography variant="caption" fontWeight={700} color={PENDING.includes(r.status) ? 'warning.main' : 'text.disabled'}>Missing</Typography>),
              },
              { key: 'status', label: 'Status', render: (r) => <StatusChip status={r.status} /> },
              { key: 'amount', label: 'Amount', align: 'right', render: (r) => <Typography fontSize="inherit" fontWeight={800}>{r.currency} {fmt(r.amount)}</Typography> },
              {
                key: 'actions',
                label: '',
                align: 'right',
                render: (r) => (
                  <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                    {r.status === 'SUBMITTED' && VERIFY.includes(role) && r.createdById !== user?.id && <Button size="small" variant="outlined" sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700 }} onClick={() => act(`/finance/expenses/${r.id}/verify`, {}, 'Expense verified')}>Verify</Button>}
                    {r.status === 'VERIFIED' && APPROVE.includes(role) && r.createdById !== user?.id && <Button size="small" variant="contained" sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, boxShadow: 'none' }} onClick={() => act(`/finance/expenses/${r.id}/approve`, {}, 'Expense approved')}>Approve</Button>}
                    {PENDING.includes(r.status) && r.createdById === user?.id && <Tooltip title="Someone else must verify and approve your own expense"><Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>Your submission</Typography></Tooltip>}
                    {PENDING.includes(r.status) && APPROVE.includes(role) && <Button size="small" color="error" sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700 }} onClick={() => setRejecting(r)}>Reject</Button>}
                    {r.status === 'APPROVED' && APPROVE.includes(role) && <Button size="small" color="error" sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700 }} onClick={() => setReversing(r)}>Reverse</Button>}
                  </Stack>
                ),
              },
            ]}
          />
        </Card>
      )}

      {tab === 'feed' && (
        <Card sx={{ ...cardSx, p: 2.25 }}>
          <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5 }}>
            <FeedIcon sx={{ color: 'primary.main' }} />
            <Box sx={{ flex: 1 }}>
              <Typography fontWeight={850} sx={{ fontSize: 16 }}>All operational costs ({feed.data?.currency || c || ''})</Typography>
              <Typography variant="caption" color="text.secondary">Read from Fleet, Fuel and Workshop as they are recorded. Nothing here is re-entered by Finance.</Typography>
            </Box>
          </Stack>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
            <Box sx={{ flex: 1 }}><CountPills items={sourceViews} value={source} onChange={setSource} /></Box>
            <TextField
              select size="small" label="Category" value={group} onChange={(e) => setGroup(e.target.value)} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ ...pageFieldSx, minWidth: 210 }}
              InputProps={{ startAdornment: <InputAdornment position="start"><CategoryIcon fontSize="small" sx={{ color: 'text.secondary' }} /></InputAdornment> }}
            >
              <MenuItem value="">All categories</MenuItem>
              {COST_GROUP_OPTIONS.map((g) => <MenuItem key={g.value} value={g.value}>{g.label}</MenuItem>)}
            </TextField>
            <TextField
              size="small" placeholder="Search detail or truck" value={q} onChange={(e) => setQ(e.target.value)} sx={{ ...pageFieldSx, minWidth: 220 }}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" sx={{ color: 'text.secondary' }} /></InputAdornment> }}
            />
          </Stack>
          <ModernTable
            loading={feed.loading}
            rowKey="sourceId"
            rows={feedShown}
            noun="costs"
            empty="No operational costs in this period."
            columns={[
              { key: 'date', label: 'Date', render: (r) => fmtDate(r.date) },
              { key: 'source', label: 'From', render: (r) => <Tag color={SOURCE_COLOUR[r.source] || '#94a3b8'}>{SOURCES[r.source] || r.source}</Tag> },
              { key: 'groupLabel', label: 'Category', render: (r) => <GroupLabel group={r.group} /> },
              { key: 'label', label: 'Detail', render: (r) => <Typography fontSize="inherit" noWrap sx={{ maxWidth: 280 }} title={r.label || ''}>{r.label || '—'}</Typography> },
              { key: 'vehicle', label: 'Truck', render: (r) => r.vehicle || <Typography variant="caption" color="text.disabled">—</Typography> },
              { key: 'amount', label: 'Amount', align: 'right', render: (r) => `${r.currency} ${fmt(r.amount)}` },
              { key: 'value', label: feed.data?.currency || 'Value', align: 'right', render: (r) => <Typography fontSize="inherit" fontWeight={800}>{r.value == null ? '—' : fmt(r.value)}</Typography> },
            ]}
          />
        </Card>
      )}

      <FormDialog
        open={creating}
        title="New company expense"
        intro="For costs no other module records: insurance, licences, permits, office and communication costs. Fuel, trip expenses and workshop jobs flow in automatically."
        initial={{ expenseDate: isoDay(), currency: 'TZS', category: 'COMPLIANCE' }}
        fields={[
          { name: 'category', label: 'Category', type: 'select', options: COST_GROUP_OPTIONS, required: true, xs: 6 },
          { name: 'subcategory', label: 'Type (e.g. insurance, road licence)', xs: 6 },
          { name: 'description', label: 'Description', required: true },
          { name: 'amount', label: 'Amount', type: 'number', required: true, xs: 4 },
          { name: 'currency', label: 'Currency', type: 'select', options: CURRENCY_OPTIONS, required: true, xs: 3 },
          { name: 'expenseDate', label: 'Date', type: 'date', required: true, xs: 5 },
          { name: 'payee', label: 'Paid to', xs: 6 },
          { name: 'department', label: 'Department', xs: 6 },
          { name: 'vehicleId', label: 'Truck', type: 'select', options: (lookups.data?.vehicles || []).map((v) => ({ value: v.id, label: v.registrationNumber })), xs: 6 },
          { name: 'tripId', label: 'Trip', type: 'select', options: (lookups.data?.trips || []).map((x) => ({ value: x.id, label: x.number })), xs: 6 },
          { name: 'costCentreId', label: 'Cost centre', type: 'select', options: (lookups.data?.costCentres || []).map((x) => ({ value: x.id, label: x.code ? `${x.code} — ${x.name}` : x.name })), xs: 6 },
          { name: 'accountId', label: 'Paid from account', type: 'select', options: (accounts.data || []).map((a) => ({ value: a.id, label: `${a.name} (${a.currency})` })), xs: 6, help: 'Taken from the account when approved' },
        ]}
        submitLabel="Submit for approval"
        onClose={() => setCreating(false)}
        onSubmit={async (v) => { await api.post('/finance/expenses', v, { _silent: true }); toast.success('Expense submitted'); refreshAll(); }}
      />
      <ReasonDialog open={!!rejecting} title={`Reject ${rejecting?.number || ''}`} confirmLabel="Reject" onClose={() => setRejecting(null)} onConfirm={(reason) => api.post(`/finance/expenses/${rejecting.id}/reject`, { reason }, { _silent: true }).then(refreshAll)} />
      <ReasonDialog open={!!reversing} title={`Reverse ${reversing?.number || ''}`} confirmLabel="Reverse" onClose={() => setReversing(null)} onConfirm={(reason) => api.post(`/finance/expenses/${reversing.id}/reverse`, { reason }, { _silent: true }).then(refreshAll)} />
    </Deck>
  );
}

/**
 * Finance → All Transactions (View All from the dashboard's Recent Financial
 * Transactions): every cost, trip revenue, customer payment and supplier
 * payment in the period, newest first, with money in and out.
 */
import { useMemo, useState } from 'react';
import { Alert, Box, Button, Grid, IconButton, InputAdornment, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import HistoryIcon from '@mui/icons-material/HistoryRounded';
import InIcon from '@mui/icons-material/SouthWestRounded';
import OutIcon from '@mui/icons-material/NorthEastRounded';
import NetIcon from '@mui/icons-material/BalanceRounded';
import CountIcon from '@mui/icons-material/ReceiptLongOutlined';
import SearchIcon from '@mui/icons-material/SearchRounded';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import { useApiData } from '../../api/useApiData.js';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { KpiShimmer } from '../../components/common/Shimmer.jsx';
import { ViewCurrencySelect } from './fxRates.jsx';
import { fmt, usePeriod } from './_ui.jsx';
import { TXN_STATUS, TxnAmount, TxnStatus, txnDate } from './txnUi.jsx';
import {
  CountPills, DateField, FilterSelect, KpiCard, ModernTable, PageHeader, Panel, PresetPills, actionButtonSx, pageFieldSx,
} from './modernUi.jsx';

const TYPES = [
  ['ALL', 'All', 'primary'],
  ['COST', 'Costs', 'error'],
  ['REVENUE', 'Trip revenue', 'success'],
  ['RECEIPT', 'Customer payments', 'success'],
  ['PAYMENT', 'Supplier payments', 'warning'],
];

const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function downloadCsv(rows, currency, period) {
  const head = ['Date', 'Description', 'Category', 'Type', `Amount (${currency})`, 'Original amount', 'Original currency', 'Status'];
  const lines = rows.map((r) => [
    new Date(r.date).toISOString(), r.description, r.category, r.type,
    r.amount == null ? '' : (r.direction === 'IN' ? r.amount : -r.amount),
    r.original?.amount ?? '', r.original?.currency ?? '', TXN_STATUS[r.status]?.label || r.status,
  ].map(csvCell).join(','));
  const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `transactions-${period.from}-to-${period.to}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function FinanceTransactions() {
  const navigate = useNavigate();
  const { period, setPeriod, params } = usePeriod('month');
  const [type, setType] = useState('ALL');
  const [q, setQ] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const options = useApiData('/finance/filters');
  const res = useApiData('/finance/transactions', { params: { ...params, ...(vehicleId ? { vehicleId } : {}) }, timeout: 90_000 });
  const data = res.data;
  const c = data?.currency || '';
  const all = data?.rows || [];
  const t = data?.totals;

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all
      .filter((r) => type === 'ALL' || r.type === type)
      .filter((r) => !needle || `${r.description} ${r.category} ${TXN_STATUS[r.status]?.label || ''}`.toLowerCase().includes(needle))
      .map((r) => ({ ...r, id: r.key }));
  }, [all, type, q]);

  return (
    <Deck label="All transactions">
      <PageHeader
        icon={HistoryIcon}
        title="All Transactions"
        subtitle="Every cost, trip revenue, customer payment and supplier payment in the period, newest first."
        actions={(
          <>
            <Tooltip title="Refresh"><IconButton onClick={() => res.refresh()} disabled={res.refreshing}><RefreshIcon /></IconButton></Tooltip>
            <Button variant="outlined" startIcon={<DownloadIcon />} disabled={!shown.length} onClick={() => downloadCsv(shown, c, period)} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>Export CSV</Button>
          </>
        )}
      />

      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.5} alignItems={{ lg: 'center' }} sx={{ mb: 2.5 }} useFlexGap flexWrap="wrap">
        <PresetPills period={period} setPeriod={setPeriod} />
        <DateField label="From" value={period.from} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, from: v }))} />
        <DateField label="To" value={period.to} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, to: v }))} />
        <ViewCurrencySelect emptyLabel={c || 'Company'} label="Currency" value={period.currency} onChange={(e) => setPeriod((x) => ({ ...x, currency: e.target.value }))} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ ...pageFieldSx, minWidth: 140 }} />
        <Box sx={{ minWidth: 220 }}>
          <FilterSelect icon={TruckIcon} label="Truck" allLabel="All trucks" value={vehicleId} onChange={setVehicleId} items={options.data?.vehicles || []} />
        </Box>
      </Stack>

      {res.error && <Alert severity="error" sx={{ mb: 2 }}>{res.error}</Alert>}

      {res.loading && !data ? <Box sx={{ mb: 2.5 }}><KpiShimmer n={4} /></Box> : (
        <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
          <Grid item xs={6} md={3}><KpiCard icon={InIcon} color="#16a34a" label={`Money in (${c})`} value={fmt(t?.in, 2)} foot={<Typography variant="caption" color="text.secondary">trip revenue and customer payments</Typography>} onClick={() => setType('REVENUE')} /></Grid>
          <Grid item xs={6} md={3}><KpiCard icon={OutIcon} color="#e11d48" label={`Money out (${c})`} value={fmt(t?.out, 2)} foot={<Typography variant="caption" color="text.secondary">costs and supplier payments</Typography>} onClick={() => setType('COST')} /></Grid>
          <Grid item xs={6} md={3}><KpiCard icon={NetIcon} color="#7c3aed" label={`Net (${c})`} value={fmt(t?.net, 2)} foot={<Typography variant="caption" color={(t?.net || 0) < 0 ? 'error.main' : 'text.secondary'}>{(t?.net || 0) < 0 ? 'more out than in' : 'in less out'}</Typography>} /></Grid>
          <Grid item xs={6} md={3}><KpiCard icon={CountIcon} color="#2563eb" label="Transactions" value={fmt(data?.count || 0)} foot={<Typography variant="caption" color="text.secondary">{t?.unconverted ? `${t.unconverted} in another currency, not in the totals` : 'in this period'}</Typography>} onClick={() => setType('ALL')} /></Grid>
        </Grid>
      )}

      <Panel
        icon={HistoryIcon}
        title="Transactions"
        action={(
          <TextField
            size="small" placeholder="Search description or category" value={q} onChange={(e) => setQ(e.target.value)}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
            sx={{ ...pageFieldSx, minWidth: { xs: '100%', sm: 280 } }}
            inputProps={{ 'aria-label': 'Search transactions' }}
          />
        )}
      >
        <Box sx={{ mb: 1.5 }}>
          <CountPills value={type} onChange={setType} items={TYPES.map(([k, label, tone]) => [k, label, tone, k === 'ALL' ? all.length : t?.byType?.[k] || 0])} />
        </Box>
        {data && data.count > all.length && (
          <Alert severity="info" sx={{ mb: 1.5 }}>Showing the latest {fmt(all.length)} of {fmt(data.count)}. Pick a shorter period to see the rest.</Alert>
        )}
        <ModernTable
          loading={res.loading} rows={shown} noun="transactions" defaultPageSize={25} pageSizes={[25, 50, 100]}
          empty={q || type !== 'ALL' ? 'No transactions match.' : 'No transactions in this period.'}
          onRowClick={(r) => r.link && navigate(r.link)}
          columns={[
            { key: 'date', label: 'Date & Time', render: (r) => <Box component="span" sx={{ whiteSpace: 'nowrap' }}>{txnDate(r.date)}</Box> },
            { key: 'description', label: 'Description', render: (r) => <Typography fontSize="inherit" fontWeight={600} sx={{ minWidth: 220 }}>{r.description}</Typography> },
            { key: 'category', label: 'Category', render: (r) => <Box component="span" sx={{ whiteSpace: 'nowrap' }}>{r.category}</Box> },
            { key: 'amount', label: `Amount (${c})`, align: 'right', render: (r) => <TxnAmount row={r} /> },
            { key: 'status', label: 'Status', align: 'center', render: (r) => <TxnStatus status={r.status} /> },
          ]}
        />
      </Panel>
    </Deck>
  );
}

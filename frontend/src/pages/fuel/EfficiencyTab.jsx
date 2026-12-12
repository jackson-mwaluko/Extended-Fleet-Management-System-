/*
 * Fuel efficiency per truck, driver or route: km, litres, L/100km, km/L and
 * the over-ratio (litres issued ÷ litres expected), worst first.
 */
import { useState } from 'react';
import {
  Alert, Card, Grid, Stack, Typography,
} from '@mui/material';
import GasIcon from '@mui/icons-material/LocalGasStationOutlined';
import RouteIcon from '@mui/icons-material/AltRouteRounded';
import RatioIcon from '@mui/icons-material/SpeedOutlined';
import LossIcon from '@mui/icons-material/TrendingDownRounded';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { isoDay } from '../finance/_ui.jsx';
import {
  DateField, KpiCard, ModernTable, SegmentTabs, cardSx,
} from '../finance/modernUi.jsx';
import {
  ExportButton, Ratio, fmt, litres, money,
} from './_fuelUi.jsx';
import { KpiShimmer } from '../../components/common/Shimmer.jsx';

const ninetyDaysAgo = () => isoDay(new Date(Date.now() - 90 * 864e5));

export default function EfficiencyTab() {
  const { toast } = useToast();
  const [groupBy, setGroupBy] = useState('vehicle');
  const [from, setFrom] = useState(ninetyDaysAgo());
  const [to, setTo] = useState(isoDay());
  const params = { groupBy, from, to };
  const { data, loading, error } = useApiData('/fleet/fuel-module/efficiency', { params });
  const t = data?.total;
  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
        <SegmentTabs value={groupBy} onChange={setGroupBy} tabs={[['vehicle', 'By truck'], ['driver', 'By driver'], ['route', 'By route']]} />
        <DateField label="From" value={from} onChange={setFrom} />
        <DateField label="To" value={to} onChange={setTo} />
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>{data?.basis}</Typography>
        <ExportButton kind="efficiency" params={params} toast={toast} />
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {loading && !t && <KpiShimmer n={4} />}
      {t && (
        <Grid container spacing={2}>
          <Grid item xs={6} md={3}><KpiCard icon={RouteIcon} color="#3b82f6" label="Trips · km" value={`${fmt(t.trips)} · ${fmt(t.km)}`} /></Grid>
          <Grid item xs={6} md={3}><KpiCard icon={GasIcon} color="#8b5cf6" label="Litres issued" value={litres(t.litres)} foot={<Typography variant="caption" color="text.secondary">{litres(t.expectedLitres)} expected</Typography>} /></Grid>
          <Grid item xs={6} md={3}><KpiCard icon={RatioIcon} color="#0ea5e9" label="Average" value={t.lPer100 == null ? '—' : `${fmt(t.lPer100, 1)} L/100km`} foot={<Typography variant="caption" color="text.secondary">{t.kmPerL == null ? '' : `${fmt(t.kmPerL, 2)} km/L`}</Typography>} /></Grid>
          <Grid item xs={6} md={3}><KpiCard icon={LossIcon} color="#f97316" label="Over-ratio" value={t.overRatio == null ? '—' : `${fmt(t.overRatio, 2)}×`} foot={<Typography variant="caption" color="text.secondary">{t.excessLitres == null ? '' : `${litres(t.excessLitres)} over expected`}</Typography>} /></Grid>
        </Grid>
      )}
      <Card sx={{ ...cardSx, p: { xs: 1.5, sm: 2 } }}>
        <ModernTable
          loading={loading}
          rows={data?.rows || []}
          rowKey="key"
          noun={groupBy === 'driver' ? 'drivers' : groupBy === 'route' ? 'routes' : 'trucks'}
          empty="No finished trips with fuel in this period."
          defaultPageSize={25}
          columns={[
            { key: 'label', label: groupBy === 'driver' ? 'Driver' : groupBy === 'route' ? 'Route' : 'Truck', render: (r) => <Typography fontWeight={800} fontSize="inherit">{r.label}</Typography> },
            { key: 'trips', label: 'Trips', align: 'right' },
            { key: 'km', label: 'Km', align: 'right', render: (r) => fmt(r.km) },
            { key: 'litres', label: 'Litres', align: 'right', render: (r) => fmt(r.litres) },
            { key: 'expectedLitres', label: 'Expected', align: 'right', render: (r) => (r.expectedLitres ? fmt(r.expectedLitres) : '—') },
            { key: 'lPer100', label: 'L/100km', align: 'right', render: (r) => (r.lPer100 == null ? '—' : fmt(r.lPer100, 1)) },
            { key: 'kmPerL', label: 'km/L', align: 'right', render: (r) => (r.kmPerL == null ? '—' : fmt(r.kmPerL, 2)) },
            { key: 'overRatio', label: 'Over-ratio', align: 'right', render: (r) => <Ratio value={r.overRatio} /> },
            { key: 'excessLitres', label: 'Excess', align: 'right', render: (r) => (r.excessLitres == null ? '—' : <Typography fontSize="inherit" color={r.excessLitres > 0 ? 'error.main' : 'success.main'} fontWeight={700}>{fmt(r.excessLitres)} L</Typography>) },
            ...(groupBy === 'driver' ? [{ key: 'loss', label: 'Loss cases', render: (r) => (r.loss ? `${r.loss.cases} (${r.loss.open} open) · ${money(r.loss.amount, r.loss.currency)} · ${money(r.loss.recovered)} recovered` : '—') }] : []),
          ]}
        />
      </Card>
    </Stack>
  );
}

/*
 * A trip's estimate: what it was expected to cost and earn when it was
 * created (truck, route, client, fuel, standard charges, history,
 * contingencies, sub-routes), next to the actual figures, with recalibrate.
 * Shown inside the trip dialog.
 */
import {
  Alert, Box, Button, Card, Grid, LinearProgress, Stack, Tooltip, Typography, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import RecalcIcon from '@mui/icons-material/AutorenewRounded';
import SaveIcon from '@mui/icons-material/SaveOutlined';
import RevenueIcon from '@mui/icons-material/PaymentsOutlined';
import CostIcon from '@mui/icons-material/LayersOutlined';
import ProfitIcon from '@mui/icons-material/TrendingUpRounded';
import ActualIcon from '@mui/icons-material/ReceiptLongOutlined';
import GasIcon from '@mui/icons-material/LocalGasStationOutlined';
import PriceIcon from '@mui/icons-material/SellOutlined';
import TankIcon from '@mui/icons-material/PropaneTankOutlined';
import LoadIcon from '@mui/icons-material/ScaleOutlined';
import HistoryIcon from '@mui/icons-material/HistoryRounded';
import EditIcon from '@mui/icons-material/EditNoteRounded';
import RouteIcon from '@mui/icons-material/AltRouteRounded';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import CalcIcon from '@mui/icons-material/CalculateOutlined';
import InfoIcon from '@mui/icons-material/FactCheckOutlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import {
  compact, errorText, fmt, fmtDate, perKm,
} from './_ui.jsx';
import { KpiCard, ModernTable, cardSx } from './modernUi.jsx';
import { DetailShimmer } from '../../components/common/Shimmer.jsx';

const MANAGE = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY', 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER'];
const SOURCE = {
  FUEL: ['Fuel', '#8b5cf6'],
  DRIVER_RATE: ['Driver', '#3b82f6'],
  ROUTE_TEMPLATE: ['Route charge', '#22c55e'],
  HISTORY: ['From past trips', '#f97316'],
  CONTINGENCY: ['Contingency', '#ef4444'],
  MANUAL: ['Trip plan', '#64748b'],
};
const sourceOf = (s) => SOURCE[s] || [String(s || 'Other').replace(/_/g, ' ').toLowerCase(), '#94a3b8'];
const lineValue = (r) => Number(r.value ?? r.amount ?? 0);

function Basis({ icon: Icon, title, children }) {
  return (
    <Stack direction="row" spacing={1.25} alignItems="flex-start" sx={{ py: 1 }}>
      <Box sx={{ width: 30, height: 30, borderRadius: '8px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), flexShrink: 0 }}><Icon sx={{ fontSize: 17 }} /></Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="caption" color="text.secondary" fontWeight={700} display="block">{title}</Typography>
        <Typography variant="body2">{children}</Typography>
      </Box>
    </Stack>
  );
}

export default function TripEstimate({ tripId, actual, onChanged }) {
  const { toast } = useToast();
  const { user } = useAuth();
  const theme = useTheme();
  const { data, loading, refresh } = useApiData(`/finance/trips/${tripId}/estimate`);
  const saved = data?.saved;
  const preview = data?.preview;
  const shown = saved || preview;
  const inputs = shown?.inputs || {};
  const recalibrate = async () => {
    try {
      await api.post(`/finance/trips/${tripId}/calibrate`, {}, { _silent: true });
      toast.success('Trip recosted');
      refresh();
      onChanged?.();
    } catch (e) { toast.error(errorText(e, 'Could not recost the trip')); }
  };
  if (loading && !data) return <DetailShimmer />;
  if (!shown) return <Alert severity="info">No estimate yet.</Alert>;
  const changed = saved && preview && Math.abs(Number(saved.totalCost) - Number(preview.totalCost)) > 1;
  const c = shown.currency;
  const planCost = Number(shown.totalCost) || 0;
  const lines = (shown.lines || []).map((r, i) => ({ ...r, _k: `${r.source}-${r.label}-${i}`, _v: lineValue(r) }));
  const total = lines.reduce((x, r) => x + r._v, 0) || planCost || 1;
  const mix = Object.entries(lines.reduce((m, r) => ({ ...m, [r.source]: (m[r.source] || 0) + r._v }), {})).sort((a, b) => b[1] - a[1]);
  const over = actual ? actual.totalCost - planCost : 0;
  const usedPct = actual && planCost ? (actual.totalCost / planCost) * 100 : null;
  const canManage = MANAGE.includes(user?.role);

  return (
    <Box>
      {/* Status */}
      <Card sx={{ ...cardSx, p: 1.75, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
            <Box sx={{ width: 40, height: 40, borderRadius: '10px', display: 'grid', placeItems: 'center', color: saved ? 'primary.main' : 'warning.main', bgcolor: (t) => alpha(saved ? t.palette.primary.main : t.palette.warning.main, 0.12), flexShrink: 0 }}>
              <CalcIcon fontSize="small" />
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography fontWeight={850}>{saved ? `Costed ${fmtDate(saved.calibratedAt)} (version ${saved.version})` : 'Not saved yet: this is a preview'}</Typography>
              <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ color: 'text.secondary' }}>
                {inputs.truck && <Stack direction="row" spacing={0.4} alignItems="center"><TruckIcon sx={{ fontSize: 15 }} /><Typography variant="caption">{inputs.truck}</Typography></Stack>}
                {inputs.route && <Stack direction="row" spacing={0.4} alignItems="center"><RouteIcon sx={{ fontSize: 15 }} /><Typography variant="caption">{inputs.route}</Typography></Stack>}
                {inputs.operation && <Typography variant="caption" sx={{ textTransform: 'capitalize' }}>{inputs.operation.toLowerCase()}</Typography>}
                {shown.distanceKm ? <Typography variant="caption">{fmt(shown.distanceKm)} km</Typography> : null}
              </Stack>
            </Box>
          </Stack>
          {changed && (
            <Tooltip title="Rates, charges or history have changed since this trip was costed">
              <Box component="span" sx={{ px: 1.1, py: 0.5, borderRadius: '8px', fontSize: 13, fontWeight: 800, color: 'warning.dark', bgcolor: (t) => alpha(t.palette.warning.main, 0.15), whiteSpace: 'nowrap' }}>
                {`Now ${compact(preview.totalCost)} if recosted`}
              </Box>
            </Tooltip>
          )}
          {canManage && (
            <Button
              size="small" variant={changed || !saved ? 'contained' : 'outlined'} startIcon={saved ? <RecalcIcon /> : <SaveIcon />} onClick={recalibrate}
              sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 800, boxShadow: 'none', whiteSpace: 'nowrap' }}
            >
              {saved ? 'Recalibrate' : 'Save estimate'}
            </Button>
          )}
        </Stack>
      </Card>

      {/* Plan and actual */}
      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        {[
          { icon: RevenueIcon, color: theme.palette.primary.main, label: `Planned revenue (${c})`, value: shown.revenue != null ? compact(shown.revenue) : '—', foot: <Typography variant="caption" color="text.secondary">{shown.revenueSource ? String(shown.revenueSource).toLowerCase().replace(/_/g, ' ') : 'no rate'}</Typography> },
          { icon: CostIcon, color: '#8b5cf6', label: 'Planned cost', value: compact(planCost), foot: <Typography variant="caption" color="text.secondary">{`${perKm(planCost / (Number(shown.distanceKm) || NaN))}/km over ${fmt(shown.distanceKm)} km`}</Typography> },
          { icon: ProfitIcon, color: Number(shown.contribution) < 0 ? theme.palette.error.main : theme.palette.success.main, label: 'Planned contribution', value: shown.contribution != null ? compact(shown.contribution) : '—', foot: <Typography variant="caption" fontWeight={700} color={Number(shown.contribution) < 0 ? 'error.main' : 'success.main'}>{shown.marginPct != null ? `${Number(shown.marginPct)}% margin` : '—'}</Typography> },
          ...(actual ? [
            {
              icon: ActualIcon,
              color: over > 0 ? theme.palette.error.main : theme.palette.info.main,
              label: 'Actual cost so far',
              value: compact(actual.totalCost),
              foot: <Typography variant="caption" fontWeight={700} color={over > 0 ? 'error.main' : 'success.main'}>{`${over > 0 ? '+' : ''}${compact(over)} vs plan`}</Typography>,
            },
            { icon: ProfitIcon, color: Number(actual.contribution) < 0 ? theme.palette.error.main : '#14b8a6', label: 'Actual contribution', value: actual.contribution != null ? compact(actual.contribution) : '—', foot: <Typography variant="caption" color="text.secondary">{actual.contribution != null && shown.contribution != null ? `${actual.contribution - shown.contribution >= 0 ? '+' : ''}${compact(actual.contribution - shown.contribution)} vs plan` : 'no revenue yet'}</Typography> },
          ] : []),
        ].map((k) => <Grid item xs={12} sm={6} md={actual ? 2.4 : 4} key={k.label}><KpiCard {...k} /></Grid>)}
      </Grid>

      {usedPct != null && (
        <Box sx={{ mb: 2 }}>
          <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
            <Typography variant="caption" color="text.secondary" fontWeight={700}>Spent against the plan</Typography>
            <Typography variant="caption" fontWeight={800} color={usedPct > 100 ? 'error.main' : 'text.primary'}>{usedPct.toFixed(0)}%</Typography>
          </Stack>
          <LinearProgress variant="determinate" value={Math.min(100, usedPct)} color={usedPct > 100 ? 'error' : usedPct > 90 ? 'warning' : 'primary'} sx={{ height: 8, borderRadius: '6px' }} />
        </Box>
      )}

      {(shown.warnings || []).length > 0 && (
        <Stack spacing={0.5} sx={{ mb: 2, p: 1.25, px: 1.5, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.warning.main, 0.08), border: '1px solid', borderColor: (t) => alpha(t.palette.warning.main, 0.25) }}>
          {shown.warnings.map((w) => (
            <Stack key={w} direction="row" spacing={0.75} alignItems="flex-start">
              <WarnIcon sx={{ fontSize: 17, color: 'warning.main', mt: 0.15 }} />
              <Typography variant="body2">{w}</Typography>
            </Stack>
          ))}
        </Stack>
      )}

      <Grid container spacing={2}>
        <Grid item xs={12} md={8}>
          <Card sx={{ ...cardSx, p: 2.25, height: '100%', boxSizing: 'border-box' }}>
            <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5 }}>
              <CostIcon sx={{ color: 'primary.main' }} />
              <Typography fontWeight={850} sx={{ flex: 1, fontSize: 16 }}>How the trip was costed</Typography>
              <Typography variant="caption" color="text.secondary">{lines.length} items · {c} {fmt(planCost)}</Typography>
            </Stack>

            {/* Where the planned cost comes from */}
            <Box sx={{ display: 'flex', height: 12, borderRadius: '6px', overflow: 'hidden', mb: 1, bgcolor: (t) => alpha(t.palette.text.primary, 0.06) }}>
              {mix.map(([src, v]) => <Tooltip key={src} title={`${sourceOf(src)[0]}: ${c} ${fmt(v)}`}><Box sx={{ width: `${(v / total) * 100}%`, bgcolor: sourceOf(src)[1] }} /></Tooltip>)}
            </Box>
            <Stack direction="row" spacing={2} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
              {mix.map(([src, v]) => (
                <Stack key={src} direction="row" spacing={0.6} alignItems="center">
                  <Box sx={{ width: 9, height: 9, borderRadius: '3px', bgcolor: sourceOf(src)[1] }} />
                  <Typography variant="caption" color="text.secondary">{sourceOf(src)[0]}</Typography>
                  <Typography variant="caption" fontWeight={800}>{((v / total) * 100).toFixed(0)}%</Typography>
                </Stack>
              ))}
            </Stack>

            <ModernTable
              rowKey="_k"
              rows={lines}
              noun="items"
              dense
              defaultPageSize={25}
              empty="No cost lines."
              columns={[
                {
                  key: 'source',
                  label: 'From',
                  render: (r) => {
                    const [text, col] = sourceOf(r.source);
                    return <Box component="span" sx={{ px: 0.85, py: 0.25, borderRadius: '6px', fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', color: col, bgcolor: alpha(col, 0.12) }}>{text}</Box>;
                  },
                },
                {
                  key: 'label',
                  label: 'Item',
                  render: (r) => (
                    <Box sx={{ maxWidth: 300, whiteSpace: 'normal' }}>
                      <Typography fontSize="inherit" fontWeight={700}>{r.label}</Typography>
                      {r.location && <Typography variant="caption" color="text.secondary">{r.location}</Typography>}
                    </Box>
                  ),
                },
                {
                  key: 'calc',
                  label: 'Calculation',
                  render: (r) => (
                    <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'ui-monospace, monospace' }}>
                      {r.quantity != null && r.rate != null && r.basis !== 'AVERAGE' ? `${fmt(r.quantity, r.quantity % 1 ? 1 : 0)} × ${fmt(r.rate, r.rate % 1 ? 2 : 0)}` : r.basis === 'AVERAGE' ? 'average of past trips' : '—'}
                    </Typography>
                  ),
                },
                {
                  key: 'share',
                  label: 'Share',
                  render: (r) => (
                    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 90 }}>
                      <LinearProgress variant="determinate" value={(r._v / total) * 100} sx={{ flex: 1, height: 5, borderRadius: '5px', bgcolor: alpha(sourceOf(r.source)[1], 0.12), '& .MuiLinearProgress-bar': { bgcolor: sourceOf(r.source)[1] } }} />
                      <Typography variant="caption" color="text.secondary" sx={{ width: 30, textAlign: 'right' }}>{((r._v / total) * 100).toFixed(0)}%</Typography>
                    </Stack>
                  ),
                },
                { key: 'amount', label: 'Amount', align: 'right', render: (r) => <Typography fontSize="inherit" fontWeight={800} color={r._v < 0 ? 'error.main' : 'text.primary'}>{fmt(r._v)}</Typography> },
              ]}
            />
          </Card>
        </Grid>
        <Grid item xs={12} md={4}>
          <Card sx={{ ...cardSx, p: 2.25, height: '100%', boxSizing: 'border-box' }}>
            <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 0.5 }}>
              <InfoIcon sx={{ color: 'primary.main' }} />
              <Typography fontWeight={850} sx={{ fontSize: 16 }}>What it was based on</Typography>
            </Stack>
            <Stack divider={<Box sx={{ borderTop: '1px solid', borderColor: 'divider' }} />}>
              <Basis icon={GasIcon} title="Fuel consumption">{inputs.fuel?.rate ? `${inputs.fuel.rate} L/100km (${inputs.fuel.rateSource})` : 'no consumption rate'}</Basis>
              <Basis icon={PriceIcon} title="Fuel price">{inputs.fuel?.pricePerLitre ? `${fmt(inputs.fuel.pricePerLitre)} ${inputs.fuel.priceCurrency} (${inputs.fuel.priceSource})` : '—'}</Basis>
              <Basis icon={TankIcon} title="Fuel allocation">
                {inputs.fuelAllocation?.suggested ? `${fmt(inputs.fuelAllocation.suggested)} L with ${inputs.fuel?.reservePct}% reserve` : '—'}
                {inputs.fuelAllocation?.current != null ? ` (trip: ${fmt(inputs.fuelAllocation.current)} L)` : ''}
              </Basis>
              <Basis icon={LoadIcon} title="Load, days & borders">{inputs.tonnes ? `${fmt(inputs.tonnes, 1)} t` : '—'} · {inputs.days || '—'} days · {inputs.crossings ?? 0} crossings</Basis>
              <Basis icon={HistoryIcon} title="History">{inputs.history?.routeTrips ?? 0} trips on the route, {inputs.history?.truckTrips ?? 0} by the truck (last {inputs.history?.days ?? 180} days)</Basis>
              {inputs.manualLines > 0 && <Basis icon={EditIcon} title="Manual trip-plan lines">{inputs.manualLines} kept as entered</Basis>}
              {(inputs.subRoutes || []).length > 0 && (
                <Basis icon={RouteIcon} title="Sub-routes">{inputs.subRoutes.map((s) => `→ ${s.toPoint}${s.extraKm != null ? ` (${s.extraKm > 0 ? '+' : ''}${s.extraKm} km)` : ''}`).join(', ')}</Basis>
              )}
            </Stack>
          </Card>
        </Grid>
      </Grid>
    </Box>
  );
}

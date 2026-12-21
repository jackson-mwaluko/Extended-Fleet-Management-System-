/*
 * Finance → Route costs: the standard charges along each existing route
 * (toll gates, weighbridges, facilitation, border fees, parking, permits,
 * police, lashing, loading…) that cost every new trip the moment it is
 * created, next to what past trips on the route actually spent.
 */
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, Grid, IconButton, InputAdornment, LinearProgress, Stack, TextField, Tooltip, Typography, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddRounded';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import TollIcon from '@mui/icons-material/TollOutlined';
import RouteIcon from '@mui/icons-material/AltRouteRounded';
import ChargeIcon from '@mui/icons-material/ReceiptOutlined';
import TripIcon from '@mui/icons-material/LocalShippingOutlined';
import HistoryIcon from '@mui/icons-material/HistoryRounded';
import GapIcon from '@mui/icons-material/CompareArrowsRounded';
import CalcIcon from '@mui/icons-material/CalculateOutlined';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import SearchIcon from '@mui/icons-material/SearchRounded';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import {
  CURRENCY_OPTIONS, FormDialog, compact, errorText, fmt,
} from './_ui.jsx';
import {
  CountPills, FilterSelect, KpiCard, ModernTable, PageHeader, Panel, actionButtonSx, cardSx, iconButtonSx, pageFieldSx,
} from './modernUi.jsx';
import { ChartShimmer } from '../../components/common/Shimmer.jsx';

const MANAGE = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'TREASURY', 'OPERATIONS_MANAGER', 'TRANSPORT_MANAGER'];
export const BASIS_OPTIONS = [
  { value: 'PER_TRIP', label: 'Per trip' }, { value: 'PER_KM', label: 'Per km' }, { value: 'PER_TONNE', label: 'Per tonne' },
  { value: 'PER_DAY', label: 'Per day' }, { value: 'PER_CROSSING', label: 'Per border crossing' },
];
const BASIS = Object.fromEntries(BASIS_OPTIONS.map((b) => [b.value, b.label.toLowerCase()]));
const CODE_COLOUR = ['#3b82f6', '#22c55e', '#f97316', '#8b5cf6', '#ef4444', '#14b8a6', '#eab308', '#ec4899', '#64748b'];

function Tag({ color, children, title }) {
  const tag = <Box component="span" sx={{ px: 0.85, py: 0.2, borderRadius: '6px', fontSize: 11.5, fontWeight: 800, whiteSpace: 'nowrap', color, bgcolor: alpha(color, 0.12) }}>{children}</Box>;
  return title ? <Tooltip title={title}>{tag}</Tooltip> : tag;
}

/** Sum amounts per currency: "40K TZS + 12 USD". */
const byCurrency = (list) => {
  const m = {};
  for (const r of list) m[r.currency] = (m[r.currency] || 0) + Number(r.amount || 0);
  return Object.entries(m).filter(([, v]) => v > 0);
};

export default function RouteCosts() {
  const { toast } = useToast();
  const { user } = useAuth();
  const theme = useTheme();
  const canManage = MANAGE.includes(user?.role);
  // ?route=<id>: opened from a trip or a "route has no standard expenses" task.
  const [params] = useSearchParams();
  const [routeId, setRouteId] = useState(() => params.get('route') || '');
  const [editing, setEditing] = useState(null);
  const [code, setCode] = useState('all');
  const [q, setQ] = useState('');
  const [costing, setCosting] = useState(false);
  const options = useApiData('/finance/filters');
  const cats = useApiData('/finance/expense-categories');
  const charges = useApiData('/finance/route-charges', { params: { routeId: routeId || 'ALL_ROUTES', all: 'true' } });
  const suggest = useApiData('/finance/route-charges/suggest', { params: { routeId }, enabled: !!routeId });
  const categories = cats.data?.categories || [];
  const label = (c) => categories.find((x) => x.code === c)?.label || String(c).replace(/_/g, ' ').toLowerCase();
  const routes = options.data?.routes || [];
  const route = routes.find((r) => r.id === routeId);

  const save = async (v) => {
    const body = { ...v, routeId: v.scope === 'ALL' ? null : (v.routeId || routeId || null), amount: Number(v.amount) };
    if (v.id) await api.patch(`/finance/route-charges/${v.id}`, body, { _silent: true });
    else await api.post('/finance/route-charges', body, { _silent: true });
    toast.success('Standard charge saved. New trips on the route are costed with it.');
    charges.refresh();
    suggest.refresh();
  };
  const recalibrateAll = async () => {
    setCosting(true);
    try {
      const { data } = await api.post('/finance/calibrate-missing', {}, { _silent: true });
      toast.success(`${data.data.count} trip(s) costed`);
    } catch (e) { toast.error(errorText(e, 'Could not cost trips')); } finally { setCosting(false); }
  };

  const all = charges.data || [];
  const active = all.filter((r) => r.isActive !== false);
  const codes = [...new Set(all.map((r) => r.code))];
  const colourOf = (c) => CODE_COLOUR[Math.max(0, codes.indexOf(c)) % CODE_COLOUR.length];
  const needle = q.trim().toLowerCase();
  const shown = all
    .filter((r) => (code === 'all' || r.code === code) && (!needle || `${r.label} ${r.location || ''} ${label(r.code)} ${r.client || ''}`.toLowerCase().includes(needle)))
    .sort((a, b) => (a.sequence ?? 9999) - (b.sequence ?? 9999));
  const codeViews = [['all', 'All charges', 'primary', all.length], ...codes.map((c) => [c, label(c), 'primary', all.filter((r) => r.code === c).length])];
  // What every trip pays for certain: active, per-trip, not tied to one client.
  const fixed = byCurrency(active.filter((r) => r.basis === 'PER_TRIP' && !r.client && !r.clientId));
  const variable = active.filter((r) => r.basis !== 'PER_TRIP').length;
  const onRoute = active.filter((r) => r.routeId || r.route).length;

  const s = suggest.data;
  const history = (s?.rows || []).filter((r) => !['FUEL', 'DRIVER_ALLOWANCE'].includes(r.code));
  const actualPerTrip = history.reduce((x, r) => x + Number(r.perTrip || 0), 0);
  const standardPerTrip = history.reduce((x, r) => x + Number(r.standard || 0), 0);
  const missingStandard = history.filter((r) => r.standard == null && r.code !== 'FINE').length;
  const histMax = Math.max(1, ...history.map((r) => Math.max(Number(r.perTrip || 0), Number(r.standard || 0))));

  return (
    <Deck label="Route costs" loading={charges.loading && !charges.data}>
      <PageHeader
        icon={TollIcon}
        title="Route Costs"
        subtitle="Standard charges along each route. Every new trip is costed from them, its truck, client and the route’s history."
        actions={(
          <>
            <Tooltip title="Refresh"><IconButton onClick={() => { charges.refresh(); suggest.refresh(); }} disabled={charges.refreshing} sx={iconButtonSx}><RefreshIcon /></IconButton></Tooltip>
            {canManage && <Button variant="outlined" startIcon={<CalcIcon />} onClick={recalibrateAll} disabled={costing} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>{costing ? 'Costing…' : 'Cost trips without an estimate'}</Button>}
            {canManage && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing({ code: 'TOLL', basis: 'PER_TRIP', currency: 'TZS', scope: routeId ? 'ROUTE' : 'ALL', routeId })} sx={actionButtonSx}>Add charge</Button>}
          </>
        )}
      />

      {/* Route */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 1.5 }}>
        <Box sx={{ minWidth: { md: 340 } }}>
          <FilterSelect icon={RouteIcon} label="Route" allLabel="Charges for every route" value={routeId} items={routes} onChange={(v) => { setRouteId(v); setCode('all'); }} />
        </Box>
        {route && (
          <Typography variant="body2" color="text.secondary">
            Showing charges on <b>{route.label}</b> and those that apply to every route.
          </Typography>
        )}
      </Stack>
      <Stack direction="row" spacing={0.75} alignItems="flex-start" sx={{ mb: 2.5, color: 'text.secondary' }}>
        <InfoIcon sx={{ fontSize: 16, mt: 0.15 }} />
        <Typography variant="caption">Fuel and driver mileage are costed separately (fuel profiles / truck history and the route’s mileage rate). A client-specific charge replaces the route one; a manual line in a trip plan always wins.</Typography>
      </Stack>


      {/* KPIs */}
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {[
          { icon: ChargeIcon, color: theme.palette.primary.main, label: 'Active charges', value: fmt(active.length), foot: <Typography variant="caption" color="text.secondary">{routeId ? `${onRoute} on this route · ${active.length - onRoute} every route` : `${all.length - active.length} switched off`}</Typography> },
          { icon: TripIcon, color: '#8b5cf6', label: 'Fixed charges per trip', value: fixed.length ? fixed.map(([cc, v]) => `${compact(v)} ${cc}`).join(' + ') : '—', foot: <Typography variant="caption" color="text.secondary">{variable ? `+ ${variable} by km, tonne, day or crossing` : 'every trip pays these'}</Typography> },
          { icon: HistoryIcon, color: theme.palette.info.main, label: 'Trips actually spent', value: routeId && s ? compact(actualPerTrip) : '—', prefix: routeId && s ? s.currency : undefined, foot: <Typography variant="caption" color="text.secondary">{routeId ? (s ? `per trip · ${s.trips} trips, ${s.days} days` : 'loading…') : 'pick a route to compare'}</Typography> },
          {
            icon: GapIcon,
            color: missingStandard ? theme.palette.warning.main : theme.palette.success.main,
            label: 'Standards vs history',
            value: routeId && s ? `${actualPerTrip - standardPerTrip > 0 ? '+' : ''}${compact(actualPerTrip - standardPerTrip)}` : '—',
            foot: <Typography variant="caption" fontWeight={missingStandard ? 700 : 400} color={missingStandard ? 'warning.main' : 'text.secondary'}>{routeId ? (missingStandard ? `${missingStandard} costs without a standard` : 'every regular cost has a standard') : 'pick a route to compare'}</Typography>,
          },
        ].map((k) => <Grid item xs={12} sm={6} lg={3} key={k.label}><KpiCard {...k} /></Grid>)}
      </Grid>

      <Grid container spacing={2}>
        <Grid item xs={12} lg={routeId ? 7 : 12}>
          <Card sx={{ ...cardSx, p: 2.25, height: '100%', boxSizing: 'border-box' }}>
            <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5 }}>
              <TollIcon sx={{ color: 'primary.main' }} />
              <Typography fontWeight={850} sx={{ flex: 1, fontSize: 16 }}>{routeId ? 'Standard charges on this route' : 'Charges on every route'}</Typography>
            </Stack>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
              <Box sx={{ flex: 1 }}><CountPills items={codeViews} value={code} onChange={setCode} /></Box>
              <TextField
                size="small" placeholder="Search charge or place" value={q} onChange={(e) => setQ(e.target.value)} sx={{ ...pageFieldSx, minWidth: 210 }}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" sx={{ color: 'text.secondary' }} /></InputAdornment> }}
              />
            </Stack>
            <ModernTable
              rows={shown}
              noun="charges"
              onRowClick={canManage ? (r) => setEditing({ ...r, scope: r.routeId ? 'ROUTE' : 'ALL' }) : undefined}
              empty="No standard charges yet. Add toll gates, weighbridges, facilitation and other route charges."
              columns={[
                { key: 'sequence', label: '#', render: (r) => <Typography variant="caption" color="text.secondary" fontWeight={700}>{r.sequence ?? '—'}</Typography> },
                {
                  key: 'label',
                  label: 'Charge',
                  render: (r) => (
                    <Box sx={{ opacity: r.isActive === false ? 0.55 : 1 }}>
                      <Typography fontWeight={800} fontSize="inherit">{r.label || label(r.code)}</Typography>
                      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 0.25 }}>
                        <Tag color={colourOf(r.code)}>{label(r.code)}</Tag>
                        {r.location && <Stack direction="row" spacing={0.25} alignItems="center" sx={{ color: 'text.secondary' }}><PlaceIcon sx={{ fontSize: 13 }} /><Typography variant="caption">{r.location}</Typography></Stack>}
                      </Stack>
                    </Box>
                  ),
                },
                {
                  key: 'applies',
                  label: 'Applies to',
                  render: (r) => (
                    <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" sx={{ maxWidth: 280, whiteSpace: 'normal' }}>
                      <Tag color={r.route ? theme.palette.primary.main : '#64748b'}>{r.route || 'Every route'}</Tag>
                      {r.client && <Tag color="#ec4899" title="Replaces the route charge for this client">{r.client}</Tag>}
                      {r.operation && <Tag color="#14b8a6">{r.operation.toLowerCase()}</Tag>}
                      {r.loadState && <Tag color="#f97316">{r.loadState.toLowerCase()}</Tag>}
                    </Stack>
                  ),
                },
                { key: 'basis', label: 'Charged', render: (r) => <Typography variant="caption" fontWeight={700} color="text.secondary">{BASIS[r.basis] || r.basis}</Typography> },
                { key: 'amount', label: 'Amount', align: 'right', render: (r) => <Typography fontSize="inherit" fontWeight={850}>{r.currency} {fmt(r.amount)}</Typography> },
                {
                  key: 'isActive',
                  label: 'Status',
                  render: (r) => (r.isActive === false
                    ? <Tag color="#94a3b8">Off</Tag>
                    : <Tag color={theme.palette.success.main}>Active</Tag>),
                },
              ]}
            />
          </Card>
        </Grid>

        {routeId && (
          <Grid item xs={12} lg={5}>
            <Panel icon={HistoryIcon} title="What Trips Actually Spent" hint={s ? `${s.trips} trips · ${s.days} days` : undefined}>
              {suggest.loading && !s && <ChartShimmer h={180} />}
              {s && s.trips < 3 && <Alert severity="warning" sx={{ mb: 1.5 }}>Fewer than 3 delivered trips on this route: too few to calibrate from history yet.</Alert>}
              {s && !history.length && <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No approved costs recorded on this route yet.</Typography>}
              <Stack direction="row" spacing={2} sx={{ mb: 1 }}>
                <Stack direction="row" spacing={0.5} alignItems="center"><Box sx={{ width: 10, height: 6, borderRadius: '3px', bgcolor: '#8b5cf6' }} /><Typography variant="caption" color="text.secondary">Average actual per trip</Typography></Stack>
                <Stack direction="row" spacing={0.5} alignItems="center"><Box sx={{ width: 10, height: 6, borderRadius: '3px', bgcolor: alpha(theme.palette.text.primary, 0.3) }} /><Typography variant="caption" color="text.secondary">Standard</Typography></Stack>
              </Stack>
              <Stack spacing={1.5} divider={<Box sx={{ borderTop: '1px solid', borderColor: 'divider' }} />}>
                {history.map((r) => {
                  const off = r.standard != null && Math.abs(r.difference) > r.standard * 0.1;
                  return (
                    <Box key={r.code}>
                      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.75 }}>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography variant="body2" fontWeight={800} noWrap>{r.label}</Typography>
                          <Typography variant="caption" color="text.secondary">on {r.frequency}% of trips</Typography>
                        </Box>
                        {canManage && r.code !== 'FINE' && (
                          <Button size="small" variant={r.standard == null ? 'contained' : 'outlined'} onClick={() => setEditing({ code: r.code, label: r.label, basis: 'PER_TRIP', amount: Math.round(r.perTrip), currency: s.currency, scope: 'ROUTE', routeId })} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, boxShadow: 'none', minWidth: 72 }}>
                            {r.standard == null ? 'Use' : 'Update'}
                          </Button>
                        )}
                      </Stack>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <LinearProgress variant="determinate" value={(Number(r.perTrip || 0) / histMax) * 100} sx={{ flex: 1, height: 7, borderRadius: '6px', bgcolor: alpha('#8b5cf6', 0.1), '& .MuiLinearProgress-bar': { bgcolor: '#8b5cf6' } }} />
                        <Typography variant="caption" fontWeight={800} sx={{ minWidth: 70, textAlign: 'right' }}>{fmt(r.perTrip)}</Typography>
                      </Stack>
                      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.4 }}>
                        <LinearProgress variant="determinate" value={r.standard == null ? 0 : (Number(r.standard) / histMax) * 100} sx={{ flex: 1, height: 7, borderRadius: '6px', bgcolor: (t) => alpha(t.palette.text.primary, 0.05), '& .MuiLinearProgress-bar': { bgcolor: (t) => alpha(t.palette.text.primary, 0.3) } }} />
                        <Typography variant="caption" fontWeight={700} color={r.standard == null ? 'warning.main' : off ? 'warning.main' : 'text.secondary'} sx={{ minWidth: 70, textAlign: 'right' }}>
                          {r.standard == null ? 'no standard' : `${fmt(r.standard)} (${r.difference > 0 ? '+' : ''}${fmt(r.difference)})`}
                        </Typography>
                      </Stack>
                    </Box>
                  );
                })}
              </Stack>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 2 }}>Categories with no standard charge are still added to new trips at their average when they occur on at least a quarter of trips. Fines and workshop emergencies are added as contingencies.</Typography>
            </Panel>
          </Grid>
        )}
      </Grid>

      <FormDialog
        open={!!editing}
        title={editing?.id ? 'Edit standard charge' : 'New standard charge'}
        initial={editing || {}}
        fields={[
          { name: 'code', label: 'Category', type: 'select', required: true, xs: 6, options: categories.filter((c) => c.isActive && !['FUEL'].includes(c.code)).map((c) => ({ value: c.code, label: c.label })) },
          { name: 'label', label: 'Name (e.g. Kibaha toll gate)', xs: 6 },
          { name: 'location', label: 'Place', xs: 6 },
          { name: 'scope', label: 'Route', type: 'select', required: true, xs: 6, options: [...(routeId || editing?.routeId ? [{ value: 'ROUTE', label: 'This route only' }] : []), { value: 'ALL', label: 'Every route' }] },
          { name: 'amount', label: 'Amount', type: 'number', required: true, xs: 4 },
          { name: 'currency', label: 'Currency', type: 'select', options: CURRENCY_OPTIONS, required: true, xs: 3 },
          { name: 'basis', label: 'Charged', type: 'select', options: BASIS_OPTIONS, required: true, xs: 5 },
          { name: 'clientId', label: 'Only for client', type: 'select', options: (options.data?.clients || []).map((c) => ({ value: c.id, label: c.label })), xs: 6 },
          { name: 'operation', label: 'Local / transit', type: 'select', options: [{ value: 'LOCAL', label: 'Local' }, { value: 'TRANSIT', label: 'Transit' }], xs: 3 },
          { name: 'loadState', label: 'Load', type: 'select', options: [{ value: 'LOADED', label: 'Loaded' }, { value: 'EMPTY', label: 'Empty' }], xs: 3 },
          { name: 'sequence', label: 'Order along the route', type: 'number', xs: 6 },
          ...(editing?.id ? [{ name: 'isActive', label: 'Active', type: 'switch', xs: 6 }] : []),
        ]}
        onClose={() => setEditing(null)}
        onSubmit={save}
      />
    </Deck>
  );
}

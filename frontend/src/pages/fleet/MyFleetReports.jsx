/*
 * Fleet Intelligence (Transport Coordinator): what my trucks did over a period.
 *
 * Pick a period, read the six figures (each opens its tab), then the tabs:
 * overview, drivers, fines, mileage, expenses, overstay, routes and safaris.
 * Every tab exports to Excel/CSV or prints. Recording a fine happens here, in
 * the same form as the Fines page.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Autocomplete, Avatar, Box, Button, ButtonBase, CircularProgress, DialogContent, IconButton, InputAdornment, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import AssessmentIcon from '@mui/icons-material/AssessmentOutlined';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import HourglassTopIcon from '@mui/icons-material/HourglassTopOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import TableChartIcon from '@mui/icons-material/TableChartOutlined';
import AddIcon from '@mui/icons-material/AddOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBackRounded';
import PersonIcon from '@mui/icons-material/PersonOutline';
import DashboardIcon from '@mui/icons-material/SpaceDashboardOutlined';
import CloseIcon from '@mui/icons-material/Close';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pageSx } from './_ui.jsx';
import { pretty } from './_shared.js';
import { useBrand } from '../../theme/brand.js';
import { CATEGORY as FINE_CATEGORY } from './Fines.jsx';
import { PageTitle } from '../../components/dashboard/FigureTile.jsx';
import { DRIVER_AVATAR } from '../../components/compliance/TruckComplianceBoard.jsx';

const TABS = [
  ['OVERVIEW', 'Overview', DashboardIcon], ['DRIVERS', 'Drivers', PersonIcon], ['FINES', 'Fines', GavelIcon], ['MILEAGE', 'Mileage', SpeedIcon],
  ['EXPENSES', 'Expenses', PaidIcon], ['OVERSTAY', 'Overstay', HourglassTopIcon], ['ROUTES', 'Routes', RouteIcon], ['SAFARIS', 'Trip Status', LocalShippingIcon],
];
const TAB_KEYS = TABS.map((t) => t[0]);
// The steps of a trip, from allocation to completion (as the server words them).
const TRIP_STAGES = ['Allocated', 'Loading', 'Loaded', 'In transit', 'Arrived', 'Offloaded', 'Completed', 'Cancelled'];
const STAGE_COLOR = { Allocated: '#64748b', Loading: '#d97706', Loaded: '#0891b2', 'In transit': '#2563eb', Arrived: '#7c3aed', Offloaded: '#0d9488', Completed: '#16a34a', Cancelled: '#dc2626' };
const PERIODS = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [180, '180 days'], [365, '1 year']];
const n = (v, d = 0) => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: d });
const money = (v, c = 'TZS') => `${c} ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const dt = (v) => (v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const day = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const esc = (v) => String(v ?? '—').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const csvEscape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
/** A score's colour: green from 85, blue from 70, amber from 55, else red. Exported for the tests. */
export const scoreColor = (score) => (score == null ? '#94a3b8' : score >= 85 ? '#16a34a' : score >= 70 ? '#2563eb' : score >= 55 ? '#d97706' : '#dc2626');
const PRIORITY = { CRITICAL: '#dc2626', HIGH: '#d97706', MEDIUM: '#2563eb', LOW: '#64748b' };
const fieldSx = { '& .MuiOutlinedInput-root': { borderRadius: '12px' } };

function Pill({ label, color }) {
  return <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', px: 1, py: 0.3, borderRadius: 99, fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', color, bgcolor: alpha(color, 0.11) }}>{label}</Box>;
}

function Panel({ title, sub, action, children }) {
  return (
    <Box sx={{ p: { xs: 1.5, md: 2 }, borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)' }}>
      {(title || action) && (
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ md: 'center' }} sx={{ mb: 1.5 }}>
          <Box><Typography sx={{ fontSize: 16, fontWeight: 850 }}>{title}</Typography>{sub && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{sub}</Typography>}</Box>
          {action}
        </Stack>
      )}
      {children}
    </Box>
  );
}

function Empty({ icon: Icon, title, text }) {
  return (
    <Stack alignItems="center" spacing={1} sx={{ py: 5, textAlign: 'center' }}>
      <Box sx={{ width: 58, height: 58, borderRadius: '18px', display: 'grid', placeItems: 'center', color: 'text.secondary', bgcolor: (t) => alpha(t.palette.text.primary, 0.05) }}><Icon sx={{ fontSize: 28 }} /></Box>
      <Typography sx={{ fontWeight: 900, fontSize: 16 }}>{title}</Typography>
      {text && <Typography sx={{ fontSize: 13, color: 'text.secondary', maxWidth: 420 }}>{text}</Typography>}
    </Stack>
  );
}

/** A tidy table: soft header, roomy rows, scrolls sideways on small screens. */
function Table({ headers, rows, minWidth = 860 }) {
  return (
    <Box sx={{ overflowX: 'auto', borderRadius: '14px', border: '1px solid', borderColor: 'divider' }}>
      <Box component="table" sx={{ width: '100%', minWidth, borderCollapse: 'collapse', '& th': { px: 1.5, py: 1, textAlign: 'left', fontSize: 12, fontWeight: 800, color: 'text.secondary', whiteSpace: 'nowrap', bgcolor: (t) => alpha(t.palette.text.primary, 0.03), borderBottom: '1px solid', borderColor: 'divider' }, '& td': { px: 1.5, py: 1.15, fontSize: 13, verticalAlign: 'top', borderBottom: '1px solid', borderColor: 'divider' }, '& tr:last-of-type td': { borderBottom: 0 }, '& tbody tr:hover td': { bgcolor: (t) => alpha(t.palette.primary.main, 0.03) } }}>
        <thead><tr>{headers.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows}</tbody>
      </Box>
    </Box>
  );
}
const Sub = ({ children }) => <Typography component="span" sx={{ display: 'block', fontSize: 12, color: 'text.secondary' }}>{children}</Typography>;

export default function MyFleetReports() {
  const B = useBrand();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const initialTab = TAB_KEYS.includes(String(params.get('tab') || '').toUpperCase()) ? String(params.get('tab')).toUpperCase() : 'OVERVIEW';
  const [tab, setTab] = useState(initialTab);
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [insights, setInsights] = useState(null);
  const [fleet, setFleet] = useState(null);
  const [safari, setSafari] = useState(null);
  const [stage, setStage] = useState('');
  const [fineOpen, setFineOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fine, setFine] = useState({ vehicleId: '', category: 'OVERSPEEDING', authority: '', controlNumber: '', amount: '', fineDate: new Date().toISOString().slice(0, 10), location: '', description: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const from = new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);
      const [a, b, c] = await Promise.all([
        api.get(`/fleet/my-fleet/insights?days=${days}`, { _silent: true }), api.get('/fleet/my-fleet', { _silent: true }), api.get(`/fleet/my-fleet/safari-report?from=${from}`, { _silent: true }),
      ]);
      setInsights(a.data?.data || null); setFleet(b.data?.data || null); setSafari(c.data?.data || null);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not load Fleet Intelligence'); }
    finally { setLoading(false); }
  }, [days, toast]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const requested = String(params.get('tab') || 'OVERVIEW').toUpperCase(); if (TAB_KEYS.includes(requested) && requested !== tab) setTab(requested); }, [params, tab]);

  const myRows = fleet?.rows || [];
  const selectedTruck = useMemo(() => myRows.find((r) => r.vehicle.id === fine.vehicleId), [myRows, fine.vehicleId]);
  const changeTab = (value) => { setTab(value); setParams(value === 'OVERVIEW' ? {} : { tab: value }); };
  const setF = (patch) => setFine((x) => ({ ...x, ...patch }));

  const createFine = async () => {
    if (!fine.vehicleId || !fine.amount) return toast.error('Pick your truck and enter the fine amount');
    setSaving(true);
    try {
      await api.post('/fleet/fines', {
        vehicleId: fine.vehicleId, trailerId: selectedTruck?.trailer?.id || null, driverId: selectedTruck?.driver?.id || null, tripId: selectedTruck?.trip?.id || null,
        category: fine.category, authority: fine.authority || null, controlNumber: fine.controlNumber || null, amount: Number(fine.amount), fineDate: fine.fineDate || null, location: fine.location || null, description: fine.description || null,
      }, { _silent: true });
      toast.success('Fine recorded for your truck'); setFineOpen(false); setFine((x) => ({ ...x, vehicleId: '', authority: '', controlNumber: '', amount: '', location: '', description: '' })); await load(); changeTab('FINES');
    } catch (e) { toast.error(e.response?.data?.message || 'Could not record fine'); }
    finally { setSaving(false); }
  };

  // The Trip Status rows, narrowed to the stage picked (all when none).
  const stageRows = () => (safari?.rows || []).filter((r) => !stage || r.stage === stage);
  const rowsForExport = () => {
    if (tab === 'DRIVERS') return { headers: ['Driver', 'Truck', 'Trailer', 'Overall Score', 'Safety', 'Reliability', 'Post-trip compliance', 'Fuel', 'Delivery reconciliation', 'Completed safaris', 'Fines', 'Road Patrol findings', 'SHEQ/Fleet reports', 'Violations', 'Average tonnage variance %', 'Alerts'], rows: (insights?.driverScorecards || []).map((r) => [r.driverName, r.truck, r.trailer, r.overallScore ?? '', r.safetyScore ?? '', r.reliabilityScore ?? '', r.inspectionScore ?? '', r.fuelScore ?? '', r.deliveryScore ?? '', r.completedTrips, r.fines, r.roadPatrolFindings, r.sheqFleetReports, r.violations, r.avgTonnageVariancePct ?? '', (r.alerts || []).join(' | ')]) };
    if (tab === 'FINES') return { headers: ['Truck', 'Trailer', 'Driver', 'Safari', 'Category', 'Date', 'Location', 'Amount', 'Status'], rows: (insights?.fines || []).map((r) => [r.truck, r.trailer, r.driver, r.tripNumber, pretty(r.category), dt(r.fineDate), r.location, money(r.amount, r.currency), pretty(r.approvalStatus)]) };
    if (tab === 'MILEAGE') return { headers: ['Truck', 'Mileage km', 'Odometer km', 'Fuel L', 'Fuel Cost', 'Km/L', 'Cost/Km'], rows: (insights?.mileage || []).map((r) => [r.truck, r.distanceKm, r.currentOdometer, r.fuelLitres, money(r.fuelCost, insights.currency), r.kmPerLitre ?? '', r.costPerKm == null ? '' : money(r.costPerKm, insights.currency)]) };
    if (tab === 'EXPENSES') return { headers: ['Truck', 'Safari', 'Category', 'Description', 'Amount', 'Status', 'Date'], rows: (insights?.expenses || []).map((r) => [r.truck, r.tripNumber, pretty(r.category), r.description, money(r.amount, r.currency), pretty(r.status), dt(r.createdAt)]) };
    if (tab === 'OVERSTAY') return { headers: ['Truck', 'Trailer', 'Safari', 'Route', 'Status', 'Started', 'Deadline', 'Hours Over', 'Reason'], rows: (insights?.overstay || []).map((r) => [r.truck, r.trailer, r.tripNumber, r.route, pretty(r.status), dt(r.startedAt), dt(r.deadline), r.hoursOverstay, r.reason || '']) };
    if (tab === 'ROUTES') return { headers: ['Route', 'Origin', 'Destination', 'Distance km', 'Safaris', 'Active', 'Refuel points', 'Overstay days'], rows: (insights?.routes || []).map((r) => [r.name, r.origin, r.destination, r.distanceKm, r.safaris, r.activeSafaris, (r.refuelPoints || []).map((p) => `${p.sequence}. ${p.locationName}${p.stationName ? ` (${p.stationName})` : ''}`).join(' | '), r.overstayDays ?? '']) };
    return { headers: ['Truck', 'Trailer', 'Driver', 'Trip', 'Stage', 'Allocated', 'Client', 'Cargo', 'Route', 'Loaded', 'Border In', 'Border Out', 'Destination', 'Offloaded', 'Loaded t', 'Offloaded t', 'Difference t'], rows: stageRows().map((r) => [r.truck, r.trailer, r.driver, r.tripNumber, r.stage, dt(r.allocatedAt), r.client || '', r.cargo || '', `${r.origin || ''} -> ${r.destination || ''}`, dt(r.loadedAt), dt(r.borderArrivalAt), dt(r.borderExitAt), dt(r.destinationArrivalAt), dt(r.offloadingCompletedAt || r.offloadingStartedAt), r.loadedTonnes ?? '', r.offloadedTonnes ?? '', r.tonnageDifference ?? '']) };
  };
  const exportCsv = () => {
    const x = rowsForExport(); const csv = [x.headers, ...x.rows].map((r) => r.map(csvEscape).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })); const a = document.createElement('a'); a.href = url; a.download = `TC-${tab.toLowerCase()}-${days}days.csv`; a.click(); URL.revokeObjectURL(url);
  };
  const printReport = () => {
    const x = rowsForExport(); const w = window.open('', '_blank'); if (!w) return toast.error('Allow pop-ups to print the report');
    w.document.write(`<!doctype html><html><head><title>TC ${esc(pretty(tab))} Report</title><style>@page{size:A4 landscape;margin:10mm}body{font-family:Arial;color:#172033}h1{font-size:22px;margin-bottom:4px}.muted{font-size:11px;color:#667085;margin-bottom:14px}table{width:100%;border-collapse:collapse;font-size:9px}th,td{border:1px solid #dfe3e8;padding:5px;text-align:left;vertical-align:top}th{background:#f3f6fa}</style></head><body><h1>Transport Coordinator — ${esc(pretty(tab))} Report</h1><div class="muted">${days}-day period · Generated ${esc(new Date().toLocaleString())} · Restricted to trucks currently under this TC's operational responsibility</div><table><thead><tr>${x.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${x.rows.map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${x.headers.length}">No records.</td></tr>`}</tbody></table><script>window.onload=()=>setTimeout(()=>window.print(),200)<\/script></body></html>`); w.document.close();
  };

  const s = insights?.summary || {};
  const cur = insights?.currency || 'TZS';
  const counts = { DRIVERS: insights?.driverScorecards?.length, FINES: insights?.fines?.length, MILEAGE: insights?.mileage?.length, EXPENSES: insights?.expenses?.length, OVERSTAY: insights?.overstay?.length, ROUTES: insights?.routes?.length, SAFARIS: safari?.rows?.length };
  const tiles = [
    ['DRIVERS', 'Drivers', n(s.drivers), s.avgDriverScore != null ? `Avg score ${s.avgDriverScore}/100` : 'Score data pending', PersonIcon, s.driversNeedAttention ? '#d97706' : B.main],
    ['MILEAGE', 'Mileage', `${n(s.mileageKm, 1)} km`, 'Recorded movement', SpeedIcon, '#2563eb'],
    ['MILEAGE', 'Fuel', `${n(s.fuelLitres)} L`, money(s.fuelCost, cur), LocalGasStationIcon, '#16a34a'],
    ['EXPENSES', 'Fleet costs', money(s.totalOperatingCost, cur), s.costPerKm != null ? `${money(s.costPerKm, cur)} / km` : 'Cost per km pending', PaidIcon, '#db2777'],
    ['FINES', 'Fines', n(s.fines), `${n(s.unpaidFines)} open`, GavelIcon, s.unpaidFines ? '#d97706' : '#16a34a'],
    ['OVERSTAY', 'Overstay', n(s.overstay), `${n(s.overstayWarning)} approaching`, HourglassTopIcon, s.overstay ? '#dc2626' : s.overstayWarning ? '#d97706' : '#16a34a'],
  ];
  const breakdown = insights?.charts?.expenseBreakdown || [];
  const maxCost = Math.max(1, ...breakdown.map((r) => r.value));
  const fineCat = FINE_CATEGORY[fine.category] || FINE_CATEGORY.OTHER;

  const headBtn = { borderRadius: '12px', textTransform: 'none', fontWeight: 750, height: 38, whiteSpace: 'nowrap', borderColor: 'divider', color: 'text.primary' };

  return (
    <Box sx={pageSx}>
      {/* ── Title, as on the dashboards ── */}
      <PageTitle icon={AssessmentIcon} title="Fleet Intelligence" lede={`Your trucks over the last ${PERIODS.find((p) => p[0] === days)?.[1]}: drivers, fines, mileage, fuel, costs and overstay.`}>
        <Button variant="outlined" startIcon={<ArrowBackIcon />} onClick={() => navigate('/fleet/my-fleet')} sx={headBtn}>Transport Desk</Button>
        <Button variant="outlined" startIcon={<TableChartIcon sx={{ color: '#16a34a' }} />} onClick={exportCsv} sx={headBtn}>Excel / CSV</Button>
        <Button variant="outlined" startIcon={<PrintIcon />} onClick={printReport} sx={headBtn}>Print</Button>
        <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => setFineOpen(true)} sx={{ ...headBtn, bgcolor: B.main, color: '#fff', borderColor: B.main, '&:hover': { bgcolor: B.dark } }}>Record Fine</Button>
      </PageTitle>

      {/* ── Period ── */}
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 1.5, overflowX: 'auto', pb: 0.25 }}>
        <Typography sx={{ fontSize: 13, fontWeight: 800, color: 'text.secondary', mr: 0.5, whiteSpace: 'nowrap' }}>Period</Typography>
        {PERIODS.map(([d, label]) => {
          const on = days === d;
          return <ButtonBase key={d} onClick={() => setDays(d)} aria-pressed={on} sx={{ flexShrink: 0, px: 1.6, height: 38, borderRadius: 99, fontSize: 13.5, fontWeight: 800, border: '1px solid', borderColor: on ? B.main : 'divider', bgcolor: on ? B.main : 'background.paper', color: on ? '#fff' : 'text.primary', boxShadow: on ? `0 10px 20px -12px ${B.main}` : 'none' }}>{label}</ButtonBase>;
        })}
        {loading && <CircularProgress size={18} sx={{ ml: 1, color: B.main }} />}
      </Stack>

      {/* ── Six figures ── */}
      <Box sx={{ display: 'grid', gap: 1.25, mb: 1.75, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0,1fr))', md: 'repeat(6, minmax(0,1fr))' } }}>
        {tiles.map(([key, label, value, sub, Icon, color]) => (
          <ButtonBase key={label} onClick={() => changeTab(key)} sx={{ justifyContent: 'flex-start', gap: 1.25, p: 1.4, borderRadius: '18px', textAlign: 'left', minWidth: 0, background: `linear-gradient(135deg, ${alpha(color, 0.09)}, ${alpha(color, 0.02)})`, border: '1.5px solid', borderColor: tab === key ? alpha(color, 0.6) : alpha(color, 0.15), transition: 'transform .15s', '&:hover': { transform: 'translateY(-2px)' } }}>
            <Box sx={{ width: 44, height: 44, borderRadius: '13px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.13), flexShrink: 0 }}><Icon sx={{ fontSize: 24 }} /></Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 12.5, fontWeight: 750, color: 'text.secondary' }}>{label}</Typography>
              <Typography sx={{ fontSize: 19, fontWeight: 900, lineHeight: 1.15 }} noWrap>{insights ? value : '—'}</Typography>
              <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{insights ? sub : ''}</Typography>
            </Box>
          </ButtonBase>
        ))}
      </Box>

      {/* ── Tabs ── */}
      <Stack direction="row" spacing={0.75} sx={{ mb: 1.75, overflowX: 'auto', pb: 0.5 }}>
        {TABS.map(([key, label, Icon]) => {
          const on = tab === key;
          return (
            <ButtonBase key={key} onClick={() => changeTab(key)} aria-pressed={on} sx={{ flexShrink: 0, gap: 0.75, px: 1.6, height: 40, borderRadius: 99, fontSize: 13.5, fontWeight: 800, border: '1px solid', borderColor: on ? B.main : 'divider', bgcolor: on ? B.main : 'background.paper', color: on ? '#fff' : 'text.primary', boxShadow: on ? `0 10px 20px -12px ${B.main}` : 'none' }}>
              <Icon sx={{ fontSize: 18 }} />{label}{counts[key] != null ? ` (${counts[key]})` : ''}
            </ButtonBase>
          );
        })}
      </Stack>

      {loading && !insights ? (
        <Stack spacing={1.5}><Skeleton variant="rounded" height={220} animation="wave" sx={{ borderRadius: '20px' }} /><Skeleton variant="rounded" height={160} animation="wave" sx={{ borderRadius: '20px' }} /></Stack>
      ) : (
        <>
          {tab === 'OVERVIEW' && (
            <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' } }}>
              <Panel title="Where the money went" sub={`${money(s.totalOperatingCost, cur)} in total`}>
                {breakdown.length ? (
                  <Stack spacing={1.25}>
                    {breakdown.slice(0, 8).map((r, i) => (
                      <Box key={r.name}>
                        <Stack direction="row" justifyContent="space-between"><Typography sx={{ fontSize: 13.5, fontWeight: 750 }}>{r.name}</Typography><Typography sx={{ fontSize: 13.5, fontWeight: 900 }}>{money(r.value, cur)}</Typography></Stack>
                        <Box sx={{ height: 9, borderRadius: 99, bgcolor: alpha(B.main, 0.1), mt: 0.5, overflow: 'hidden' }}><Box sx={{ height: '100%', width: `${(r.value / maxCost) * 100}%`, borderRadius: 99, background: i === 0 ? `linear-gradient(90deg, ${B.light}, ${B.main})` : B.light }} /></Box>
                      </Box>
                    ))}
                  </Stack>
                ) : <Empty icon={PaidIcon} title="No costs in this period" />}
              </Panel>
              <Panel title="Needs your attention" sub={insights?.nextActions?.length ? `${insights.nextActions.length} thing${insights.nextActions.length === 1 ? '' : 's'} to follow up` : 'Nothing outstanding'}>
                {insights?.nextActions?.length ? (
                  <Stack spacing={1}>
                    {insights.nextActions.slice(0, 8).map((a, i) => {
                      const c = PRIORITY[a.priority] || '#64748b';
                      return (
                        <Stack key={`${a.type}-${i}`} direction="row" spacing={1.25} alignItems="flex-start" sx={{ p: 1.25, borderRadius: '14px', border: '1px solid', borderColor: alpha(c, 0.3), bgcolor: alpha(c, 0.04) }}>
                          <WarningIcon sx={{ color: c, mt: 0.2 }} />
                          <Box sx={{ flex: 1, minWidth: 0 }}>
                            <Typography sx={{ fontSize: 13.5, fontWeight: 850 }}>{a.title}</Typography>
                            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{a.truck}{a.trailer && a.trailer !== '—' ? ` · ${a.trailer}` : ''}{a.detail ? ` · ${a.detail}` : ''}</Typography>
                          </Box>
                          <Pill label={pretty(a.priority)} color={c} />
                        </Stack>
                      );
                    })}
                  </Stack>
                ) : <Empty icon={CheckCircleIcon} title="Nothing urgent" text="No follow-ups were found for your trucks." />}
              </Panel>
            </Box>
          )}

          {tab === 'DRIVERS' && (
            <Panel title="Driver scorecards" sub="Drivers on the trucks you look after" action={<Pill label={`${n(s.driversNeedAttention)} need attention`} color={s.driversNeedAttention ? '#d97706' : '#16a34a'} />}>
              <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mb: 1.5, p: 1.25, borderRadius: '12px', bgcolor: alpha(B.main, 0.05) }}>
                <InfoIcon sx={{ fontSize: 18, color: B.main, mt: 0.1 }} />
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Score = safety 35% · reliability 25% · post-trip checklist 15% · delivery and tonnage 15% · fuel 10% when there is enough data. Missing data is not counted as a failure, and truck defects found at post-trip are not blamed on the driver.</Typography>
              </Stack>
              {!insights?.driverScorecards?.length ? <Empty icon={PersonIcon} title="No driver scorecards yet" text="Assign drivers to your trucks and record safaris to build scorecards." /> : (
                <Table headers={['Driver', 'Score', 'Safety · reliability', 'Post-trip · delivery', 'Fuel', 'This period', 'Alerts']} rows={insights.driverScorecards.map((r) => (
                  <tr key={r.driverId}>
                    <td><Stack direction="row" spacing={1} alignItems="center"><Avatar src={DRIVER_AVATAR} sx={{ width: 32, height: 32 }} /><Box><Button size="small" onClick={() => navigate(`/fleet/drivers/${r.driverId}/360`)} sx={{ p: 0, minWidth: 0, textTransform: 'none', fontWeight: 900, justifyContent: 'flex-start' }}>{r.driverName}</Button><Sub>{r.truck} · {r.trailer}</Sub></Box></Stack></td>
                    <td><Box sx={{ width: 46, height: 46, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 14, fontWeight: 900, color: scoreColor(r.overallScore), border: '3px solid', borderColor: alpha(scoreColor(r.overallScore), 0.5) }}>{r.overallScore ?? '—'}</Box></td>
                    <td><b>{r.safetyScore ?? '—'}</b> · {r.reliabilityScore ?? '—'}</td>
                    <td><b>{r.inspectionScore ?? '—'}</b> · {r.deliveryScore ?? '—'}{r.avgTonnageVariancePct != null && <Sub>Tonnage variance {n(r.avgTonnageVariancePct, 2)}%</Sub>}</td>
                    <td>{r.kmPerLitre == null ? '—' : `${n(r.kmPerLitre, 2)} km/L`}<Sub>Score {r.fuelScore ?? '—'}</Sub></td>
                    <td>{r.completedTrips} safari{r.completedTrips === 1 ? '' : 's'}<Sub>{r.fines} fine · {r.roadPatrolFindings} patrol · {r.violations} violation</Sub></td>
                    <td>{(r.alerts || []).length ? <Stack spacing={0.4}>{r.alerts.slice(0, 3).map((a) => <Pill key={a} label={a} color="#d97706" />)}</Stack> : <Pill label="No alerts" color="#16a34a" />}</td>
                  </tr>
                ))} />
              )}
            </Panel>
          )}

          {tab === 'FINES' && (
            <Panel title="Fines on my trucks" action={<Button size="small" startIcon={<AddIcon />} onClick={() => setFineOpen(true)} sx={{ textTransform: 'none', fontWeight: 800, color: B.main }}>Record fine</Button>}>
              {!insights?.fines?.length ? <Empty icon={GavelIcon} title="No fines in this period" /> : (
                <Table headers={['Truck', 'Driver · safari', 'Fine', 'When · where', 'Amount', 'Status']} rows={insights.fines.map((r) => {
                  const c = FINE_CATEGORY[r.category] || FINE_CATEGORY.OTHER;
                  return (
                    <tr key={r.id}>
                      <td><b>{r.truck}</b><Sub>{r.trailer}</Sub></td>
                      <td>{r.driver}<Sub>{r.tripNumber || 'No safari linked'}</Sub></td>
                      <td><Stack direction="row" spacing={0.75} alignItems="center"><c.icon sx={{ fontSize: 18, color: c.color }} /><b>{c.label}</b></Stack><Sub>{r.controlNumber || r.reference || r.authority || '—'}</Sub></td>
                      <td>{day(r.fineDate)}<Sub>{r.location || '—'}</Sub></td>
                      <td><b>{money(r.amount, r.currency)}</b></td>
                      <td><Pill label={pretty(r.approvalStatus)} color={r.approvalStatus === 'PAID' ? '#16a34a' : r.approvalStatus === 'REJECTED' ? '#dc2626' : '#d97706'} /></td>
                    </tr>
                  );
                })} />
              )}
            </Panel>
          )}

          {tab === 'MILEAGE' && (
            <Panel title="Mileage and fuel efficiency">
              {!insights?.mileage?.length ? <Empty icon={SpeedIcon} title="No mileage recorded in this period" /> : (
                <Table headers={['Truck', 'Driven', 'Odometer', 'Fuel', 'Fuel cost', 'Efficiency', 'Fuel cost / km']} rows={insights.mileage.map((r) => (
                  <tr key={r.vehicleId}>
                    <td><b>{r.truck}</b></td><td><b>{n(r.distanceKm, 1)} km</b></td><td>{n(r.currentOdometer, 1)} km</td><td>{n(r.fuelLitres, 1)} L</td><td>{money(r.fuelCost, cur)}</td>
                    <td>{r.kmPerLitre == null ? '—' : <Pill label={`${n(r.kmPerLitre, 2)} km/L`} color={B.main} />}</td><td>{r.costPerKm == null ? '—' : money(r.costPerKm, cur)}</td>
                  </tr>
                ))} minWidth={720} />
              )}
            </Panel>
          )}

          {tab === 'EXPENSES' && (
            <Panel title="Trip expenses" sub="Fuel and fines are counted in Fleet costs too; this list is the expenses recorded on safaris.">
              {!insights?.expenses?.length ? <Empty icon={PaidIcon} title="No trip expenses in this period" /> : (
                <Table headers={['Truck', 'Safari', 'Category', 'Description', 'Amount', 'Status', 'Date']} rows={insights.expenses.map((r) => (
                  <tr key={r.id}><td><b>{r.truck}</b></td><td>{r.tripNumber || '—'}</td><td>{pretty(r.category)}</td><td>{r.description || '—'}</td><td><b>{money(r.amount, r.currency)}</b></td><td><Pill label={pretty(r.status)} color="#64748b" /></td><td>{day(r.createdAt)}</td></tr>
                ))} />
              )}
            </Panel>
          )}

          {tab === 'OVERSTAY' && (
            <Panel title="Route overstay on my trucks" action={<Button size="small" onClick={() => navigate('/fleet/my-overstay')} sx={{ textTransform: 'none', fontWeight: 800, color: B.main }}>Open overstay register</Button>}>
              {!insights?.overstay?.length ? <Empty icon={HourglassTopIcon} title="No route overstay" text="Routes without an overstay limit are not measured." /> : (
                <Table headers={['Truck', 'Safari · route', 'Status', 'Started', 'Limit', 'Over by', 'Reason · review']} rows={insights.overstay.map((r) => (
                  <tr key={r.tripId}>
                    <td><b>{r.truck}</b><Sub>{r.trailer}</Sub></td><td><b>{r.tripNumber}</b><Sub>{r.route}</Sub></td>
                    <td><Pill label={pretty(r.status)} color={r.status === 'OVERSTAY' ? '#dc2626' : r.status === 'WARNING' ? '#d97706' : '#16a34a'} /></td>
                    <td>{dt(r.startedAt)}</td><td>{dt(r.deadline)}</td><td><b>{r.hoursOverstay > 0 ? `${n(r.hoursOverstay, 1)} h` : '—'}</b></td>
                    <td>{r.reason ? pretty(r.reason) : '—'}{r.reviewStatus && <Sub>{pretty(r.reviewStatus)}</Sub>}</td>
                  </tr>
                ))} />
              )}
            </Panel>
          )}

          {tab === 'ROUTES' && (
            !insights?.routes?.length ? <Panel><Empty icon={RouteIcon} title="No routes used in this period" /></Panel> : (
              <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' } }}>
                {insights.routes.map((r) => (
                  <Panel key={r.id} title={r.name} sub={`${r.origin || '—'} → ${r.destination || '—'}${r.distanceKm != null ? ` · ${n(r.distanceKm, 1)} km` : ''}`}
                    action={<Stack direction="row" spacing={0.6}><Pill label={`${r.safaris} safari${r.safaris === 1 ? '' : 's'}`} color={B.main} /><Pill label={`${r.activeSafaris} active`} color="#2563eb" />{r.overstayDays != null && <Pill label={`${r.overstayDays}-day limit`} color="#d97706" />}</Stack>}>
                    <Typography sx={{ fontSize: 13, fontWeight: 800, mb: 1 }}>Refuelling points</Typography>
                    {!(r.refuelPoints || []).length ? <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>None set for this route.</Typography> : (
                      <Box sx={{ position: 'relative', pl: 2.5 }}>
                        <Box sx={{ position: 'absolute', left: 9, top: 6, bottom: 6, width: 2, bgcolor: alpha(B.main, 0.2), borderRadius: 2 }} />
                        <Stack spacing={1}>
                          {r.refuelPoints.map((p) => (
                            <Box key={p.id} sx={{ position: 'relative' }}>
                              <Box sx={{ position: 'absolute', left: -21, top: 2, width: 18, height: 18, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 10.5, fontWeight: 900, color: '#fff', bgcolor: B.main }}>{p.sequence}</Box>
                              <Typography sx={{ fontSize: 13.5, fontWeight: 800 }}>{p.locationName}</Typography>
                              <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{[p.stationName, p.expectedLitres != null && `${n(p.expectedLitres, 1)} L planned`, p.distanceFromOriginKm != null && `${n(p.distanceFromOriginKm, 1)} km from start`].filter(Boolean).join(' · ') || 'Station not specified'}</Typography>
                            </Box>
                          ))}
                        </Stack>
                      </Box>
                    )}
                  </Panel>
                ))}
              </Box>
            )
          )}

          {tab === 'SAFARIS' && (
            <Panel title="Trip status · allocation, loading and offloading">
              {/* One pill per stage, with how many trips are at it; tap to narrow the list. */}
              <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
                {[['', 'All', (safari?.rows || []).length], ...TRIP_STAGES.map((st) => [st, st, safari?.summary?.byStage?.[st] ?? (safari?.rows || []).filter((r) => r.stage === st).length])].map(([key, label, count]) => {
                  const on = stage === key;
                  return (
                    <ButtonBase key={label} onClick={() => setStage(key)} aria-pressed={on}
                      sx={{ px: 1.25, height: 32, borderRadius: 99, gap: 0.6, fontSize: 13, fontWeight: 800, border: '1px solid', borderColor: on ? B.main : 'divider', bgcolor: on ? B.main : 'background.paper', color: on ? '#fff' : 'text.primary', opacity: count || on || !key ? 1 : 0.55 }}>
                      {label}<Box component="span" sx={{ px: 0.7, borderRadius: 99, fontSize: 11.5, bgcolor: on ? 'rgba(255,255,255,.25)' : alpha(B.main, 0.1), color: on ? '#fff' : B.main }}>{count}</Box>
                    </ButtonBase>
                  );
                })}
              </Stack>
              {!stageRows().length ? <Empty icon={LocalShippingIcon} title={stage ? `No trips at "${stage}"` : 'No trips in this period'} text="Every trip on your trucks shows here: when it was allocated, its client and cargo, where it is now, and the date of each step with the tonnage." /> : (
                <Table minWidth={1350} headers={['Truck', 'Trip · route', 'Stage', 'Allocated', 'Client · cargo', 'Loaded', 'Border in', 'Border out', 'Destination', 'Offloaded', 'Tonnes (in → out)']} rows={stageRows().map((r) => {
                  const diff = r.tonnageDifference;
                  return (
                    <tr key={r.tripId}>
                      <td><b>{r.truck}</b><Sub>{r.driver}</Sub></td>
                      <td><b>{r.tripNumber}</b><Sub>{r.origin || '—'} → {r.destination || '—'}</Sub></td>
                      <td><Pill label={r.stage || pretty(r.status)} color={STAGE_COLOR[r.stage] || B.main} /></td>
                      <td>{dt(r.allocatedAt)}</td>
                      <td>{r.client || '—'}<Sub>{r.cargo || '—'}</Sub></td>
                      <td>{dt(r.loadedAt)}</td><td>{dt(r.borderArrivalAt)}</td><td>{dt(r.borderExitAt)}</td><td>{dt(r.destinationArrivalAt)}</td><td>{dt(r.offloadingCompletedAt || r.offloadingStartedAt)}</td>
                      <td>{r.loadedTonnes == null ? '—' : n(r.loadedTonnes, 2)} → {r.offloadedTonnes == null ? '—' : n(r.offloadedTonnes, 2)}{diff != null && <Sub><Box component="span" sx={{ color: Math.abs(diff) > 0.5 ? '#dc2626' : '#16a34a', fontWeight: 800 }}>diff {n(diff, 2)} t</Box></Sub>}</td>
                    </tr>
                  );
                })} />
              )}
            </Panel>
          )}
        </>
      )}

      {/* ── Record a fine ── */}
      <Dialog open={fineOpen} onClose={() => !saving && setFineOpen(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '24px', overflow: 'hidden' } }}>
        <Box sx={{ position: 'relative', px: 3, py: 2.25, color: '#fff', background: B.banner }}>
          <IconButton aria-label="Close" onClick={() => setFineOpen(false)} disabled={saving} sx={{ position: 'absolute', top: 12, right: 12, color: '#fff' }}><CloseIcon /></IconButton>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ pr: 5 }}>
            <Box sx={{ width: 50, height: 50, borderRadius: '15px', display: 'grid', placeItems: 'center', bgcolor: 'rgba(255,255,255,.18)' }}><GavelIcon /></Box>
            <Box><Typography sx={{ fontSize: 21, fontWeight: 900 }}>Record a fine</Typography><Typography sx={{ fontSize: 13.5, opacity: 0.88 }}>The driver, trailer and current safari are linked from the truck.</Typography></Box>
          </Stack>
        </Box>
        <DialogContent sx={{ p: { xs: 2, md: 3 } }}>
          <Stack spacing={2}>
            <Autocomplete options={myRows} value={selectedTruck || null} onChange={(_e, r) => setF({ vehicleId: r?.vehicle.id || '' })}
              getOptionLabel={(r) => r?.vehicle?.registrationNumber || ''} isOptionEqualToValue={(a, b) => a.vehicle.id === b.vehicle.id}
              renderOption={(props, r) => <li {...props} key={r.vehicle.id}><Stack><Typography sx={{ fontWeight: 800, fontSize: 14 }}>{r.vehicle.registrationNumber}{r.trailer?.registrationNumber ? ` · ${r.trailer.registrationNumber}` : ''}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{r.driver?.displayName || 'No driver assigned'}</Typography></Stack></li>}
              renderInput={(p) => <TextField {...p} label="Truck" placeholder="Type a registration" sx={fieldSx} InputProps={{ ...p.InputProps, startAdornment: (<><LocalShippingIcon fontSize="small" sx={{ ml: 0.5, mr: 0.5, color: B.main }} />{p.InputProps.startAdornment}</>) }} />} />
            {selectedTruck && (
              <Stack direction="row" spacing={1} alignItems="center" sx={{ p: 1.1, borderRadius: '12px', bgcolor: alpha('#16a34a', 0.08) }}>
                <CheckCircleIcon sx={{ color: '#16a34a' }} />
                <Typography sx={{ fontSize: 13, fontWeight: 700 }}>{selectedTruck.trip ? `Safari ${selectedTruck.trip.number} · ${selectedTruck.trip.origin || '—'} → ${selectedTruck.trip.destination || '—'}` : 'No active safari'} · Driver {selectedTruck.driver?.displayName || 'not assigned'}</Typography>
              </Stack>
            )}
            <Box sx={{ display: 'grid', gap: 0.9, gridTemplateColumns: 'repeat(4, minmax(0,1fr))' }} role="radiogroup" aria-label="Fine category">
              {Object.entries(FINE_CATEGORY).map(([k, c]) => {
                const on = fine.category === k;
                return <ButtonBase key={k} role="radio" aria-checked={on} onClick={() => setF({ category: k })} sx={{ flexDirection: 'column', gap: 0.4, py: 1.1, borderRadius: '13px', fontSize: 11.5, fontWeight: 800, border: '1.5px solid', borderColor: on ? c.color : 'divider', color: on ? c.color : 'text.primary', bgcolor: on ? alpha(c.color, 0.07) : 'transparent' }}><c.icon sx={{ fontSize: 21, color: c.color }} />{c.label}</ButtonBase>;
              })}
            </Box>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <TextField type="number" label="Amount" value={fine.amount} onChange={(e) => setF({ amount: e.target.value })} sx={fieldSx} InputProps={{ startAdornment: <InputAdornment position="start">TZS</InputAdornment> }} />
              <TextField label="Control number" value={fine.controlNumber} onChange={(e) => setF({ controlNumber: e.target.value })} sx={fieldSx} />
              <TextField type="date" label="Fine date" InputLabelProps={{ shrink: true }} inputProps={{ max: new Date().toISOString().slice(0, 10) }} value={fine.fineDate} onChange={(e) => setF({ fineDate: e.target.value })} sx={fieldSx} />
              <TextField label="Issued by" value={fine.authority} onChange={(e) => setF({ authority: e.target.value })} placeholder="e.g. Traffic Police" sx={fieldSx} />
            </Box>
            <TextField label="Location" value={fine.location} onChange={(e) => setF({ location: e.target.value })} sx={fieldSx} InputProps={{ startAdornment: <InputAdornment position="start"><PlaceIcon fontSize="small" /></InputAdornment> }} />
            <TextField multiline minRows={2} label="What happened (optional)" value={fine.description} onChange={(e) => setF({ description: e.target.value })} sx={fieldSx} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 1.75, borderTop: '1px solid', borderColor: 'divider', justifyContent: 'space-between' }}>
          <Stack direction="row" spacing={1} alignItems="center"><fineCat.icon sx={{ color: fineCat.color }} /><Typography sx={{ fontSize: 14, fontWeight: 900 }}>{Number(fine.amount) > 0 ? `TZS ${Number(fine.amount).toLocaleString()}` : 'TZS —'}</Typography></Stack>
          <Stack direction="row" spacing={1}>
            <Button onClick={() => setFineOpen(false)} disabled={saving} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
            <Tooltip title={!fine.vehicleId || !fine.amount ? 'Pick a truck and enter the amount' : ''}>
              <span><Button variant="contained" disableElevation onClick={createFine} disabled={saving || !fine.vehicleId || !fine.amount} startIcon={saving ? <CircularProgress size={14} color="inherit" /> : <CheckCircleIcon />} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800, bgcolor: B.main, '&:hover': { bgcolor: B.dark } }}>{saving ? 'Saving…' : 'Record fine'}</Button></span>
            </Tooltip>
          </Stack>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

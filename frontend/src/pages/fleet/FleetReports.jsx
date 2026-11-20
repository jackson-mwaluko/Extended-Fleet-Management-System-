/*
 * Fleet Reports: the standard branded PDF, Word and Excel reports.
 *
 * Pick a period once (or a quick range), then download any report in the
 * format you need. Each report says what is in it. For a Transport
 * Coordinator the server limits every report to their own trucks.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Box, Button, ButtonBase, CircularProgress, InputAdornment, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AssessmentIcon from '@mui/icons-material/AssessmentOutlined';
import SearchIcon from '@mui/icons-material/Search';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonthOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import VerifiedIcon from '@mui/icons-material/VerifiedOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import PersonOffIcon from '@mui/icons-material/PersonOffOutlined';
import ReportIcon from '@mui/icons-material/ReportProblemOutlined';
import LocalPoliceIcon from '@mui/icons-material/LocalPoliceOutlined';
import MenuBookIcon from '@mui/icons-material/MenuBookOutlined';
import LocalGasStationIcon from '@mui/icons-material/LocalGasStationOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import AltRouteIcon from '@mui/icons-material/AltRouteOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import SwapHorizIcon from '@mui/icons-material/SwapHorizOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import TableChartIcon from '@mui/icons-material/TableChartOutlined';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import WorkspacePremiumIcon from '@mui/icons-material/WorkspacePremiumOutlined';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import GroupAddIcon from '@mui/icons-material/GroupAddOutlined';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import { api } from '../../api/client.js';
import { SearchableTruckSelect } from '../../components/fleet/SearchableTruckSelect.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { blobErrorMessage, downloadBlob } from '../../utils/downloadBlob.js';
import { pageSx } from './_ui.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { PageTitle } from '../../components/dashboard/FigureTile.jsx';
import { useBrand } from '../../theme/brand.js';

export const REPORTS = [
  { key: 'trip-safety', title: 'Trip Safety & Driver Performance', group: 'Safety & Compliance', period: true, icon: HealthAndSafetyIcon, about: 'Each driver\'s safaris, safety events and score.' },
  { key: 'truck-compliance', title: 'Truck Compliance Register', group: 'Safety & Compliance', complianceOwnerType: 'VEHICLE', icon: VerifiedIcon, about: 'Every truck document, its expiry and status today.' },
  { key: 'trailer-compliance', title: 'Trailer Compliance Register', group: 'Safety & Compliance', complianceOwnerType: 'TRAILER', icon: RvHookupIcon, about: 'Every trailer document, its expiry and status today.' },
  { key: 'driver-violations', title: 'Driver Violation Summary', group: 'Safety & Compliance', period: true, icon: PersonOffIcon, about: 'Violations by driver: what, when and how often.' },
  { key: 'truck-violations', title: 'Truck Violation Summary', group: 'Safety & Compliance', period: true, icon: ReportIcon, about: 'Violations by truck over the period.' },
  { key: 'road-patrol-findings', title: 'Road Patrol Findings', group: 'Safety & Compliance', period: true, icon: LocalPoliceIcon, about: 'What patrols found on the road, and what was done.' },
  { key: 'vehicle-logbook', title: 'Vehicle Fuel, Oil & Repair Logbook', group: 'Cost & Maintenance', period: true, icon: MenuBookIcon, about: 'Fuel, oil and repairs per truck, entry by entry.' },
  { key: 'fuel-efficiency', title: 'Fuel Efficiency Report', group: 'Cost & Maintenance', period: true, icon: LocalGasStationIcon, about: 'Litres per km by truck and route, against the plan.' },
  { key: 'repair-cost', title: 'Repair Cost Report', group: 'Cost & Maintenance', period: true, icon: PaidIcon, about: 'What repairs cost, by truck and by job.' },
  { key: 'maintenance-history', title: 'Maintenance History', group: 'Cost & Maintenance', period: true, truck: true, icon: HistoryIcon, about: 'Services and repairs done. Can be narrowed to one truck.' },
  { key: 'trip-movement', title: 'Trip Movement & Status Report', group: 'Operations', period: true, icon: AltRouteIcon, about: 'Every trip in one sheet: truck, driver, client, cargo, where it is now, and the date of each step: loading, dispatch, border in and out, offloading.' },
  { key: 'vehicle-register', title: 'Fleet Vehicle Register', group: 'Operations', icon: LocalShippingIcon, about: 'Every truck with its trailer, driver and status.' },
  { key: 'trips', title: 'Trip Operations Report', group: 'Operations', period: true, icon: RouteIcon, about: 'Safaris with routes, dates of each step and tonnage.' },
  { key: 'coordinator-capacity', title: 'TC Capacity Report', group: 'Coordination', icon: GroupsIcon, about: 'Each coordinator\'s trucks against their limit.' },
  { key: 'handovers', title: 'Responsibility Handover Report', group: 'Coordination', period: true, icon: SwapHorizIcon, about: 'Who covered whose trucks, when and why.' },
  // Special duty reports: only for the person holding that duty (and Super Admin).
  { key: 'fleet-additions', title: 'Fleet Additions Report', group: 'Special duty', duty: 'fleet.register.view', period: true, icon: Inventory2Icon, about: 'Trucks and trailers added: when, by whom, their TC or truck, driver and compliance documents.' },
  { key: 'driver-pool', title: 'Driver Pool Report', group: 'Special duty', duty: 'fleet.driver.pool.manage', period: true, icon: GroupAddIcon, about: 'Drivers added in the period, the reserve pool now, and drivers who cannot sign in yet.' },
  { key: 'driver-exchanges', title: 'Driver Exchange Report', group: 'Special duty', duty: 'fleet.driver.pool.manage', period: true, icon: SwapHorizIcon, about: 'Every driver change on a truck: who came off, where they went, who went on, and why.' },
];

/** The reports a person may see: the standard ones with Fleet report access, each duty report only with its duty. Exported for the tests. */
export function visibleReports(can, { isTc = false } = {}) {
  return REPORTS.filter((r) => (r.duty ? can(r.duty) : can('fleet.report.view') && !(isTc && r.key === 'coordinator-capacity')));
}
const GROUPS = [
  ['Safety & Compliance', HealthAndSafetyIcon, '#16a34a'],
  ['Cost & Maintenance', BuildIcon, '#d97706'],
  ['Operations', RouteIcon, '#2563eb'],
  ['Coordination', GroupsIcon, '#db2777'],
  ['Special duty', WorkspacePremiumIcon, '#0d9488'],
];
const FORMATS = [['pdf', 'PDF', PictureAsPdfIcon, '#dc2626'], ['docx', 'Word', DescriptionIcon, '#2563eb'], ['xlsx', 'Excel', TableChartIcon, '#16a34a']];

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** The quick periods above the reports. Exported for the tests. */
export function quickRanges(now = new Date()) {
  const y = now.getFullYear(); const m = now.getMonth();
  return [
    ['month', 'This month', iso(new Date(y, m, 1)), iso(now)],
    ['last', 'Last month', iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))],
    ['30', 'Last 30 days', iso(new Date(now.getTime() - 29 * 864e5)), iso(now)],
    ['quarter', 'This quarter', iso(new Date(y, Math.floor(m / 3) * 3, 1)), iso(now)],
    ['year', 'This year', iso(new Date(y, 0, 1)), iso(now)],
  ];
}
const fieldSx = { '& .MuiOutlinedInput-root': { borderRadius: '12px', bgcolor: 'background.paper' } };

export default function FleetReports() {
  const B = useBrand();
  const { toast } = useToast();
  const { user } = useAuth();
  const isTc = String(user?.role || '').toUpperCase() === 'TRANSPORT_COORDINATOR';
  const [vehicles, setVehicles] = useState([]);
  const [vehicleId, setVehicleId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [busy, setBusy] = useState('');
  const [group, setGroup] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    api.get('/fleet/vehicles', { _silent: true }).then((response) => setVehicles(response.data?.data || [])).catch(() => {});
  }, []);

  const { can } = useFleetPermissions();
  const visible = useMemo(() => visibleReports(can, { isTc }), [can, isTc]);
  const shownGroups = GROUPS.filter(([g]) => visible.some((r) => r.group === g));
  const q = query.trim().toLowerCase();
  const shown = visible.filter((r) => (!group || r.group === group) && (!q || `${r.title} ${r.about} ${r.group}`.toLowerCase().includes(q)));
  const grouped = GROUPS.map(([g, Icon, color]) => ({ group: g, Icon, color, reports: shown.filter((r) => r.group === g) })).filter((x) => x.reports.length);
  const ranges = quickRanges();
  const activeRange = ranges.find((r) => r[2] === dateFrom && r[3] === dateTo)?.[0];
  const periodText = dateFrom || dateTo
    ? `${dateFrom ? new Date(dateFrom).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'the start'} – ${dateTo ? new Date(dateTo).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'today'}`
    : 'All dates';

  const exportOne = async (report, format) => {
    setBusy(`${report.key}-${format}`);
    try {
      const params = {
        report: report.key,
        format,
        ...(report.key === 'maintenance-history' && vehicleId ? { vehicleId } : {}),
        ...(report.period && dateFrom ? { dateFrom } : {}),
        ...(report.period && dateTo ? { dateTo } : {}),
      };
      const response = report.complianceOwnerType
        ? await api.get(`/fleet/compliance/export.${format}`, { params: { ownerType: report.complianceOwnerType }, responseType: 'blob' })
        : await api.get('/fleet/reports/export', { params, responseType: 'blob' });
      downloadBlob(response.data, `${report.key}-${Date.now()}.${format}`);
      toast.success(`${report.title} downloaded`);
    } catch (error) {
      toast.error(await blobErrorMessage(error, 'Could not generate report'));
    } finally {
      setBusy('');
    }
  };


  return (
    <Box sx={pageSx}>
      {/* ── Title, as on the dashboards ── */}
      <PageTitle icon={AssessmentIcon} title={isTc ? 'Fleet Reports · My Trucks' : 'Fleet Reports'}
        lede={`${visible.length} reports, each as a branded PDF, Word document or Excel sheet.`} />
      {isTc && (
        <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mb: 1.75, px: 1.5, py: 1, borderRadius: '14px', bgcolor: alpha(B.main, 0.06), border: '1px solid', borderColor: alpha(B.main, 0.15), color: 'text.secondary' }}>
          <InfoIcon sx={{ fontSize: 19, mt: 0.1, color: B.main }} />
          <Typography sx={{ fontSize: 13 }}>Every report covers only your trucks: the ones assigned to you and any you have accepted on handover. Trucks you have handed to another coordinator are left out until they come back.</Typography>
        </Stack>
      )}

      {/* ── Sections ── */}
      <Box sx={{ display: 'grid', gap: 1.25, mb: 1.75, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0,1fr))', md: `repeat(${shownGroups.length + 1}, minmax(0,1fr))` } }}>
        {[['', LayersIcon, B.main], ...shownGroups].map(([g, Icon, color]) => {
          const count = visible.filter((r) => !g || r.group === g).length;
          if (!count) return null;
          const on = group === g;
          return (
            <ButtonBase key={g || 'all'} onClick={() => setGroup(on && g ? '' : g)} aria-pressed={on}
              sx={{ justifyContent: 'flex-start', gap: 1.5, p: 1.5, borderRadius: '18px', textAlign: 'left', minWidth: 0, background: `linear-gradient(135deg, ${alpha(color, 0.09)}, ${alpha(color, 0.02)})`, border: '1.5px solid', borderColor: on ? color : alpha(color, 0.15), boxShadow: on ? `0 12px 24px -18px ${color}` : 'none', transition: 'transform .15s', '&:hover': { transform: 'translateY(-2px)' } }}>
              <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.13), flexShrink: 0 }}><Icon sx={{ fontSize: 25 }} /></Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 24, fontWeight: 900, lineHeight: 1.05 }}>{count}</Typography>
                <Typography sx={{ fontSize: 13, fontWeight: 800 }} noWrap>{g || 'All reports'}</Typography>
              </Box>
            </ButtonBase>
          );
        })}
      </Box>

      {/* ── Period and filters ── */}
      <Box sx={{ mb: 2, p: 2, borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)' }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ md: 'center' }} sx={{ mb: 1.5 }}>
          <Stack direction="row" spacing={1} alignItems="center">
            <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', color: B.main, bgcolor: alpha(B.main, 0.1) }}><CalendarMonthIcon fontSize="small" /></Box>
            <Box>
              <Typography sx={{ fontSize: 15, fontWeight: 850 }}>Report period</Typography>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{periodText} · applies to reports marked "Uses period"</Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={0.75} sx={{ overflowX: 'auto', pb: 0.25 }}>
            {ranges.map(([k, label, from, to]) => {
              const on = activeRange === k;
              return <ButtonBase key={k} onClick={() => { setDateFrom(from); setDateTo(to); }} aria-pressed={on} sx={{ flexShrink: 0, px: 1.4, height: 34, borderRadius: 99, fontSize: 13, fontWeight: 800, border: '1px solid', borderColor: on ? B.main : 'divider', bgcolor: on ? B.main : 'background.paper', color: on ? '#fff' : 'text.primary' }}>{label}</ButtonBase>;
            })}
          </Stack>
        </Stack>
        <Box sx={{ display: 'grid', gap: 1.25, alignItems: 'start', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: '1fr 1fr 1.6fr auto' } }}>
          <TextField size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={dateFrom} inputProps={{ max: dateTo || undefined }} onChange={(e) => setDateFrom(e.target.value)} sx={fieldSx} />
          <TextField size="small" type="date" label="To" InputLabelProps={{ shrink: true }} value={dateTo} inputProps={{ min: dateFrom || undefined }} onChange={(e) => setDateTo(e.target.value)} sx={fieldSx} />
          <SearchableTruckSelect vehicles={vehicles} value={vehicleId} onChange={setVehicleId} allowAll label="One truck (Maintenance History)" helperText="Optional: narrows the Maintenance History report only" />
          <Button onClick={() => { setDateFrom(''); setDateTo(''); setVehicleId(''); }} disabled={!dateFrom && !dateTo && !vehicleId} sx={{ height: 40, textTransform: 'none', fontWeight: 750, borderRadius: '10px' }}>Clear</Button>
        </Box>
      </Box>

      <TextField fullWidth size="small" placeholder="Find a report…" value={query} onChange={(e) => setQuery(e.target.value)} sx={{ mb: 2 }}
        inputProps={{ 'aria-label': 'Find a report' }}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px', height: 44, bgcolor: 'background.paper' } }} />

      {/* ── Reports ── */}
      {!grouped.length ? (
        <Typography sx={{ py: 6, textAlign: 'center', color: 'text.secondary' }}>No report matches.</Typography>
      ) : (
        <Stack spacing={2.5}>
          {grouped.map(({ group: g, Icon, color, reports }) => (
            <Box key={g}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.25, px: 0.5 }}>
                <Box sx={{ width: 30, height: 30, borderRadius: '9px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.12) }}><Icon sx={{ fontSize: 18 }} /></Box>
                <Typography sx={{ fontSize: 16, fontWeight: 850 }}>{g}</Typography>
                <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>· {reports.length}</Typography>
              </Stack>
              <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(3, minmax(0,1fr))' } }}>
                {reports.map((r) => (
                  <Box key={r.key} sx={{ p: 2, borderRadius: '20px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', display: 'flex', flexDirection: 'column', gap: 1.25, boxShadow: '0 14px 30px -28px rgba(15,23,42,.5)', transition: 'transform .15s, box-shadow .15s, border-color .15s', '&:hover': { transform: 'translateY(-2px)', borderColor: alpha(color, 0.4), boxShadow: `0 18px 34px -26px ${color}` } }}>
                    <Stack direction="row" spacing={1.25} alignItems="flex-start">
                      <Box sx={{ width: 44, height: 44, borderRadius: '13px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.1), flexShrink: 0 }}><r.icon /></Box>
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Typography sx={{ fontSize: 14.5, fontWeight: 850, lineHeight: 1.3 }}>{r.title}</Typography>
                        <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.25 }}>{r.about}</Typography>
                      </Box>
                    </Stack>
                    <Stack direction="row" spacing={0.6} flexWrap="wrap" useFlexGap>
                      {r.period
                        ? <Tooltip title={periodText}><Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.4, px: 0.9, py: 0.25, borderRadius: 99, fontSize: 11.5, fontWeight: 800, color: B.main, bgcolor: alpha(B.main, 0.08) }}><CalendarMonthIcon sx={{ fontSize: 14 }} />Uses period</Box></Tooltip>
                        : <Box component="span" sx={{ px: 0.9, py: 0.25, borderRadius: 99, fontSize: 11.5, fontWeight: 800, color: 'text.secondary', bgcolor: (t) => alpha(t.palette.text.primary, 0.05) }}>As of today</Box>}
                      {r.truck && vehicleId && <Box component="span" sx={{ px: 0.9, py: 0.25, borderRadius: 99, fontSize: 11.5, fontWeight: 800, color: B.main, bgcolor: alpha(B.main, 0.08) }}>One truck</Box>}
                    </Stack>
                    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 0.75, mt: 'auto' }}>
                      {FORMATS.map(([fmt, label, FIcon, c]) => {
                        const running = busy === `${r.key}-${fmt}`;
                        return (
                          <ButtonBase key={fmt} disabled={!!busy} onClick={() => exportOne(r, fmt)} aria-label={`Download ${r.title} as ${label}`}
                            sx={{ gap: 0.6, height: 38, borderRadius: '11px', fontSize: 13, fontWeight: 800, color: c, bgcolor: alpha(c, 0.08), border: '1px solid', borderColor: alpha(c, 0.2), opacity: busy && !running ? 0.5 : 1, '&:hover': { bgcolor: alpha(c, 0.14) } }}>
                            {running ? <CircularProgress size={15} sx={{ color: c }} /> : <FIcon sx={{ fontSize: 17 }} />}{label}
                          </ButtonBase>
                        );
                      })}
                    </Box>
                  </Box>
                ))}
              </Box>
            </Box>
          ))}
        </Stack>
      )}
    </Box>
  );
}

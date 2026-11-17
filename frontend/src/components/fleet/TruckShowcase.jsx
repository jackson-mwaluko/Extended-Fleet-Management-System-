/*
 * The truck page's showcase: a 3D truck you can turn, beside what the system
 * knows about this particular truck.
 *
 * The 3D truck itself is Truck3DViewer, shared with anywhere else that shows
 * one truck; this page hands it the truck's and the trailer's registrations,
 * which it paints onto the plates and the trailer sides.
 *
 * Every part of the 3D truck can be clicked: the part opens beside the truck
 * with its condition, open defects and history (TruckComponentPanel), and
 * parts with open defects are coloured on the truck itself.
 *
 * Every figure comes from the truck's own records. Engine hours and fuel level
 * need telemetry the fleet does not have yet, so those tiles say "Coming soon"
 * rather than inventing a number.
 */
import { cardShadow } from '../../theme/tokens.js';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Box, Button, ButtonBase, Chip, Stack, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import MonitorHeartIcon from '@mui/icons-material/MonitorHeartOutlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import EventIcon from '@mui/icons-material/EventOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import ViewInArIcon from '@mui/icons-material/ViewInArOutlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAltOutlined';
import ReportIcon from '@mui/icons-material/ReportProblemOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import QrCode2Icon from '@mui/icons-material/QrCode2Outlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import ErrorIcon from '@mui/icons-material/ErrorOutline';
import HelpIcon from '@mui/icons-material/HelpOutline';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import Truck3DViewer from './Truck3DViewer.jsx';
import TruckComponentPanel, { partAreas } from './TruckComponentPanel.jsx';
import { STATUS, TWINS, healthSummary, statusOf } from './truckComponents.js';
import { reportDefectLink, useOpenPart, useTruckParts } from './TruckTwinWorkspace.jsx';

export { reportDefectLink };
export { TRUCK_MODEL, VIEWS } from './Truck3DViewer.jsx';

const DAY = 24 * 60 * 60 * 1000;
const fmtDate = (value) => (value ? new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null);
const pretty = (s) => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
const num = (v) => (v == null || v === '' ? null : Number(v));

/**
 * A document's state in a few words, from the truck's compliance row.
 * Looks the requirement up by name, since each company names its own.
 */
export function documentStatus(items = [], pattern) {
  const item = items.find((i) => pattern.test(`${i.typeCode || ''} ${i.kind || ''} ${i.label || ''}`));
  if (!item) return null;
  const expiry = fmtDate(item.document?.expiryDate);
  const tone = item.status === 'VALID' ? 'success' : item.status === 'EXPIRING' || item.status === 'UNVERIFIED' ? 'warning' : 'error';
  const word = { VALID: 'Valid', EXPIRING: 'Expiring', EXPIRED: 'Expired', MISSING: 'Missing', REJECTED: 'Rejected', UNVERIFIED: 'Unverified' }[item.status] || pretty(item.status);
  return { label: item.label, tone, text: expiry ? `${word} (exp: ${expiry})` : word };
}

/**
 * The next preventive service, from the truck's maintenance plans: each plan
 * is due an interval after its last service, by date, by distance, or both.
 * The soonest one wins. Returns null when no plan says anything.
 */
export function nextService(plans = [], odometer = null, now = new Date()) {
  const odo = num(odometer);
  const candidates = [];
  for (const plan of plans) {
    if (plan.isActive === false) continue;
    if (plan.intervalDays && plan.lastServiceDate) {
      const due = new Date(new Date(plan.lastServiceDate).getTime() + plan.intervalDays * DAY);
      candidates.push({ task: plan.taskName, due, days: Math.ceil((due - now) / DAY), score: (due - now) / DAY });
    }
    if (plan.intervalKm && plan.lastServiceKm != null && odo != null) {
      const left = Math.round(num(plan.lastServiceKm) + plan.intervalKm - odo);
      // ~400 km a day, only to rank a distance against a date.
      candidates.push({ task: plan.taskName, kmLeft: left, score: left / 400 });
    }
  }
  if (!candidates.length) return null;
  const next = candidates.sort((a, b) => a.score - b.score)[0];
  if (next.due) {
    const overdue = next.days < 0;
    return {
      task: next.task, overdue,
      text: overdue ? `Overdue by ${-next.days} days` : `${fmtDate(next.due)} (${next.days} days)`,
      short: overdue ? 'Overdue' : `${next.days} days`,
      tone: overdue ? 'error' : next.days <= 14 ? 'warning' : 'success',
    };
  }
  const overdue = next.kmLeft < 0;
  return {
    task: next.task, overdue,
    text: overdue ? `Overdue by ${(-next.kmLeft).toLocaleString()} km` : `In ${next.kmLeft.toLocaleString()} km`,
    short: overdue ? 'Overdue' : `${next.kmLeft.toLocaleString()} km`,
    tone: overdue ? 'error' : next.kmLeft <= 2000 ? 'warning' : 'success',
  };
}

/** Workshop spend on this truck since 1 January. */
export function costThisYear(jobs = [], now = new Date()) {
  const year = now.getFullYear();
  return jobs
    .filter((job) => new Date(job.completedAt || job.createdAt || 0).getFullYear() === year)
    .reduce((sum, job) => sum + Number(job.totalCost || 0), 0);
}

const NOT_RUN = new Set(['DRAFT', 'AWAITING_APPROVAL', 'OFFERED_TO_DRIVER', 'CANCELLED', 'DECLINED']);
const FINISHED = new Set(['COMPLETED', 'CLOSED']);

/**
 * Share of this month the truck has spent on a trip: departure to arrival
 * (or to now, for the trip it is on), overlapping trips counted once.
 */
export function utilizationThisMonth(trips = [], now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const end = now.getTime();
  if (end <= start) return null;
  const spans = trips
    .filter((t) => t.actualDeparture && !NOT_RUN.has(String(t.status || '').toUpperCase()))
    .map((t) => {
      const from = new Date(t.actualDeparture).getTime();
      const to = t.actualArrival ? new Date(t.actualArrival).getTime()
        : FINISHED.has(String(t.status || '').toUpperCase()) ? new Date(t.updatedAt || t.actualDeparture).getTime() : end;
      return [Math.max(from, start), Math.min(to, end)];
    })
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0]);
  let covered = 0; let reach = start;
  for (const [a, b] of spans) {
    const from = Math.max(a, reach);
    if (b > from) { covered += b - from; reach = b; }
  }
  return Math.round((covered / (end - start)) * 100);
}

/** TZS 24.8M — money the way it is said in a meeting. */
export function compactMoney(value, currency = 'TZS') {
  const n = Number(value || 0);
  const abs = Math.abs(n);
  const [div, unit] = abs >= 1e9 ? [1e9, 'B'] : abs >= 1e6 ? [1e6, 'M'] : abs >= 1e3 ? [1e3, 'K'] : [1, ''];
  const shown = div === 1 ? Math.round(n).toLocaleString() : `${Number((n / div).toFixed(n / div >= 100 ? 0 : 1))}${unit}`;
  return `${currency} ${shown}`;
}


function Dot({ tone, children }) {
  return (
    <Stack direction="row" spacing={0.7} alignItems="center" component="span">
      <Box component="span" sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: `${tone}.main`, flexShrink: 0 }} />
      <Box component="span" sx={{ color: tone === 'success' ? 'success.main' : 'text.primary' }}>{children}</Box>
    </Stack>
  );
}

/** A card on the overview, with its title and an optional action. */
function Card2({ icon: Icon, title, action, children, sx }) {
  return (
    <Box sx={{
      p: 2.25, borderRadius: '16px', bgcolor: 'background.paper', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7),
      boxShadow: cardShadow, minWidth: 0, ...sx,
    }}
    >
      {(title || action) && (
        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1.5 }}>
          <Stack direction="row" spacing={1.1} alignItems="center" sx={{ minWidth: 0 }}>
            {Icon && <Icon sx={{ fontSize: 22, color: 'primary.main' }} />}
            <Typography sx={{ fontWeight: 850, fontSize: 16.5, letterSpacing: '-0.01em' }} noWrap>{title}</Typography>
          </Stack>
          {action}
        </Stack>
      )}
      {children}
    </Box>
  );
}

function SmallButton({ children, onClick, icon }) {
  return (
    <Button size="small" variant="outlined" startIcon={icon} onClick={onClick} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 750, px: 1.5, py: 0.25, flexShrink: 0 }}>{children}</Button>
  );
}

/** A label and its value, in the two-column information grids. */
function Field({ label, children }) {
  return (
    <Stack direction="row" spacing={1.5} alignItems="baseline" sx={{ py: 0.7, borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.5), minWidth: 0 }}>
      <Typography sx={{ fontSize: 12.5, color: 'text.secondary', width: '44%', flexShrink: 0 }} noWrap>{label}</Typography>
      <Box sx={{ fontSize: 13.5, fontWeight: 700, minWidth: 0, wordBreak: 'break-word' }}>{children ?? '—'}</Box>
    </Stack>
  );
}

function Check({ ok, children }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      {ok === null
        ? <HelpIcon sx={{ fontSize: 19, color: 'text.disabled' }} />
        : ok ? <CheckCircleIcon sx={{ fontSize: 19, color: STATUS.GOOD.hex }} /> : <WarningIcon sx={{ fontSize: 19, color: STATUS.WARNING.hex }} />}
      <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>{children}</Typography>
    </Stack>
  );
}

/**
 * Truck health, as in the design: a condition ring, four plain checks, the
 * truck's status and its parts by condition. Parts in trouble are listed and
 * open on a click; every part can be browsed by area.
 */
function HealthOverview({ data, loading, twin, onSelect, service, ready, status, onChangeModel }) {
  const [browse, setBrowse] = useState(false);
  const [area, setArea] = useState(null);
  const states = data?.states || {};
  const { counts, attention } = healthSummary(states, twin);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const issues = counts.CRITICAL + counts.WARNING + counts.UNDER_REPAIR;
  const condition = total ? Math.round(((total - issues) / total) * 100) : 100;
  const tone = issues === 0 ? STATUS.GOOD.hex : counts.CRITICAL ? STATUS.CRITICAL.hex : STATUS.WARNING.hex;
  const areas = partAreas(states, twin);
  const tiles = [
    ['CRITICAL', 'Critical', ErrorIcon],
    ['WARNING', 'Needs Attention', WarningIcon],
    ['UNDER_REPAIR', 'In Workshop', BuildIcon],
    ['GOOD', 'Good', CheckCircleIcon],
  ];
  return (
    <Card2 title="Truck Health" icon={MonitorHeartIcon}>
      <Stack direction="row" spacing={2.25} alignItems="center">
        <Box sx={{ position: 'relative', width: 116, height: 116, flexShrink: 0, borderRadius: '50%', background: loading ? '#e5e7eb' : `conic-gradient(${tone} 0deg ${condition * 3.6}deg, ${alpha(tone, 0.15)} ${condition * 3.6}deg 360deg)` }}>
          <Box sx={{ position: 'absolute', inset: 11, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
            <Box>
              <Typography sx={{ fontSize: 26, fontWeight: 900, lineHeight: 1, color: tone }}>{loading ? '…' : `${condition}%`}</Typography>
              <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: tone }}>{issues ? 'Attention' : 'Operational'}</Typography>
            </Box>
          </Box>
        </Box>
        <Stack spacing={1}>
          <Check ok={issues === 0}>{issues ? `${issues} part${issues === 1 ? '' : 's'} need attention` : 'No open defects'}</Check>
          <Check ok={counts.NOT_INSPECTED === 0}>{counts.NOT_INSPECTED ? `${counts.NOT_INSPECTED} parts not inspected yet` : 'All parts inspected'}</Check>
          <Check ok={service ? !service.overdue : null}>{service ? (service.overdue ? 'Service overdue' : 'No service overdue') : 'No service plan set'}</Check>
          <Check ok={ready}>{ready === null ? 'Journey readiness unknown' : ready ? 'Ready for journey' : 'Not ready for a journey'}</Check>
        </Stack>
      </Stack>

      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 2, pt: 1.75, borderTop: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6) }}>
        <Typography sx={{ fontSize: 14, fontWeight: 800 }}>Vehicle Status</Typography>
        <Dot tone={status === 'AVAILABLE' ? 'success' : status === 'UNDER_MAINTENANCE' ? 'warning' : 'info'}>{pretty(status)}</Dot>
      </Stack>
      <Box sx={{ display: 'grid', gap: 1, mt: 1.25, gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
        {tiles.map(([key, label, Icon]) => (
          <Box key={key} sx={{ p: 1.1, borderRadius: '12px', bgcolor: alpha(STATUS[key].hex, 0.08), border: '1px solid', borderColor: alpha(STATUS[key].hex, counts[key] ? 0.45 : 0.15) }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between">
              <Icon sx={{ fontSize: 19, color: STATUS[key].hex }} />
              <Typography sx={{ fontSize: 17, fontWeight: 900, color: counts[key] ? STATUS[key].hex : 'text.secondary' }}>{loading ? '·' : counts[key]}</Typography>
            </Stack>
            <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: STATUS[key].hex, mt: 0.5, lineHeight: 1.2 }}>{label}</Typography>
          </Box>
        ))}
      </Box>

      {!loading && attention.length > 0 && (
        <Stack spacing={0.6} sx={{ mt: 1.5 }}>
          {attention.slice(0, 4).map((part) => {
            const st = STATUS[statusOf(states, part.code)];
            return (
              <ButtonBase key={part.code} onClick={() => onSelect(part)} sx={{ justifyContent: 'space-between', px: 1.2, py: 0.8, borderRadius: '10px', border: '1px solid', borderColor: alpha(st.hex, 0.3), bgcolor: alpha(st.hex, 0.06) }}>
                <Typography sx={{ fontSize: 13.5, fontWeight: 750 }} noWrap>{part.name}</Typography>
                <Typography sx={{ fontSize: 12, fontWeight: 750, color: st.hex }}>{st.label}</Typography>
              </ButtonBase>
            );
          })}
        </Stack>
      )}

      {!loading && (
        <Button fullWidth size="small" onClick={() => setBrowse((b) => !b)} aria-expanded={browse} endIcon={<ExpandMoreIcon sx={{ transform: browse ? 'rotate(180deg)' : 'none', transition: 'transform .2s ease' }} />}
          sx={{ mt: 1.25, justifyContent: 'space-between', textTransform: 'none', fontWeight: 750, borderRadius: '12px', color: 'text.secondary', bgcolor: (t) => alpha(t.palette.text.primary, 0.035) }}
        >
          Browse all {total} parts by area
        </Button>
      )}
      {browse && (
        <Stack spacing={0.6} sx={{ mt: 1 }}>
          {areas.map((a) => (
            <Box key={a.key} sx={{ borderRadius: '10px', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7) }}>
              <ButtonBase onClick={() => setArea(area === a.key ? null : a.key)} aria-expanded={area === a.key} sx={{ width: '100%', justifyContent: 'space-between', px: 1.2, py: 0.75 }}>
                <Typography sx={{ fontSize: 13.5, fontWeight: 750 }}>{a.key} <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600 }}>· {a.parts.length}</Box></Typography>
                <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: STATUS[a.worst].hex }} />
              </ButtonBase>
              {area === a.key && (
                <Stack direction="row" flexWrap="wrap" useFlexGap spacing={0.6} sx={{ px: 1.2, pb: 1 }}>
                  {a.parts.map(({ part, status: st }) => (
                    <Chip key={part.code} size="small" clickable onClick={() => onSelect(part)} label={part.name} sx={{ fontWeight: 700, borderRadius: '8px', bgcolor: alpha(STATUS[st].hex, 0.1) }} />
                  ))}
                </Stack>
              )}
            </Box>
          ))}
          {onChangeModel && TWINS.length > 1 && <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>The 3D model can be changed from the SHEQ or compliance Truck 360 view.</Typography>}
        </Stack>
      )}
    </Card2>
  );
}

/** Six things to do with the truck — only the ones this person may do. */
function QuickActions({ actions = {} }) {
  const tiles = [
    ['Allocate to Trip', PersonAddIcon, actions.assign, actions.assignHint],
    ['Edit Truck', EditIcon, actions.edit],
    ['Report a Defect', ReportIcon, actions.report],
    ['View History', HistoryIcon, actions.history],
    ['QR Code', QrCode2Icon, actions.qr],
    ['Service / Maintenance', BuildIcon, actions.service],
  ];
  return (
    <Card2 title="Quick Actions">
      <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        {tiles.map(([label, Icon, run, hint]) => (
          <Tooltip key={label} title={!run && hint ? hint : ''}>
            <span>
              <ButtonBase
                disabled={!run} onClick={run || undefined}
                sx={{
                  width: '100%', minHeight: 84, flexDirection: 'column', gap: 0.75, p: 1, borderRadius: '14px', textAlign: 'center',
                  border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.8), opacity: run ? 1 : 0.45,
                  transition: 'border-color .15s ease, transform .15s ease, box-shadow .15s ease',
                  '&:hover': { borderColor: 'primary.main', transform: 'translateY(-2px)', boxShadow: (t) => `0 10px 20px -14px ${t.palette.primary.main}` },
                }}
              >
                <Icon sx={{ fontSize: 26, color: 'primary.main' }} />
                <Typography sx={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.2 }}>{label}</Typography>
              </ButtonBase>
            </span>
          </Tooltip>
        ))}
      </Box>
    </Card2>
  );
}

/**
 * Where the truck is. The fleet has no GPS feed yet, so this says honestly
 * what is known — the trip it is on, the tracking devices linked to it and
 * when they last reported — rather than drawing a map with no position on it.
 */
function LiveLocation({ trip, technology = [], onTelemetry, waiting }) {
  const lastSeen = technology.map((t) => t.lastTelemetryAt).filter(Boolean).sort().pop();
  const online = lastSeen && Date.now() - new Date(lastSeen).getTime() < 30 * 60 * 1000;
  const route = trip ? [trip.origin || trip.loadingPoint, trip.destination || trip.offloadingPoint].filter(Boolean).join(' → ') : null;
  return (
    <Card2
      title="Live Location" icon={PlaceIcon}
      action={<Box sx={{ px: 1.1, py: 0.3, borderRadius: 999, fontSize: 12, fontWeight: 800, color: online ? STATUS.GOOD.hex : 'text.secondary', bgcolor: online ? alpha(STATUS.GOOD.hex, 0.12) : (t) => alpha(t.palette.text.primary, 0.06) }}>{online ? '● Online' : technology.length ? '● Offline' : 'No tracker'}</Box>}
    >
      <Stack spacing={1}>
        <Field label="Now">{waiting || (route ? `On a trip · ${route}` : 'Not on a trip')}</Field>
        <Field label="Tracking devices">{technology.length ? `${technology.length} linked` : 'None linked'}</Field>
        <Field label="Last signal">{lastSeen ? fmtDate(lastSeen) : 'No signal recorded'}</Field>
      </Stack>
      <Box sx={{
        mt: 1.5, height: 92, borderRadius: '14px', display: 'grid', placeItems: 'center', textAlign: 'center', px: 2,
        background: (t) => `repeating-linear-gradient(45deg, ${alpha(t.palette.primary.main, 0.04)} 0 10px, transparent 10px 20px)`,
        border: '1px dashed', borderColor: (t) => alpha(t.palette.primary.main, 0.25),
      }}
      >
        <Box>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>The map appears here once a GPS feed is connected.</Typography>
          {onTelemetry && <Button size="small" onClick={onTelemetry} sx={{ textTransform: 'none', fontWeight: 750, mt: 0.25 }}>Open telemetry</Button>}
        </Box>
      </Box>
    </Card2>
  );
}

const ACTIVITY_ICON = { TRIP: RouteIcon, JOB: BuildIcon, CASE: ReportIcon, DOCUMENT: DescriptionIcon, ODOMETER: SpeedIcon, TECHNOLOGY: PlaceIcon, HOLD: WarningIcon };

function RecentActivity({ timeline = [], onAll, waiting, navigate }) {
  return (
    <Card2 title="Recent Activity" icon={HistoryIcon} action={onAll && <Button size="small" onClick={onAll} sx={{ textTransform: 'none', fontWeight: 750 }}>View All</Button>}>
      {waiting ? <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{waiting}</Typography> : !timeline.length ? (
        <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Nothing has happened on this truck yet.</Typography>
      ) : (
        <Stack spacing={0} sx={{ position: 'relative', '&::before': { content: '""', position: 'absolute', left: 15, top: 10, bottom: 10, width: 2, bgcolor: (t) => alpha(t.palette.divider, 0.9) } }}>
          {timeline.slice(0, 5).map((e, i) => {
            const Icon = ACTIVITY_ICON[e.type] || HistoryIcon;
            return (
              <ButtonBase key={`${e.type}-${i}`} onClick={() => e.link && navigate(e.link)} sx={{ display: 'flex', width: '100%', justifyContent: 'flex-start', alignItems: 'flex-start', gap: 1.25, py: 0.9, textAlign: 'left', borderRadius: '10px', position: 'relative', '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) } }}>
                <Box sx={{ width: 32, height: 32, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: 'background.paper', border: '2px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.25) }}><Icon sx={{ fontSize: 16 }} /></Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 750 }} noWrap>{e.title}</Typography>
                  {e.detail && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap>{e.detail}</Typography>}
                  <Typography sx={{ fontSize: 11.5, color: 'text.disabled' }}>{fmtDate(e.at)}</Typography>
                </Box>
              </ButtonBase>
            );
          })}
        </Stack>
      )}
    </Card2>
  );
}

/**
 * @param vehicle      the truck's record
 * @param ops          /fleet/vehicles/:id/360 (trailer, driver, active trip, compliance, history) — may still be loading
 * @param opsState     'loading' | 'ready' | 'failed'
 * @param maintenance  /fleet/vehicles/:id/maintenance-history (summary, plans, jobs)
 * @param ready        whether the truck could go on a trip (null: not known)
 * @param actions      { assign, assignHint, edit, history, qr, service, telemetry, trailer(id), driver(id) } — each missing when not allowed
 */
export default function TruckShowcase({ vehicle, ops, opsState = 'ready', maintenance, statusChips, canEdit = false, now = new Date(), ready = null, actions = {} }) {
  const v = vehicle || {};
  const navigate = useNavigate();
  // The parts of this truck (condition, history, model) — shared with the SHEQ case page.
  const { parts, loading: partsLoading, inspect, changeModel: setModel, twin } = useTruckParts(v.id);
  const [selected, setSelected] = useState(null);
  const changeModel = async (modelKey) => { setSelected(null); await setModel(modelKey); };
  // Arriving from a link to one part (the SHEQ dashboard, ?part=ENGINE): open it.
  const [searchParams] = useSearchParams();
  useOpenPart(searchParams.get('part'), { loading: partsLoading, twin, select: setSelected });
  const items = ops?.compliance?.vehicle?.items || [];
  const roadLicence = documentStatus(items, /ROAD|LATRA|LICEN/i);
  const insurance = documentStatus(items, /INSUR/i);
  const loading = opsState === 'loading';
  const waiting = loading ? 'Loading…' : opsState === 'failed' ? 'Could not load' : null;
  const driver = ops?.driver;
  const trailer = ops?.trailer;
  const trip = ops?.activeTrip;
  const summary = maintenance?.summary || {};
  const service = nextService(maintenance?.plans || [], v.currentOdometer, now);
  const dueNow = !service && (maintenance?.duePlans || []).length > 0;
  const spentYtd = costThisYear(maintenance?.jobs || [], now);
  const vehicleType = trailer ? `Tractor Head + Trailer${trailer.trailerType ? ` (${pretty(trailer.trailerType)})` : ''}` : 'Tractor Head';
  const location = trip
    ? [trip.origin || trip.loadingPoint, trip.destination || trip.offloadingPoint].filter(Boolean).join(' → ') || 'On a trip'
    : null;
  const allActions = { ...actions, report: () => navigate(`/report?serviceArea=WORKSHOP&vehicleId=${encodeURIComponent(v.id)}`) };

  return (
    <Box sx={{ mb: 2.5 }}>
      <Box sx={{ display: 'grid', gap: 2, alignItems: 'start', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1.3fr) minmax(0, 1fr)' } }}>
        {/* ── Column 1: the truck in 3D, and its record ── */}
        <Stack spacing={2} sx={{ minWidth: 0 }}>
          <Card2 title="3D View" icon={ViewInArIcon} sx={{ p: 1.5, pt: 2 }} action={<Typography sx={{ fontSize: 12.5, color: 'text.secondary', pr: 0.5 }}>Drag to turn · click a part</Typography>}>
            <Truck3DViewer
              truckNumber={v.registrationNumber}
              // undefined until the hookup has actually been read (still loading,
              // or failed), so the trailer is left blank rather than "no trailer".
              trailerNumber={opsState === 'ready' ? trailer?.registrationNumber || null : undefined}
              twin={twin}
              componentStates={parts?.states || null}
              selectedComponent={selected}
              onSelectComponent={setSelected}
              chips={statusChips}
              // Opens still, at the front three-quarter view; 360° turns it.
              autoRotate={false}
              height={{ xs: 300, md: 400 }}
              sx={{ borderRadius: '14px' }}
            />
          </Card2>
          <Card2 title="Vehicle Information" icon={DescriptionIcon} action={actions.edit && <SmallButton icon={<EditIcon sx={{ fontSize: 16 }} />} onClick={actions.edit}>Edit</SmallButton>}>
            <Box sx={{ display: 'grid', columnGap: 3, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <Box>
                <Field label="Registration No.">{v.registrationNumber}</Field>
                <Field label="Make / Model">{[v.make, v.model].filter(Boolean).join(' ') || null}</Field>
                <Field label="Vehicle Type">{waiting || vehicleType}</Field>
                <Field label="Year">{v.year}</Field>
                <Field label="Chassis No.">{v.chassisNumber}</Field>
                <Field label="Engine No.">{v.engineNumber}</Field>
                <Field label="Owner">{v.ownerName || (v.ownershipType ? pretty(v.ownershipType) : null)}</Field>
              </Box>
              <Box>
                <Field label="Colour">{v.colour}</Field>
                <Field label="Fuel Type">{v.fuelType ? pretty(v.fuelType) : null}</Field>
                <Field label="Location">
                  {waiting || (location
                    ? <Stack direction="row" spacing={0.5} alignItems="center" component="span"><PlaceIcon sx={{ fontSize: 16 }} /><span>{location}</span></Stack>
                    : 'Not on a trip')}
                </Field>
                <Field label="Next Service">
                  {service
                    ? <Stack direction="row" spacing={0.6} alignItems="center" component="span"><EventIcon sx={{ fontSize: 16, color: `${service.tone}.main` }} /><span>{service.text}</span></Stack>
                    : dueNow ? <Dot tone="error">Due now</Dot> : 'No service plan set'}
                </Field>
                <Field label={roadLicence?.label || 'Road Licence'}>{waiting || (roadLicence ? <Dot tone={roadLicence.tone}>{roadLicence.text}</Dot> : 'Not on record')}</Field>
                <Field label={insurance?.label || 'Insurance'}>{waiting || (insurance ? <Dot tone={insurance.tone}>{insurance.text}</Dot> : 'Not on record')}</Field>
                <Field label="Maintenance (YTD)">{compactMoney(spentYtd, summary.currency || 'TZS')}</Field>
              </Box>
            </Box>
          </Card2>
        </Stack>

        {/* ── Beside the 3D truck: health, trailer, driver ── */}
        <Stack spacing={2} sx={{ minWidth: 0 }}>
          {selected ? (
            <TruckComponentPanel
              part={selected}
              data={parts}
              loading={partsLoading}
              onClose={() => setSelected(null)}
              onReport={(part) => navigate(reportDefectLink(v.id, part))}
              onInspect={inspect}
              onOpenReport={(id) => navigate(`/issues/${id}`)}
            />
          ) : (
            <HealthOverview data={parts} loading={partsLoading} twin={twin} onSelect={setSelected} service={service} ready={ready} status={v.status} onChangeModel={canEdit ? changeModel : undefined} />
          )}
          <Card2 title="Trailer Information" icon={RvHookupIcon} action={trailer && actions.trailer && <SmallButton onClick={() => actions.trailer(trailer.id)}>View Trailer</SmallButton>}>
            {waiting ? <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{waiting}</Typography> : !trailer ? (
              <Typography sx={{ fontSize: 13.5, fontWeight: 700, color: 'text.secondary' }}>Not Hooked</Typography>
            ) : (
              <>
                <Field label="Trailer No."><Box component="span" sx={{ color: 'primary.main' }}>{trailer.registrationNumber}</Box></Field>
                <Field label="Make / Model">{[trailer.make, trailer.model].filter(Boolean).join(' ') || null}</Field>
                <Field label="Type">{trailer.trailerType ? pretty(trailer.trailerType) : null}</Field>
                <Field label="Year">{trailer.year}</Field>
                <Field label="Chassis No.">{trailer.chassisNumber}</Field>
                <Field label="Status">{trailer.status ? <Dot tone={trailer.status === 'AVAILABLE' || trailer.status === 'ASSIGNED' ? 'success' : 'warning'}>{pretty(trailer.status)}</Dot> : null}</Field>
              </>
            )}
          </Card2>
          <Card2 title="Driver Information" icon={PersonIcon} action={driver && actions.driver && <SmallButton onClick={() => actions.driver(driver.id)}>View Driver</SmallButton>}>
            {waiting ? <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{waiting}</Typography> : !driver ? (
              <Typography sx={{ fontSize: 13.5, fontWeight: 700, color: 'text.secondary' }}>Not Assigned</Typography>
            ) : (
              <>
                <Field label="Name">{driver.displayName}</Field>
                <Field label="Driver No.">{driver.employee?.employeeNo || null}</Field>
                <Field label="Phone">{driver.operationalPhone || driver.employee?.personalPhone || driver.externalPhone || null}</Field>
                <Field label="Licence No.">{driver.licenceNumber}</Field>
                <Field label="Status">{driver.opStatus ? <Dot tone={driver.opStatus === 'AVAILABLE' || driver.opStatus === 'ON_TRIP' ? 'success' : 'warning'}>{pretty(driver.opStatus)}</Dot> : null}</Field>
              </>
            )}
          </Card2>
        </Stack>
      </Box>

      {/* ── Full width, side by side: what to do, where it is, what happened ── */}
      <Box sx={{ display: 'grid', gap: 2, mt: 2, alignItems: 'stretch', gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(3, minmax(0, 1fr))' }, '& > *': { height: '100%' } }}>
        <QuickActions actions={allActions} />
        <LiveLocation trip={trip} technology={ops?.technology || []} onTelemetry={actions.telemetry} waiting={waiting} />
        <RecentActivity timeline={ops?.history?.timeline || []} onAll={actions.history} waiting={waiting} navigate={navigate} />
      </Box>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 2, color: 'text.secondary' }}>
        <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: opsState === 'ready' ? STATUS.GOOD.hex : 'text.disabled' }} />
        <Typography sx={{ fontSize: 12.5 }}>Last updated: {fmtDate(v.updatedAt) || '—'}</Typography>
      </Stack>
    </Box>
  );
}

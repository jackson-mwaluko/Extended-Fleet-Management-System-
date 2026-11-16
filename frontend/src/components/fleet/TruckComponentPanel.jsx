/*
 * One part of the truck, opened from the 3D truck: what condition it is in,
 * its open defects, its inspection and repair history, and the two things a
 * person standing at the truck does about it — report a defect (through the
 * ordinary Report an Issue, so photos, severity, SHEQ and the workshop all
 * apply) or record that they inspected it.
 *
 * Also the "Truck health" card: how many parts are in each condition, and the
 * ones needing attention, each a click away.
 */
import { cardShadow } from '../../theme/tokens.js';
import { useState } from 'react';
import { Alert, Box, Button, ButtonBase, Chip, IconButton, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import ReportIcon from '@mui/icons-material/ReportProblemOutlined';
import FactCheckIcon from '@mui/icons-material/FactCheckOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import PhotoIcon from '@mui/icons-material/PhotoCameraOutlined';
import HealthIcon from '@mui/icons-material/MonitorHeartOutlined';
import AllClearIcon from '@mui/icons-material/TaskAltOutlined';
import ChevronIcon from '@mui/icons-material/ChevronRight';
import ExpandIcon from '@mui/icons-material/ExpandMore';
import TyreIcon from '@mui/icons-material/TireRepairOutlined';
import CabinIcon from '@mui/icons-material/WeekendOutlined';
import LightIcon from '@mui/icons-material/LightbulbOutlined';
import TrailerIcon from '@mui/icons-material/RvHookupOutlined';
import EngineIcon from '@mui/icons-material/EngineeringOutlined';
import BrakeIcon from '@mui/icons-material/AlbumOutlined';
import { COLOURED, DEFAULT_TWIN, STATUS, TWINS, healthSummary, statusOf } from './truckComponents.js';

const when = (value) => (value ? new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const pretty = (s) => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
const CLOSED = new Set(['RESOLVED', 'CLOSED', 'REJECTED', 'CANCELLED']);
const SEVERITY_TONE = { CRITICAL: 'error', SERIOUS: 'error', MODERATE: 'warning', MINOR: 'warning' };

export function StatusPill({ status, size = 'small' }) {
  const s = STATUS[status] || STATUS.NOT_INSPECTED;
  return (
    <Chip
      size={size}
      label={s.label}
      sx={{ fontWeight: 800, borderRadius: '8px', color: '#fff', bgcolor: s.hex, '& .MuiChip-label': { px: 1 } }}
    />
  );
}

/**
 * The history of one part, newest first: inspections, defects reported and
 * the workshop jobs that repaired them.
 */
export function partHistory(code, { reports = [], checks = [] } = {}) {
  const events = [];
  for (const check of checks.filter((c) => c.componentCode === code)) {
    const where = check.source === 'POST_TRIP' ? 'Post-trip checklist' : 'Inspected';
    const sent = check.workshopJobId ? ` · sent to the workshop${check.workshopJobStatus === 'RELEASED' ? ', repaired' : ''}` : '';
    events.push({ key: `c-${check.id}`, at: check.at, kind: 'CHECK', status: check.status, title: `${where} · ${STATUS[check.status]?.label || pretty(check.status)}${sent}`, detail: check.notes, by: check.source === 'POST_TRIP' ? null : check.by });
  }
  for (const report of reports.filter((r) => r.componentCode === code)) {
    events.push({ key: `r-${report.id}`, at: report.createdAt, kind: 'REPORT', reportId: report.id, severity: report.severity, title: `Defect reported · ${report.reportNumber}`, detail: report.description, open: !CLOSED.has(report.status), status: report.status });
    for (const job of report.jobs || []) {
      events.push({ key: `j-${job.id}`, at: job.completedAt || job.createdAt, kind: 'JOB', title: `Workshop ${job.jobNumber} · ${pretty(job.status)}`, detail: job.diagnosis });
    }
  }
  return events.sort((a, b) => new Date(b.at) - new Date(a.at));
}

function InspectForm({ part, onSave, onCancel }) {
  const [status, setStatus] = useState('GOOD');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    if (status !== 'GOOD' && !notes.trim()) { setError('Say what is wrong with it.'); return; }
    setSaving(true); setError('');
    try { await onSave({ status, notes: notes.trim() || null }); } catch (e) { setError(e?.response?.data?.message || 'Could not save the inspection.'); setSaving(false); }
  };
  return (
    <Box sx={{ p: 1.5, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.primary.main, 0.05), border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.2) }}>
      <Typography sx={{ fontWeight: 800, fontSize: 13.5, mb: 1 }}>Record an inspection of the {part.name.toLowerCase()}</Typography>
      <ToggleButtonGroup exclusive size="small" value={status} onChange={(_e, v) => v && setStatus(v)} sx={{ mb: 1.2, flexWrap: 'wrap' }}>
        {['GOOD', 'WARNING', 'CRITICAL'].map((key) => (
          <ToggleButton key={key} value={key} sx={{ textTransform: 'none', fontWeight: 700, px: 1.5, '&.Mui-selected': { color: '#fff', bgcolor: STATUS[key].hex, '&:hover': { bgcolor: STATUS[key].hex } } }}>
            {STATUS[key].label}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      <TextField
        fullWidth size="small" multiline minRows={2} label={status === 'GOOD' ? 'Notes (optional)' : 'What is wrong with it?'}
        value={notes} onChange={(e) => setNotes(e.target.value)} inputProps={{ maxLength: 1000 }}
      />
      {error && <Typography sx={{ mt: 0.75, fontSize: 12.5, color: 'error.main', fontWeight: 600 }}>{error}</Typography>}
      <Stack direction="row" spacing={1} sx={{ mt: 1.2 }}>
        <Button size="small" variant="contained" disableElevation disabled={saving} onClick={save} sx={{ textTransform: 'none', fontWeight: 700, borderRadius: '10px' }}>
          {saving ? 'Saving…' : 'Save inspection'}
        </Button>
        <Button size="small" onClick={onCancel} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
      </Stack>
    </Box>
  );
}

/**
 * @param part      the component (from the truck's twins/<key>.json)
 * @param data      /fleet/vehicles/:id/components
 * @param onReport  open Report an Issue for this part
 * @param onInspect save an inspection: ({ status, notes }) => Promise
 * @param onOpenReport  open a report by id
 */
export default function TruckComponentPanel({ part, data, loading, onClose, onReport, onInspect, onOpenReport }) {
  const [inspecting, setInspecting] = useState(false);
  const states = data?.states || {};
  const state = states[part.code] || null;
  const status = statusOf(states, part.code);
  const history = partHistory(part.code, data || {});
  const open = history.filter((e) => e.kind === 'REPORT' && e.open);
  const available = data?.available !== false;

  return (
    <Box sx={{
      borderRadius: '16px', bgcolor: 'background.paper', border: '1px solid', borderColor: alpha(STATUS[status].hex, 0.45), overflow: 'hidden',
      boxShadow: (t) => `0 18px 40px -28px ${alpha(t.palette.common.black, 0.5)}, 0 0 0 3px ${alpha(STATUS[status].hex, 0.08)}`,
    }}
    >
      {/* Header, tinted with the part's condition. */}
      <Box sx={{ px: 2.25, pt: 2, pb: 1.6, background: `linear-gradient(135deg, ${alpha(STATUS[status].hex, 0.16)}, ${alpha(STATUS[status].hex, 0.03)} 65%, transparent)`, borderBottom: '1px solid', borderColor: alpha(STATUS[status].hex, 0.18) }}>
        <Stack direction="row" spacing={1} alignItems="flex-start" justifyContent="space-between">
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
            <Box sx={{ width: 40, height: 40, borderRadius: '12px', flexShrink: 0, display: 'grid', placeItems: 'center', color: '#fff', bgcolor: STATUS[status].hex, boxShadow: `0 8px 18px -8px ${STATUS[status].hex}` }}>
              {(() => { const Icon = CATEGORY_ICON[AREA_OF[part.category]] || BuildIcon; return <Icon sx={{ fontSize: 22 }} />; })()}
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.07em', color: 'text.secondary', textTransform: 'uppercase' }}>
                {part.category} · {part.section}
              </Typography>
              <Typography sx={{ fontSize: 19, fontWeight: 850, letterSpacing: '-0.02em', lineHeight: 1.2 }}>{part.name}</Typography>
            </Box>
          </Stack>
          <IconButton size="small" aria-label="Close part" onClick={onClose} sx={{ bgcolor: (t) => alpha(t.palette.background.paper, 0.8) }}><CloseIcon fontSize="small" /></IconButton>
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.2 }} flexWrap="wrap" useFlexGap>
          <StatusPill status={status} />
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
            {state?.lastCheck ? `Last inspected ${when(state.lastCheck.at)}${state.lastCheck.by ? ` by ${state.lastCheck.by}` : ''}` : 'Not inspected yet'}
          </Typography>
        </Stack>
      </Box>
      <Box sx={{ px: 2.25, pb: 2.25 }}>

      {!available && (
        <Alert severity="info" sx={{ mt: 1.5, borderRadius: '12px' }}>
          Part history is not switched on for this server yet. Defects can still be reported.
        </Alert>
      )}

      <Box sx={{ display: 'grid', gap: 1, mt: 1.75, gridTemplateColumns: available && part.inspectable && !inspecting ? '1fr 1fr' : '1fr' }}>
        <Button variant="contained" color="error" disableElevation startIcon={<ReportIcon />} onClick={() => onReport(part)} sx={{ textTransform: 'none', fontWeight: 750, borderRadius: '12px', py: 1 }}>
          Report a defect
        </Button>
        {available && part.inspectable && !inspecting && (
          <Button variant="outlined" startIcon={<FactCheckIcon />} onClick={() => setInspecting(true)} sx={{ textTransform: 'none', fontWeight: 750, borderRadius: '12px', py: 1 }}>
            Record inspection
          </Button>
        )}
      </Box>

      {inspecting && (
        <Box sx={{ mt: 1.5 }}>
          <InspectForm part={part} onCancel={() => setInspecting(false)} onSave={async (body) => { await onInspect(part, body); setInspecting(false); }} />
        </Box>
      )}

      {open.length > 0 && (
        <Box sx={{ mt: 2 }}>
          <Typography sx={{ fontWeight: 800, fontSize: 13.5, mb: 0.75 }}>Open defects ({open.length})</Typography>
          <Stack spacing={0.75}>
            {open.map((event) => {
              const report = (data.reports || []).find((r) => r.id === event.reportId);
              return (
                <ButtonBase
                  key={event.key}
                  onClick={() => onOpenReport(event.reportId)}
                  sx={{ display: 'block', textAlign: 'left', p: 1.2, borderRadius: '12px', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.8), '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.05) } }}
                >
                  <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography sx={{ fontWeight: 800, fontSize: 13 }}>{report?.reportNumber}</Typography>
                    <Chip size="small" color={SEVERITY_TONE[event.severity] || 'default'} label={pretty(event.severity)} sx={{ height: 20, fontWeight: 700 }} />
                    <Chip size="small" variant="outlined" label={pretty(event.status)} sx={{ height: 20, fontWeight: 700 }} />
                    {report?.photos > 0 && <Chip size="small" icon={<PhotoIcon sx={{ fontSize: 14 }} />} label={report.photos} sx={{ height: 20 }} />}
                    {(report?.jobs || []).map((job) => <Chip key={job.id} size="small" color="info" icon={<BuildIcon sx={{ fontSize: 14 }} />} label={job.jobNumber} sx={{ height: 20, fontWeight: 700 }} />)}
                  </Stack>
                  <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.4 }} noWrap>{event.detail}</Typography>
                  <Typography sx={{ fontSize: 11.5, color: 'text.disabled' }}>Reported {when(event.at)}</Typography>
                </ButtonBase>
              );
            })}
          </Stack>
        </Box>
      )}

      <Box sx={{ mt: 2 }}>
        <Typography sx={{ fontWeight: 800, fontSize: 13.5, mb: 0.75 }}>History</Typography>
        {loading ? (
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Loading…</Typography>
        ) : !history.length ? (
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>No inspections, defects or repairs recorded for this part yet.</Typography>
        ) : (
          <Stack spacing={0} sx={{ borderLeft: '2px solid', borderColor: (t) => alpha(t.palette.divider, 0.9), ml: 0.75 }}>
            {history.slice(0, 12).map((event) => {
              const colour = event.kind === 'JOB' ? STATUS.UNDER_REPAIR.hex
                : event.kind === 'CHECK' ? (STATUS[event.status]?.hex || STATUS.GOOD.hex)
                  : event.open ? STATUS.CRITICAL.hex : STATUS.GOOD.hex;
              return (
                <Box
                  key={event.key}
                  component={event.reportId ? ButtonBase : 'div'}
                  onClick={event.reportId ? () => onOpenReport(event.reportId) : undefined}
                  sx={{ display: 'block', width: '100%', textAlign: 'left', position: 'relative', pl: 2, py: 0.8 }}
                >
                  <Box sx={{ position: 'absolute', left: -6, top: 13, width: 10, height: 10, borderRadius: '50%', bgcolor: colour, border: '2px solid', borderColor: 'background.paper' }} />
                  <Typography sx={{ fontWeight: 750, fontSize: 13 }}>{event.title}</Typography>
                  {event.detail && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap>{event.detail}</Typography>}
                  <Typography sx={{ fontSize: 11.5, color: 'text.disabled' }}>{when(event.at)}{event.by ? ` · ${event.by}` : ''}</Typography>
                </Box>
              );
            })}
          </Stack>
        )}
      </Box>
      </Box>
    </Box>
  );
}

/*
 * The model's categories, gathered into the handful of areas a person walking
 * round a truck thinks in. A category not listed lands in "Other".
 */
export const AREA_OF = {
  Tyre: 'Tyres', Cabin: 'Cabin',
  Lighting: 'Lights & electrics', Electrical: 'Lights & electrics',
  Engine: 'Engine & drivetrain', Transmission: 'Engine & drivetrain', Cooling: 'Engine & drivetrain', Exhaust: 'Engine & drivetrain', Fuel: 'Engine & drivetrain',
  Brakes: 'Brakes & chassis', Chassis: 'Brakes & chassis',
  Trailer: 'Trailer & coupling', Coupling: 'Trailer & coupling',
};
const CATEGORY_ICON = {
  Tyres: TyreIcon, Cabin: CabinIcon, 'Lights & electrics': LightIcon, 'Engine & drivetrain': EngineIcon,
  'Brakes & chassis': BrakeIcon, 'Trailer & coupling': TrailerIcon,
};
const WORST = ['CRITICAL', 'WARNING', 'UNDER_REPAIR', 'GOOD', 'NOT_INSPECTED'];
const SECTION_LABEL = { fontSize: 11.5, fontWeight: 800, letterSpacing: '0.07em', color: 'text.secondary', textTransform: 'uppercase', mb: 0.75 };

/**
 * Every part, grouped by area, each area with its worst condition, most
 * troubled first. Parts with no shape on the model (engine, brakes, gearbox…)
 * are reached only from here.
 */
export function partAreas(states = {}, twin = DEFAULT_TWIN) {
  const areas = new Map();
  for (const part of twin.components) {
    const key = AREA_OF[part.category] || 'Other';
    if (!areas.has(key)) areas.set(key, { key, parts: [], worst: 'NOT_INSPECTED', issues: 0 });
    const area = areas.get(key);
    const status = statusOf(states, part.code);
    area.parts.push({ part, status });
    if (COLOURED.has(status)) area.issues += 1;
    if (WORST.indexOf(status) < WORST.indexOf(area.worst)) area.worst = status;
  }
  return [...areas.values()].sort((a, b) => WORST.indexOf(a.worst) - WORST.indexOf(b.worst) || b.parts.length - a.parts.length);
}

/** The condition ring's colours: each condition its share of the parts. */
export function conditionRing(counts, total) {
  if (!total) return '#e5e7eb';
  let at = 0;
  return `conic-gradient(${WORST.map((key) => { const from = at; at += (counts[key] / total) * 360; return `${STATUS[key].hex} ${from}deg ${at}deg`; }).join(', ')})`;
}

/**
 * How the truck's parts stand, and the ones needing attention. With more than
 * one 3D model built into the app, it also says which one this truck is drawn
 * with, and lets someone who may edit trucks change it.
 *
 * Top to bottom: a condition ring (the share of parts with nothing open)
 * beside the headline; each condition as a row with its share; the parts
 * needing action, each a click away; then every part by area — tyres, cabin,
 * lights… — so a part can be opened without hunting for it on the model.
 */
export function TruckHealthCard({ data, loading, onSelect, twin = DEFAULT_TWIN, onChangeModel, compact = false, flat = false }) {
  const [openArea, setOpenArea] = useState(null);
  // Compact (beside other cards): the area list folds away until asked for.
  const [showAreas, setShowAreas] = useState(!compact);
  const ring = compact ? 88 : 108;
  const states = data?.states || {};
  const { counts, attention } = healthSummary(states, twin);
  const total = WORST.reduce((sum, key) => sum + counts[key], 0);
  const issues = counts.CRITICAL + counts.WARNING + counts.UNDER_REPAIR;
  const condition = total ? Math.round(((total - issues) / total) * 100) : 100;
  const areas = partAreas(states, twin);
  const lastCheck = (data?.checks || []).reduce((latest, c) => (!latest || new Date(c.at) > new Date(latest.at) ? c : latest), null);
  const tone = issues === 0 ? STATUS.GOOD.hex : counts.CRITICAL ? STATUS.CRITICAL.hex : counts.WARNING ? STATUS.WARNING.hex : STATUS.UNDER_REPAIR.hex;

  return (
    <Box sx={flat
      // Inside another card (the truck page's stage): no frame of its own.
      ? { overflow: 'hidden', bgcolor: 'transparent' }
      : {
        borderRadius: '16px', bgcolor: 'background.paper', border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), overflow: 'hidden',
        boxShadow: cardShadow,
      }}
    >
      {/* ── Headline ── */}
      <Box sx={{ p: compact ? 2 : 2.25, pb: compact ? 1.5 : 2, background: `linear-gradient(135deg, ${alpha(tone, 0.13)}, ${alpha(tone, 0.02)} 62%, transparent)` }}>
        <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" sx={{ mb: compact ? 1.25 : 1.75 }}>
          <Stack direction="row" spacing={1.1} alignItems="center">
            <Box sx={{ width: 34, height: 34, borderRadius: '12px', display: 'grid', placeItems: 'center', color: '#fff', bgcolor: 'primary.main', boxShadow: (t) => `0 8px 18px -8px ${t.palette.primary.main}` }}>
              <HealthIcon sx={{ fontSize: 20 }} />
            </Box>
            <Typography sx={{ fontWeight: 850, fontSize: 17, letterSpacing: '-0.01em' }}>Truck Health</Typography>
          </Stack>
          {!loading && (
            <Stack direction="row" spacing={0.5} alignItems="center" sx={{ px: 1.1, py: 0.4, borderRadius: 999, bgcolor: alpha(tone, 0.14), color: tone }}>
              {issues ? <ReportIcon sx={{ fontSize: 15 }} /> : <AllClearIcon sx={{ fontSize: 15 }} />}
              <Typography sx={{ fontSize: 12, fontWeight: 800 }}>{issues ? `${issues} need${issues === 1 ? 's' : ''} action` : 'All clear'}</Typography>
            </Stack>
          )}
        </Stack>
        <Stack direction="row" spacing={2} alignItems="center">
          <Box sx={{ position: 'relative', width: ring, height: ring, flexShrink: 0, borderRadius: '50%', background: loading ? '#e5e7eb' : conditionRing(counts, total) }}>
            <Box sx={{ position: 'absolute', inset: compact ? 9 : 11, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
              <Box>
                <Typography sx={{ fontSize: compact ? 21 : 26, fontWeight: 900, lineHeight: 1, letterSpacing: '-0.03em', color: tone }}>{loading ? '…' : `${condition}%`}</Typography>
                <Typography sx={{ fontSize: 10, fontWeight: 800, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.07em', mt: 0.3 }}>Condition</Typography>
              </Box>
            </Box>
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: 15, fontWeight: 800, lineHeight: 1.3 }}>
              {loading ? 'Reading the parts…' : issues ? `${issues} of ${total} parts need attention` : `No open defects on its ${total} parts`}
            </Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.4 }}>
              {[counts.GOOD && `${counts.GOOD} inspected good`, counts.NOT_INSPECTED && `${counts.NOT_INSPECTED} not inspected yet`].filter(Boolean).join(' · ')}
            </Typography>
            <Typography sx={{ fontSize: 12, color: 'text.disabled', mt: 0.4 }}>
              {lastCheck ? `Last inspection ${when(lastCheck.at)}` : 'No inspection recorded yet'}
            </Typography>
          </Box>
        </Stack>
      </Box>

      <Box sx={{ px: 2.25, pb: 2.25 }}>
        {/* ── Each condition, with its share ── */}
        {compact ? (
          <Stack direction="row" flexWrap="wrap" useFlexGap spacing={0.75} sx={{ py: 1.25, borderTop: '1px solid', borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6) }}>
            {WORST.map((key) => (
              <Tooltip key={key} title={STATUS[key].label}>
                <Stack direction="row" spacing={0.6} alignItems="center" sx={{ px: 1, py: 0.4, borderRadius: 999, bgcolor: alpha(STATUS[key].hex, 0.09) }}>
                  <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: STATUS[key].hex }} />
                  <Typography sx={{ fontSize: 13, fontWeight: 850, color: counts[key] && key !== 'NOT_INSPECTED' ? STATUS[key].hex : 'text.primary' }}>{loading ? '·' : counts[key]}</Typography>
                  <Typography sx={{ fontSize: 11.5, fontWeight: 650, color: 'text.secondary' }}>{STATUS[key].label}</Typography>
                </Stack>
              </Tooltip>
            ))}
          </Stack>
        ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, columnGap: 2, rowGap: 1.1, py: 1.5, borderTop: '1px solid', borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.6) }}>
          {WORST.map((key) => (
            <Box key={key} sx={{ minWidth: 0 }}>
              <Stack direction="row" spacing={0.8} alignItems="center" justifyContent="space-between">
                <Stack direction="row" spacing={0.8} alignItems="center" sx={{ minWidth: 0 }}>
                  <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: STATUS[key].hex, flexShrink: 0 }} />
                  <Typography sx={{ fontSize: 12.5, fontWeight: 650, color: 'text.secondary' }} noWrap>{STATUS[key].label}</Typography>
                </Stack>
                <Typography sx={{ fontSize: 14, fontWeight: 850, color: counts[key] && key !== 'NOT_INSPECTED' ? STATUS[key].hex : 'text.primary' }}>{loading ? '·' : counts[key]}</Typography>
              </Stack>
              <Box sx={{ mt: 0.5, height: 4, borderRadius: 99, bgcolor: (t) => alpha(t.palette.text.primary, 0.06), overflow: 'hidden' }}>
                <Box sx={{ height: '100%', width: `${total ? (counts[key] / total) * 100 : 0}%`, bgcolor: STATUS[key].hex, borderRadius: 99, transition: 'width .4s ease' }} />
              </Box>
            </Box>
          ))}
        </Box>
        )}

        {/* ── What needs doing ── */}
        {!loading && (attention.length ? (
          <Box sx={{ mt: compact ? 1.25 : 1.75 }}>
            <Typography sx={SECTION_LABEL}>Needs action</Typography>
            <Stack spacing={0.75}>
              {attention.slice(0, compact ? 4 : 6).map((part) => {
                const s = STATUS[statusOf(states, part.code)];
                return (
                  <ButtonBase key={part.code} onClick={() => onSelect(part)} sx={{
                    justifyContent: 'space-between', px: 1.25, py: 1, borderRadius: '12px', border: '1px solid', borderColor: alpha(s.hex, 0.3),
                    bgcolor: alpha(s.hex, 0.06), transition: 'transform .15s ease, box-shadow .15s ease',
                    '&:hover': { transform: 'translateX(2px)', boxShadow: `0 6px 16px -10px ${s.hex}` },
                  }}
                  >
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
                      <Box sx={{ width: 4, height: 22, borderRadius: 9, bgcolor: s.hex, flexShrink: 0 }} />
                      <Typography sx={{ fontSize: 13.5, fontWeight: 750 }} noWrap>{part.name}</Typography>
                    </Stack>
                    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ flexShrink: 0 }}>
                      <Typography sx={{ fontSize: 12, fontWeight: 750, color: s.hex }}>{s.label}</Typography>
                      <ChevronIcon sx={{ fontSize: 18, color: 'text.disabled' }} />
                    </Stack>
                  </ButtonBase>
                );
              })}
            </Stack>
          </Box>
        ) : (
          <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mt: compact ? 1.25 : 1.75, p: 1.25, borderRadius: '12px', bgcolor: alpha(STATUS.GOOD.hex, 0.07) }}>
            <AllClearIcon sx={{ fontSize: 19, color: STATUS.GOOD.hex, mt: 0.1 }} />
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
              No part has an open defect. Click any part of the truck to inspect it or report one.
            </Typography>
          </Stack>
        ))}

        {/* ── Every part, by area ── */}
        {!loading && areas.length > 0 && compact && (
          <Button
            fullWidth size="small" onClick={() => setShowAreas((v) => !v)} aria-expanded={showAreas}
            endIcon={<ExpandIcon sx={{ transform: showAreas ? 'rotate(180deg)' : 'none', transition: 'transform .2s ease' }} />}
            sx={{ mt: 1.25, justifyContent: 'space-between', textTransform: 'none', fontWeight: 750, borderRadius: '12px', px: 1.25, color: 'text.secondary', bgcolor: (t) => alpha(t.palette.text.primary, 0.035) }}
          >
            Browse all {total} parts by area
          </Button>
        )}
        {!loading && areas.length > 0 && showAreas && (
          <Box sx={{ mt: compact ? 1 : 1.75 }}>
            {!compact && <Typography sx={SECTION_LABEL}>Parts by area</Typography>}
            <Stack spacing={0.6}>
              {areas.map((area) => {
                const Icon = CATEGORY_ICON[area.key] || BuildIcon;
                const expanded = openArea === area.key;
                const areaTone = STATUS[area.worst].hex;
                return (
                  <Box key={area.key} sx={{ borderRadius: '12px', border: '1px solid', borderColor: (t) => (expanded ? alpha(t.palette.primary.main, 0.35) : alpha(t.palette.divider, 0.7)), overflow: 'hidden', transition: 'border-color .15s ease' }}>
                    <ButtonBase
                      onClick={() => setOpenArea(expanded ? null : area.key)}
                      aria-expanded={expanded}
                      aria-label={`${area.key}: ${area.parts.length} parts`}
                      sx={{ width: '100%', justifyContent: 'space-between', px: 1.25, py: 0.9, '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04) } }}
                    >
                      <Stack direction="row" spacing={1.1} alignItems="center" sx={{ minWidth: 0 }}>
                        <Box sx={{ width: 30, height: 30, borderRadius: '10px', display: 'grid', placeItems: 'center', flexShrink: 0, color: area.issues ? areaTone : 'primary.main', bgcolor: (t) => alpha(area.issues ? areaTone : t.palette.primary.main, 0.1) }}>
                          <Icon sx={{ fontSize: 17 }} />
                        </Box>
                        <Box sx={{ minWidth: 0, textAlign: 'left' }}>
                          <Typography sx={{ fontSize: 13.5, fontWeight: 750, lineHeight: 1.2 }} noWrap>{area.key}</Typography>
                          <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{area.parts.length} part{area.parts.length === 1 ? '' : 's'}{area.issues ? ` · ${area.issues} need attention` : ''}</Typography>
                        </Box>
                      </Stack>
                      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexShrink: 0 }}>
                        <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: areaTone }} />
                        <ExpandIcon sx={{ fontSize: 20, color: 'text.secondary', transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform .2s ease' }} />
                      </Stack>
                    </ButtonBase>
                    {expanded && (
                      <Stack direction="row" flexWrap="wrap" useFlexGap spacing={0.6} sx={{ px: 1.25, pb: 1.1, pt: 0.25 }}>
                        {area.parts.map(({ part, status }) => (
                          <Chip
                            key={part.code}
                            size="small"
                            clickable
                            onClick={() => onSelect(part)}
                            label={part.name}
                            icon={<Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: STATUS[status].hex, ml: '8px !important' }} />}
                            sx={{ fontWeight: 700, borderRadius: '8px', bgcolor: alpha(STATUS[status].hex, 0.09), '&:hover': { bgcolor: alpha(STATUS[status].hex, 0.18) } }}
                          />
                        ))}
                      </Stack>
                    )}
                  </Box>
                );
              })}
            </Stack>
          </Box>
        )}

        {TWINS.length > 1 && (
          <TextField
            select fullWidth size="small" label="3D model" sx={{ mt: 1.75 }}
            value={twin.key}
            disabled={!onChangeModel}
            onChange={(e) => onChangeModel?.(e.target.value === DEFAULT_TWIN.key ? null : e.target.value)}
            helperText={onChangeModel ? 'Which truck this one is drawn as' : undefined}
          >
            {TWINS.map((t) => <MenuItem key={t.key} value={t.key}>{t.label}{t.key === DEFAULT_TWIN.key ? ' (standard)' : ''}</MenuItem>)}
          </TextField>
        )}
      </Box>
    </Box>
  );
}

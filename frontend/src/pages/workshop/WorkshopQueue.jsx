import { useEffect, useState, useCallback, useMemo, Suspense, lazy } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Box, Chip, Button, Typography, Stack, DialogContent, TextField, FormControlLabel, Switch, FormControl, InputLabel, Select, MenuItem, Alert, Autocomplete, IconButton, Table, TableHead, TableRow, TableCell, TableBody, TableContainer, Checkbox, Skeleton } from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import CancelIcon from '@mui/icons-material/CancelOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import AssignmentIcon from '@mui/icons-material/AssignmentOutlined';
import EngineeringIcon from '@mui/icons-material/EngineeringOutlined';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import TuneIcon from '@mui/icons-material/TuneOutlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import TimelineIcon from '@mui/icons-material/TimelineOutlined';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlineOutlined';
import { api } from '../../api/client.js';
import { buildBulkImportSelection, isBulkImportRowSelectable } from '../../utils/bulkImport.js';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { useAuth } from '../../context/AuthContext.jsx';
import OperationalThread from '../../components/operations/OperationalThread.jsx';
import { jobParts } from '../../components/fleet/JobTruckParts.jsx';
import JobStoresPanel from './JobStoresPanel.jsx';
import { LabourPanel, EstimatePanel, InspectionPanel, ComponentsPanel, BreakdownBanner, BreakdownDialog, WorkshopFuelPanel, InsuranceClaimBanner, JobCardSettingsDialog } from './JobCardParts.jsx';
import CarCrashIcon from '@mui/icons-material/CarCrashOutlined';
import { TRACTOR_PICTURE, HOWO_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonthOutlined';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import ViewListIcon from '@mui/icons-material/ViewListRounded';
import GridViewIcon from '@mui/icons-material/GridViewRounded';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightIcon from '@mui/icons-material/ChevronRightRounded';
import AddCircleIcon from '@mui/icons-material/AddCircleRounded';
import PostAddIcon from '@mui/icons-material/PostAddOutlined';
import EventAvailableIcon from '@mui/icons-material/EventAvailableOutlined';
import ShieldIcon from '@mui/icons-material/ShieldOutlined';
import PriorityHighIcon from '@mui/icons-material/GppMaybeOutlined';
import ReportGmailerrorredIcon from '@mui/icons-material/ReportGmailerrorredRounded';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import ContentCopyIcon from '@mui/icons-material/ContentCopyOutlined';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import { Menu, ListItemIcon, ListItemText } from '@mui/material';
import CloseIcon from '@mui/icons-material/CloseRounded';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import EditCalendarIcon from '@mui/icons-material/EditCalendarOutlined';
import ScheduleIcon from '@mui/icons-material/ScheduleOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import ReportIcon from '@mui/icons-material/ReportProblemOutlined';

const Truck3DViewer = lazy(() => import('../../components/fleet/Truck3DViewer.jsx'));
import { workshopDialogTitleSx } from './_ui.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { SoftPill } from '../../components/dashboard/FigureTile.jsx';
import { ButtonBase, InputAdornment, Tooltip } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import AddIcon from '@mui/icons-material/Add';
import UploadFileIcon from '@mui/icons-material/UploadFileOutlined';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import BlockIcon from '@mui/icons-material/BlockOutlined';
import ScienceIcon from '@mui/icons-material/ScienceOutlined';
import EventIcon from '@mui/icons-material/EventOutlined';
import { useConfirm } from '../../context/ConfirmContext.jsx';
import { useBrand } from '../../theme/brand.js';

// Straight path: Workshop repairs, SHEQ tests and releases (or sends the same job card back).
const JOB_NEXT = {
  REPORTED: ['DIAGNOSIS', 'UNDER_REPAIR'], REVIEWED: ['DIAGNOSIS', 'UNDER_REPAIR'], ASSIGNED: ['DIAGNOSIS', 'UNDER_REPAIR'],
  DIAGNOSIS: ['WAITING_FOR_PARTS', 'UNDER_REPAIR', 'AWAITING_PAYMENT'], AWAITING_APPROVAL: ['WAITING_FOR_PARTS', 'UNDER_REPAIR'],
  WAITING_FOR_PARTS: ['UNDER_REPAIR', 'AWAITING_PAYMENT'], UNDER_REPAIR: ['WAITING_FOR_PARTS', 'AWAITING_PAYMENT', 'COMPLETED'],
  AWAITING_PAYMENT: ['UNDER_REPAIR', 'COMPLETED'], TESTING: ['COMPLETED', 'UNDER_REPAIR'],
};
const AWAITING_SHEQ = ['COMPLETED', 'TESTING'];
const NEXT_LABEL = { DIAGNOSIS: 'Start diagnosis', WAITING_FOR_PARTS: 'Waiting for parts', UNDER_REPAIR: 'Start repair', AWAITING_PAYMENT: 'Garage waiting for payment', COMPLETED: 'Repair done — send to SHEQ for testing' };
const stageOf = (s) => (s === 'RELEASED' ? 2 : AWAITING_SHEQ.includes(s) ? 1 : 0);

function JobProgress({ job }) {
  const stage = stageOf(job.status);
  const steps = [
    { label: 'Workshop repair', hint: job.reworkCount ? `Rework ${job.reworkCount}` : 'Diagnose & repair' },
    { label: 'SHEQ testing', hint: 'Pass or send back' },
    { label: 'Released to Fleet', hint: 'Ready for trips' },
  ];
  return (
    <Stack direction="row" spacing={1} sx={{ mb: 2.25 }}>
      {steps.map((st, i) => {
        const done = i < stage || stage === 2;
        const active = i === stage && stage !== 2;
        return (
          <Box key={st.label} sx={{ flex: 1, minWidth: 0, p: 1.1, borderRadius: '14px', border: '1px solid', borderColor: active ? 'primary.main' : done ? 'success.main' : 'divider',
            bgcolor: (t) => (active ? alpha(t.palette.primary.main, 0.08) : done ? alpha(t.palette.success.main, 0.08) : 'transparent') }}>
            <Stack direction="row" spacing={0.8} alignItems="center">
              {done
                ? <CheckCircleIcon fontSize="small" color="success" />
                : <Box sx={{ width: 20, height: 20, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 800, flexShrink: 0, bgcolor: active ? 'primary.main' : 'action.selected', color: active ? 'primary.contrastText' : 'text.secondary' }}>{i + 1}</Box>}
              <Typography variant="body2" fontWeight={800} noWrap>{st.label}</Typography>
            </Stack>
            <Typography variant="caption" color="text.secondary" sx={{ pl: 3.5, display: 'block' }} noWrap>{st.hint}</Typography>
          </Box>
        );
      })}
    </Stack>
  );
}
const money = (n, c = 'TZS') => `${c} ${Number(n || 0).toLocaleString()}`;


function Fact({ icon: Icon, label, children }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
      <Icon sx={{ fontSize: 18, color: 'text.secondary', flexShrink: 0 }} />
      <Typography sx={{ fontSize: 13, color: 'text.secondary', width: 96, flexShrink: 0 }}>{label}</Typography>
      <Box sx={{ fontSize: 13.5, fontWeight: 700, minWidth: 0, flex: 1 }}>{children}</Box>
    </Stack>
  );
}

function Panel({ icon: Icon, title, action, children, tone }) {
  return (
    <Box sx={{ p: 1.75, borderRadius: '18px', border: '1px solid', borderColor: tone ? alpha(tone, 0.35) : 'divider', bgcolor: tone ? alpha(tone, 0.04) : 'background.paper' }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1.25 }}>
        <Stack direction="row" spacing={0.9} alignItems="center">
          <Box sx={{ width: 30, height: 30, borderRadius: '9px', display: 'grid', placeItems: 'center', color: tone || 'primary.main', bgcolor: (t) => alpha(tone || t.palette.primary.main, 0.1) }}><Icon sx={{ fontSize: 18 }} /></Box>
          <Typography sx={{ fontSize: 14.5, fontWeight: 850 }}>{title}</Typography>
        </Stack>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

/** Status in words a coordinator reads, with its colour. */
export const QUEUE_STATUS = {
  REPORTED: ['Reported', '#7c3aed'], REVIEWED: ['Reviewed', '#7c3aed'], ASSIGNED: ['Assigned', '#7c3aed'],
  DIAGNOSIS: ['Diagnosis', '#0284c7'], AWAITING_APPROVAL: ['Awaiting approval', '#d97706'],
  WAITING_FOR_PARTS: ['Waiting for parts', '#ea580c'], UNDER_REPAIR: ['Under repair', '#16a34a'], AWAITING_PAYMENT: ['Waiting for garage payment', '#b45309'],
  TESTING: ['SHEQ testing', '#2563eb'], COMPLETED: ['Awaiting SHEQ test', '#0d9488'], RELEASED: ['Released to Fleet', '#64748b'],
};
export const IMPACT = {
  INFORMATIONAL: { label: 'Informational', color: '#64748b', text: 'Noted only. The truck works normally.' },
  MONITOR: { label: 'Monitor', color: '#0284c7', text: 'Keep an eye on it. The truck can keep working.' },
  RESTRICTED: { label: 'Restricted', color: '#d97706', text: 'Can work, but with limits on load or route.' },
  TRIP_BLOCKER: { label: 'Trip blocker', color: '#ea580c', text: 'No new trips until the job is done.' },
  GROUNDED: { label: 'Grounded', color: '#dc2626', text: 'Off the road until Workshop and SHEQ release it.' },
};
const SEVERITY = { LOW: '#64748b', MINOR: '#64748b', MEDIUM: '#0284c7', MODERATE: '#0284c7', HIGH: '#d97706', SERIOUS: '#d97706', CRITICAL: '#dc2626' };
const BLOCKING = ['GROUNDED', 'TRIP_BLOCKER'];
const DAY = 864e5;

/** Where a job is on its way out of the workshop: repair → SHEQ test → released (0–2). */
export const queueStage = (status) => (status === 'RELEASED' ? 2 : AWAITING_SHEQ.includes(status) ? 1 : 0);

/** "3 days in" from when the card was opened. Exported for the tests. */
export function daysInWorkshop(from, now = new Date()) {
  const d = Math.floor((now - new Date(from)) / DAY);
  return d <= 0 ? 'Opened today' : `${d} day${d === 1 ? '' : 's'} in`;
}

/** Filter the open cards by a tile and a search. Exported for the tests. */
export function filterJobs(jobs = [], { tile = null, query = '' } = {}) {
  const q = query.trim().toLowerCase();
  return jobs
    .filter((j) => !tile
      || (tile === 'BLOCKING' && BLOCKING.includes(j.operationalImpact))
      || (tile === 'PARTS' && j.status === 'WAITING_FOR_PARTS')
      || (tile === 'SHEQ' && AWAITING_SHEQ.includes(j.status))
      || (tile === 'REPAIR' && !AWAITING_SHEQ.includes(j.status)))
    .filter((j) => !q || [j.jobNumber, j.vehicle?.registrationNumber, j.description, j.defect, j.category, j.source].some((x) => String(x || '').toLowerCase().includes(q)))
    .sort((a, b) => (BLOCKING.includes(b.operationalImpact) - BLOCKING.includes(a.operationalImpact)) || (new Date(a.createdAt) - new Date(b.createdAt)));
}


/** How far a job is through the workshop, by its status. Exported for the tests. */
export const PROGRESS = { REPORTED: 5, REVIEWED: 10, ASSIGNED: 15, DIAGNOSIS: 30, AWAITING_APPROVAL: 40, WAITING_FOR_PARTS: 50, UNDER_REPAIR: 65, AWAITING_PAYMENT: 75, TESTING: 85, COMPLETED: 90, RELEASED: 100 };

/** Each issue sits in exactly one group, so the tiles and the ring add up to the total. */
export const GROUPS = {
  WORKSHOP: { label: 'In Workshop', short: 'In Workshop', color: '#7c3aed', icon: BuildIcon },
  BLOCKING: { label: 'Off the Road', short: 'Off the Road', color: '#dc2626', icon: BlockIcon },
  PARTS: { label: 'Waiting for Parts', short: 'Waiting for Parts', color: '#ea580c', icon: Inventory2Icon },
  SHEQ: { label: 'Awaiting SHEQ Test', short: 'Awaiting SHEQ', color: '#0d9488', icon: ScienceIcon },
  REPORT: { label: 'Reports to Accept', short: 'Reports to Accept', color: '#8b5cf6', icon: InboxIcon },
};
export const groupOf = (issue) => {
  if (issue.kind === 'report') return 'REPORT';
  if (AWAITING_SHEQ.includes(issue.status)) return 'SHEQ';
  if (BLOCKING.includes(issue.operationalImpact)) return 'BLOCKING';
  if (issue.status === 'WAITING_FOR_PARTS') return 'PARTS';
  return 'WORKSHOP';
};
const PRIORITY = {
  CRITICAL: { label: 'Critical', color: '#dc2626', icon: ReportGmailerrorredIcon },
  HIGH: { label: 'High', color: '#ea580c', icon: PriorityHighIcon },
  MEDIUM: { label: 'Medium', color: '#0284c7', icon: ShieldIcon },
  LOW: { label: 'Low', color: '#64748b', icon: ShieldIcon },
};
const REPORT_PRIORITY = { CRITICAL: 'CRITICAL', SERIOUS: 'HIGH', MODERATE: 'MEDIUM', MINOR: 'LOW' };

/** Jobs and waiting reports as one list of issues with the fields the table shows. Exported for the tests. */
export function toIssues(data = { jobs: [], pending: [] }) {
  const jobs = (data.jobs || []).map((j) => ({
    kind: 'job', id: j.id, ref: j.jobNumber, vehicle: j.vehicle, title: j.defect || j.category || 'Workshop job',
    detail: j.description && j.description !== j.defect ? j.description : '', priority: j.severity || null, status: j.status,
    operationalImpact: j.operationalImpact, safetyCritical: j.safetyCritical, progress: PROGRESS[j.status] ?? 0,
    assignee: j.assignedToName || (j.assignedToId ? 'Assigned' : null), reportedBy: j.source || 'WORKSHOP', type: j.category || pretty(j.source || 'WORKSHOP'),
    openedAt: j.createdAt, eta: j.expectedReadyAt || null, job: j,
  }));
  const reports = (data.pending || []).map((p) => ({
    kind: 'report', id: p.reportId, ref: p.report?.reportNumber, vehicle: p.vehicle, title: p.report?.categoryLabel || 'SHEQ report',
    detail: p.report?.description || '', priority: REPORT_PRIORITY[p.report?.severity] || p.report?.severity || null, status: 'PENDING',
    progress: 0, assignee: null, reportedBy: 'SHEQ', type: p.report?.categoryLabel || 'SHEQ report', openedAt: p.report?.createdAt, eta: null, report: p.report,
  }));
  return [...reports, ...jobs].map((i) => ({ ...i, group: groupOf(i) }));
}

/** The table's filters, all at once. Exported for the tests. */
export function filterIssues(issues, { group = null, query = '', status = '', priority = '', type = '', assignee = '' } = {}) {
  const q = query.trim().toLowerCase();
  return issues
    .filter((i) => !group || i.group === group)
    .filter((i) => !status || i.status === status)
    .filter((i) => !priority || i.priority === priority)
    .filter((i) => !type || i.type === type)
    .filter((i) => !assignee || (assignee === '__none' ? !i.assignee : i.assignee === assignee))
    .filter((i) => !q || [i.ref, i.vehicle?.registrationNumber, i.title, i.detail, i.reportedBy, i.assignee].some((x) => String(x || '').toLowerCase().includes(q)))
    .sort((a, b) => (a.group === 'REPORT' ? -1 : 0) - (b.group === 'REPORT' ? -1 : 0) || (b.group === 'BLOCKING') - (a.group === 'BLOCKING') || new Date(a.openedAt) - new Date(b.openedAt));
}

const fmtDay = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const fmtTime = (d) => (d ? new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');
const COLS = 'minmax(0,32px) minmax(170px,1.15fr) minmax(0,1.6fr) 104px 168px 120px minmax(0,0.9fr) minmax(0,0.8fr) 104px 128px 76px';

function TruckThumb({ size = 'md' }) {
  const w = size === 'lg' ? '100%' : 64;
  return (
    <Box sx={{ width: w, height: size === 'lg' ? 120 : 44, flexShrink: 0, borderRadius: '12px', display: 'grid', placeItems: 'center', overflow: 'hidden', background: 'radial-gradient(70% 70% at 50% 80%, rgba(124,58,237,.14), rgba(124,58,237,.03))' }}>
      <Box component="img" src={TRACTOR_PICTURE} alt="" loading="lazy" sx={{ width: '94%', height: '94%', objectFit: 'contain', filter: 'drop-shadow(0 6px 6px rgba(15,23,42,.18))' }} />
    </Box>
  );
}

function Tag({ icon: Icon, label, color, title }) {
  return (
    <Tooltip title={title || ''}>
      <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.45, borderRadius: '10px', fontSize: 12.5, fontWeight: 800, whiteSpace: 'nowrap', color, bgcolor: alpha(color, 0.1) }}>
        {Icon && <Icon sx={{ fontSize: 16 }} />}{label}
      </Box>
    </Tooltip>
  );
}

function PriorityTag({ priority }) {
  const p = PRIORITY[priority];
  return p ? <Tag icon={p.icon} label={p.label} color={p.color} /> : <Typography component="span" sx={{ color: 'text.disabled' }}>—</Typography>;
}

function StatusTag({ issue }) {
  const g = GROUPS[issue.group];
  const exact = issue.kind === 'report' ? 'Waiting for a job card' : (QUEUE_STATUS[issue.status] || [pretty(issue.status)])[0];
  return <Tag icon={g.icon} label={g.short} color={g.color} title={exact} />;
}

function Progress({ value }) {
  const B = useBrand();
  return (
    <Box>
      <Typography sx={{ fontSize: 13, fontWeight: 900 }}>{value}%</Typography>
      <Box sx={{ mt: 0.5, height: 7, borderRadius: 99, bgcolor: (t) => alpha(t.palette.primary.main, 0.1), overflow: 'hidden', maxWidth: 100 }}>
        <Box sx={{ width: `${value}%`, height: '100%', borderRadius: 99, background: `linear-gradient(90deg, ${B.soft}, ${B.main})` }} />
      </Box>
    </Box>
  );
}

function EtaTag({ eta }) {
  const B = useBrand();
  if (!eta) return <Typography component="span" sx={{ color: 'text.disabled' }}>—</Typography>;
  const late = new Date(eta) < new Date();
  return <Tag icon={CalendarMonthIcon} label={fmtDay(eta)} color={late ? '#dc2626' : B.main} title={late ? 'Past its ETA' : 'Expected ready'} />;
}

function Person({ name, sheq }) {
  if (!name) return <Typography component="span" sx={{ color: 'text.disabled' }}>—</Typography>;
  const Icon = sheq ? ShieldIcon : PersonIcon;
  return (
    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
      <Icon sx={{ fontSize: 18, color: 'text.secondary', flexShrink: 0 }} />
      <Typography sx={{ fontSize: 13, fontWeight: 700 }} noWrap>{name}</Typography>
    </Stack>
  );
}

/** The ⋮ menu and the eye on each row. */
function RowActions({ issue, onOpen, onAccept, canCreate, navigate, toast }) {
  const [anchor, setAnchor] = useState(null);
  const stop = (fn) => (e) => { e.stopPropagation(); setAnchor(null); fn?.(); };
  return (
    <Stack direction="row" spacing={0.25} alignItems="center" onClick={(e) => e.stopPropagation()}>
      <Tooltip title={issue.kind === 'report' ? 'Open the SHEQ case' : 'Open the job card'}>
        <IconButton size="small" aria-label={`View ${issue.ref}`} onClick={stop(() => (issue.kind === 'report' ? navigate(`/sheq/cases/${issue.id}`) : onOpen(issue.id)))}><VisibilityIcon fontSize="small" /></IconButton>
      </Tooltip>
      <IconButton size="small" aria-label={`More for ${issue.ref}`} onClick={(e) => { e.stopPropagation(); setAnchor(e.currentTarget); }}><MoreVertIcon fontSize="small" /></IconButton>
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)} PaperProps={{ sx: { borderRadius: '14px', minWidth: 200 } }}>
        {issue.kind === 'job' && <MenuItem onClick={stop(() => onOpen(issue.id))}><ListItemIcon><VisibilityIcon fontSize="small" /></ListItemIcon><ListItemText>Open job card</ListItemText></MenuItem>}
        {issue.kind === 'report' && canCreate && <MenuItem disabled={!issue.report?.relatedVehicleId} onClick={stop(onAccept)}><ListItemIcon><BuildIcon fontSize="small" /></ListItemIcon><ListItemText>Create job card</ListItemText></MenuItem>}
        {issue.vehicle?.id && <MenuItem onClick={stop(() => navigate(`/fleet/vehicles/${issue.vehicle.id}`))}><ListItemIcon><LocalShippingIcon fontSize="small" /></ListItemIcon><ListItemText>Open the truck</ListItemText></MenuItem>}
        <MenuItem onClick={stop(() => { try { navigator.clipboard?.writeText(issue.ref || ''); toast.success('Copied'); } catch { /* ignore */ } })}><ListItemIcon><ContentCopyIcon fontSize="small" /></ListItemIcon><ListItemText>Copy {issue.kind === 'report' ? 'report' : 'job'} number</ListItemText></MenuItem>
      </Menu>
    </Stack>
  );
}

function IssueRow({ issue, selected, onSelect, onOpen, ...rest }) {
  const blocking = issue.group === 'BLOCKING';
  const open = () => (issue.kind === 'job' ? onOpen(issue.id) : rest.navigate(`/sheq/cases/${issue.id}`));
  return (
    <Box role="row" onClick={open} aria-label={`Open ${issue.ref}`}
      sx={{
        display: 'grid', gridTemplateColumns: COLS, columnGap: 1.5, alignItems: 'center', px: 2, py: 1.25, cursor: 'pointer', position: 'relative',
        borderBottom: '1px solid', borderColor: 'divider', bgcolor: selected ? (t) => alpha(t.palette.primary.main, 0.05) : 'transparent',
        '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.035) },
        '&::before': blocking ? { content: '""', position: 'absolute', left: 0, top: 12, bottom: 12, width: 3, borderRadius: '0 3px 3px 0', bgcolor: '#dc2626' } : {},
      }}>
      <Box onClick={(e) => e.stopPropagation()}><Checkbox size="small" checked={selected} onChange={() => onSelect(issue.id)} inputProps={{ 'aria-label': `Select ${issue.ref}` }} /></Box>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
        <TruckThumb />
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 14, fontWeight: 900 }} noWrap>{issue.vehicle?.registrationNumber || 'No truck'}</Typography>
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }} noWrap>{issue.ref}</Typography>
        </Box>
      </Stack>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 13.5, fontWeight: 800 }} noWrap>{issue.title}</Typography>
        <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap title={issue.detail}>{issue.detail || (issue.safetyCritical ? 'Safety critical' : '—')}</Typography>
      </Box>
      <Box><PriorityTag priority={issue.priority} /></Box>
      <Box><StatusTag issue={issue} /></Box>
      <Progress value={issue.progress} />
      <Person name={issue.assignee} />
      <Person name={pretty(issue.reportedBy)} sheq={issue.reportedBy === 'SHEQ'} />
      <Box>
        <Typography sx={{ fontSize: 13, fontWeight: 700 }} noWrap>{fmtDay(issue.openedAt)}</Typography>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{fmtTime(issue.openedAt)}</Typography>
      </Box>
      <Box><EtaTag eta={issue.eta} /></Box>
      <RowActions issue={issue} onOpen={onOpen} {...rest} />
    </Box>
  );
}

function IssueCard({ issue, selected, onSelect, onOpen, ...rest }) {
  const g = GROUPS[issue.group];
  const open = () => (issue.kind === 'job' ? onOpen(issue.id) : rest.navigate(`/sheq/cases/${issue.id}`));
  return (
    <Box onClick={open} sx={{ p: 1.5, borderRadius: '18px', border: '1.5px solid', borderColor: selected ? 'primary.main' : alpha(g.color, 0.25), bgcolor: 'background.paper', cursor: 'pointer', transition: 'transform .15s, box-shadow .15s', '&:hover': { transform: 'translateY(-2px)', boxShadow: `0 16px 30px -22px ${g.color}` } }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center">
        <Box onClick={(e) => e.stopPropagation()}><Checkbox size="small" checked={selected} onChange={() => onSelect(issue.id)} inputProps={{ 'aria-label': `Select ${issue.ref}` }} sx={{ ml: -1 }} /></Box>
        <StatusTag issue={issue} />
      </Stack>
      <TruckThumb size="lg" />
      <Typography sx={{ fontSize: 16, fontWeight: 900, mt: 1 }}>{issue.vehicle?.registrationNumber || 'No truck'}</Typography>
      <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{issue.ref}</Typography>
      <Typography sx={{ fontSize: 13.5, fontWeight: 800, mt: 0.75 }} noWrap>{issue.title}</Typography>
      <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap>{issue.detail || '—'}</Typography>
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 1 }}><PriorityTag priority={issue.priority} /><EtaTag eta={issue.eta} /></Stack>
      <Box sx={{ mt: 1.25 }}><Progress value={issue.progress} /></Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 1 }}>
        <Person name={issue.assignee || pretty(issue.reportedBy)} sheq={!issue.assignee && issue.reportedBy === 'SHEQ'} />
        <RowActions issue={issue} onOpen={onOpen} {...rest} />
      </Stack>
    </Box>
  );
}

/** A tile: icon in a tinted rounded square, the number and its label. */
function QueueTile({ icon: Icon, color, value, label, active, onClick, hint }) {
  return (
    <Tooltip title={hint || ''} describeChild>
      <ButtonBase onClick={onClick} aria-pressed={!!active}
        sx={{
          width: '100%', height: '100%', justifyContent: 'flex-start', gap: { xs: 1.25, xl: 1.75 }, p: { xs: 1.25, xl: 1.75 }, borderRadius: '20px', textAlign: 'left',
          background: `linear-gradient(135deg, ${alpha(color, 0.1)}, ${alpha(color, 0.03)})`,
          border: '1.5px solid', borderColor: active ? color : alpha(color, 0.16),
          boxShadow: active ? `0 14px 28px -20px ${color}` : '0 10px 24px -22px rgba(49,46,129,.5)', transition: 'transform .15s, box-shadow .15s, border-color .15s',
          '&:hover': { transform: 'translateY(-2px)', boxShadow: `0 16px 30px -22px ${color}` },
        }}>
        <Box sx={{ width: { xs: 46, xl: 58 }, height: { xs: 46, xl: 58 }, borderRadius: '15px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.13), flexShrink: 0 }}><Icon sx={{ fontSize: { xs: 26, xl: 32 } }} /></Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: { xs: 24, xl: 28 }, fontWeight: 900, lineHeight: 1.05, letterSpacing: '-0.03em' }}>{value ?? '—'}</Typography>
          <Typography sx={{ fontSize: { xs: 13, xl: 14 }, fontWeight: 850, color, lineHeight: 1.25 }}>{label}</Typography>
        </Box>
      </ButtonBase>
    </Tooltip>
  );
}

/** Issues reported per day for the last seven days. Exported for the tests. */
export function lastSevenDays(dates = [], now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Array.from({ length: 7 }, (_, i) => {
    const day = new Date(start.getTime() - (6 - i) * DAY);
    const next = new Date(day.getTime() + DAY);
    return { day, count: dates.filter((d) => d && new Date(d) >= day && new Date(d) < next).length };
  });
}

function OverviewCard({ title, children, action }) {
  return (
    <Box sx={{ p: 2, borderRadius: '22px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(49,46,129,.6)', height: '100%', boxSizing: 'border-box' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
        <Typography sx={{ fontSize: 16, fontWeight: 850 }}>{title}</Typography>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

function FilterSelect({ label, value, onChange, options, all }) {
  return (
    <TextField select size="small" label={label} value={value} onChange={(e) => onChange(e.target.value)} sx={{ minWidth: 150, flex: 1, '& .MuiOutlinedInput-root': { borderRadius: '12px', height: 44 } }}
      SelectProps={{ displayEmpty: true, renderValue: (v) => (v ? (options.find((o) => o[0] === v)?.[1] || v) : all) }} InputLabelProps={{ shrink: true }}>
      <MenuItem value="">{all}</MenuItem>
      {options.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
    </TextField>
  );
}

/** Where a TC's truck is on its way back: reported → repairing → SHEQ test → back on the road. Exported for the tests. */
export function tcStep(issue) {
  if (issue.kind === 'report') return 0;
  if (AWAITING_SHEQ.includes(issue.status)) return 2;
  if (issue.status === 'RELEASED') return 3;
  return ['REPORTED', 'REVIEWED', 'ASSIGNED'].includes(issue.status) ? 0 : 1;
}
const TC_STEPS = ['Reported', 'Repairing', 'SHEQ test', 'Back on road'];

function TcTruckCard({ issue, onOpen }) {
  const g = GROUPS[issue.group];
  const step = tcStep(issue);
  const eta = issue.eta ? new Date(issue.eta) : null;
  const late = eta && eta < new Date();
  const days = Math.max(0, Math.floor((Date.now() - new Date(issue.openedAt)) / DAY));
  const status = issue.kind === 'report' ? 'Waiting for Workshop' : issue.group === 'PARTS' ? 'Waiting for parts' : issue.group === 'SHEQ' ? 'Being tested by SHEQ' : issue.group === 'BLOCKING' ? 'Off the road' : 'Being repaired';
  return (
    <ButtonBase onClick={() => issue.kind === 'job' && onOpen(issue.id)} disabled={issue.kind !== 'job'} aria-label={`Open ${issue.vehicle?.registrationNumber || issue.ref}`}
      sx={{
        display: 'block', textAlign: 'left', width: '100%', p: 0, borderRadius: '22px', overflow: 'hidden', bgcolor: 'background.paper',
        border: '1.5px solid', borderColor: alpha(g.color, 0.25), boxShadow: `0 18px 34px -30px ${g.color}`,
        transition: 'transform .15s, box-shadow .15s', '&:hover': { transform: 'translateY(-3px)', boxShadow: `0 22px 38px -26px ${g.color}` },
      }}>
      <Box sx={{ position: 'relative', height: 132, background: `radial-gradient(70% 80% at 50% 90%, ${alpha(g.color, 0.22)}, ${alpha(g.color, 0.05)} 70%)` }}>
        <Box component="img" src={HOWO_PICTURE} alt="" loading="lazy" sx={{ position: 'absolute', left: '50%', bottom: 8, transform: 'translateX(-50%)', width: '86%', maxHeight: 112, objectFit: 'contain', filter: 'drop-shadow(0 12px 12px rgba(15,23,42,.22))' }} />
        <Box sx={{ position: 'absolute', top: 12, left: 12 }}><SoftPill label={status} color={g.color} /></Box>
        {issue.safetyCritical && <Box sx={{ position: 'absolute', top: 12, right: 12 }}><SoftPill label="Safety critical" color="#dc2626" /></Box>}
      </Box>
      <Box sx={{ p: 2 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={1}>
          <Typography sx={{ fontSize: 20, fontWeight: 900, letterSpacing: '-0.02em' }} noWrap>{issue.vehicle?.registrationNumber || 'Truck'}</Typography>
          <Typography sx={{ fontSize: 12, color: 'text.secondary', fontWeight: 650, flexShrink: 0 }}>{days ? `${days} day${days === 1 ? '' : 's'} in` : 'Today'}</Typography>
        </Stack>
        <Typography sx={{ fontSize: 14, fontWeight: 750, mt: 0.25 }} noWrap>{issue.title}</Typography>
        <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap>{issue.detail || issue.ref}</Typography>

        {/* the four steps back to the road */}
        <Stack direction="row" spacing={0.5} sx={{ mt: 1.75 }}>
          {TC_STEPS.map((label, i) => (
            <Box key={label} sx={{ flex: 1, minWidth: 0 }}>
              <Box sx={{ height: 6, borderRadius: 99, bgcolor: i < step ? 'success.main' : i === step ? g.color : (t) => alpha(t.palette.text.primary, 0.08) }} />
              <Typography sx={{ fontSize: 10.5, fontWeight: i === step ? 800 : 600, color: i === step ? g.color : 'text.secondary', mt: 0.5 }} noWrap>{label}</Typography>
            </Box>
          ))}
        </Stack>

        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.5, p: 1, borderRadius: '12px', bgcolor: (t) => alpha(late ? t.palette.error.main : t.palette.primary.main, 0.06) }}>
          <CalendarMonthIcon sx={{ fontSize: 18, color: late ? 'error.main' : 'primary.main' }} />
          <Typography sx={{ fontSize: 13, fontWeight: 750, color: late ? 'error.main' : 'text.primary' }}>
            {eta ? `${late ? 'Was due back' : 'Back by'} ${eta.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })}` : issue.kind === 'report' ? 'Workshop has not accepted it yet' : 'Workshop has not set a date yet'}
          </Typography>
        </Stack>
      </Box>
    </ButtonBase>
  );
}

function TcView({ issues, counts, loading, onOpen, onReport, canCreate }) {
  const B = useBrand();
  const [filter, setFilter] = useState(null);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = issues
    .filter((i) => !filter || i.group === filter || (filter === 'WORKSHOP' && i.group === 'REPORT'))
    .filter((i) => !q || [i.vehicle?.registrationNumber, i.title, i.ref].some((x) => String(x || '').toLowerCase().includes(q)))
    .sort((a, b) => (b.group === 'BLOCKING') - (a.group === 'BLOCKING') || new Date(a.openedAt) - new Date(b.openedAt));
  const tiles = [
    [null, 'My trucks in the workshop', issues.length, LocalShippingIcon, B.main],
    ['BLOCKING', 'Off the road', counts.BLOCKING, BlockIcon, '#dc2626'],
    ['PARTS', 'Waiting for parts', counts.PARTS, Inventory2Icon, '#ea580c'],
    ['SHEQ', 'Almost ready', counts.SHEQ, ScienceIcon, '#0d9488'],
  ];
  return (
    <>
      {/* ── Banner ── */}
      <Box sx={{
        position: 'relative', overflow: 'hidden', mb: 1.75, px: { xs: 2, md: 2.5 }, py: { xs: 2, md: 2.5 }, borderRadius: '24px',
        background: (t) => (t.palette.mode === 'dark' ? 'linear-gradient(120deg, #1e1b4b, #312e81)' : `linear-gradient(120deg, #ffffff 0%, ${B.mist} 60%, ${B.wash} 100%)`),
        border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.14), boxShadow: '0 22px 44px -38px rgba(79,70,229,.7)',
      }}>
        <Box aria-hidden sx={{ display: { xs: 'none', md: 'block' }, position: 'absolute', top: 0, bottom: 0, right: 0, width: '40%', clipPath: 'polygon(16% 0, 100% 0, 100% 100%, 0 100%)', background: `linear-gradient(120deg, ${B.light} 0%, ${B.mid} 45%, ${B.deep} 100%)` }} />
        <Box component="img" src={HOWO_PICTURE} alt="" aria-hidden sx={{ display: { xs: 'none', md: 'block' }, position: 'absolute', right: 20, bottom: 8, height: '84%', maxWidth: '34%', objectFit: 'contain', filter: 'drop-shadow(0 14px 14px rgba(30,27,75,.45))' }} />
        <Stack spacing={1.5} sx={{ position: 'relative', maxWidth: { md: '60%' } }}>
          <Stack direction="row" spacing={2} alignItems="center">
            <Box sx={{ width: 58, height: 58, borderRadius: '17px', display: 'grid', placeItems: 'center', color: '#fff', background: `linear-gradient(135deg, ${B.light}, ${B.mid})`, boxShadow: `0 12px 24px -12px ${B.mid}`, flexShrink: 0 }}><BuildIcon sx={{ fontSize: 30 }} /></Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography component="h1" sx={{ fontSize: { xs: 24, md: 30 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.1 }}>My Trucks in the Workshop</Typography>
              <Typography sx={{ fontSize: 14.5, color: 'text.secondary', mt: 0.25 }}>
                {loading && !issues.length ? 'Loading…' : issues.length ? `${issues.length} of your trucks ${issues.length === 1 ? 'is' : 'are'} with Workshop. Here is when they will be back.` : 'None of your trucks is in the workshop.'}
              </Typography>
            </Box>
          </Stack>
          {canCreate && (
            <Box><Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={onReport} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 42, px: 2, bgcolor: B.main, '&:hover': { bgcolor: B.dark } }}>Report a truck problem</Button></Box>
          )}
        </Stack>
      </Box>

      {/* ── Four tiles ── */}
      <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0,1fr))' }, mb: 1.75 }}>
        {tiles.map(([key, label, value, Icon, color]) => (
          <QueueTile key={label} icon={Icon} color={color} value={loading && !issues.length ? null : value} label={label} active={filter === key} onClick={() => setFilter((f) => (f === key ? null : key))} />
        ))}
      </Box>

      {issues.length > 3 && (
        <TextField size="small" fullWidth placeholder="Find one of your trucks…" value={query} onChange={(e) => setQuery(e.target.value)} sx={{ mb: 1.5 }}
          inputProps={{ 'aria-label': 'Find a truck' }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px', height: 44, bgcolor: 'background.paper' } }} />
      )}

      {loading && !issues.length ? (
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(3, minmax(0,1fr))' } }}>{[0, 1, 2].map((k) => <Skeleton key={k} variant="rounded" height={300} animation="wave" sx={{ borderRadius: '22px' }} />)}</Box>
      ) : !issues.length ? (
        <Stack alignItems="center" spacing={1} sx={{ py: 7, px: 2, textAlign: 'center', bgcolor: 'background.paper', borderRadius: '22px', border: '1px dashed', borderColor: 'divider' }}>
          <Box sx={{ width: 64, height: 64, borderRadius: '20px', display: 'grid', placeItems: 'center', color: 'success.main', bgcolor: (t) => alpha(t.palette.success.main, 0.1) }}><TaskAltIcon sx={{ fontSize: 32 }} /></Box>
          <Typography sx={{ fontWeight: 900, fontSize: 18 }}>All your trucks are on the road</Typography>
          <Typography sx={{ fontSize: 13.5, color: 'text.secondary', maxWidth: 420 }}>If one of them has a problem, report it and Workshop takes it from there. You will see it here until it is back.</Typography>
          {canCreate && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={onReport} sx={{ mt: 1, borderRadius: '12px', textTransform: 'none', fontWeight: 800 }}>Report a truck problem</Button>}
        </Stack>
      ) : (
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(3, minmax(0,1fr))', xl: 'repeat(4, minmax(0,1fr))' } }}>
          {shown.map((i) => <TcTruckCard key={`${i.kind}-${i.id}`} issue={i} onOpen={onOpen} />)}
          {!shown.length && <Typography sx={{ py: 5, textAlign: 'center', color: 'text.secondary', fontSize: 13, gridColumn: '1 / -1' }}>None of your trucks matches.</Typography>}
        </Box>
      )}
    </>
  );
}

/**
 * One job card, opened: the 3D truck with the job's parts lit up beside what
 * is wrong, where the repair is and when it should be ready; then the work
 * (diagnosis, parts, next step), the settings and the history, and the thread.
 */
function JobCard({ job, canEditParts, canSheqDecide, busy, partsCatalog, partForm, setPartForm, searchPartsCatalog, submitPart, deletePart, advance, navigate, onClose, onRefresh }) {
  const B = useBrand();
  const [label, c] = QUEUE_STATUS[job.status] || [pretty(job.status), '#64748b'];
  const impact = IMPACT[job.operationalImpact] || IMPACT.MONITOR;
  const parts = useMemo(() => jobParts(job.components || []), [job.components]);
  const states = useMemo(() => Object.fromEntries(parts.map((pt) => [pt.code, { status: 'UNDER_REPAIR' }])), [parts]);
  const [etaEdit, setEtaEdit] = useState(false);
  const eta = job.expectedReadyAt ? new Date(job.expectedReadyAt) : null;
  const late = eta && eta < new Date() && job.status !== 'RELEASED';
  const iso = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const fmt = (d) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const partsTotal = (job.parts || []).reduce((sum, pt) => sum + Number(pt.totalCost || 0), 0);

  return (
    <>
      {/* ── Top: the truck in 3D, and the essentials ── */}
      <Box sx={{ position: 'relative', p: { xs: 2, md: 2.5 }, background: (t) => `linear-gradient(135deg, ${alpha(c, 0.1)}, ${alpha(t.palette.background.paper, 0)} 60%)`, borderBottom: '1px solid', borderColor: 'divider' }}>
        <IconButton aria-label="Close job card" onClick={onClose} sx={{ position: 'absolute', top: 12, right: 12, zIndex: 2, bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' }}><CloseIcon /></IconButton>
        <Box sx={{ display: 'grid', gap: 2.5, alignItems: 'stretch', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1.15fr) minmax(0, 1fr)' } }}>
          <Box sx={{ minWidth: 0, borderRadius: '20px', overflow: 'hidden', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' }}>
            <Suspense fallback={<Skeleton variant="rectangular" height={360} animation="wave" />}>
              <Truck3DViewer
                truckNumber={job.vehicle?.registrationNumber}
                componentStates={parts.length ? states : null}
                selectedComponent={parts[0]?.part || null}
                height={{ xs: 280, md: 360 }}
                showViews={false}
                autoRotate={!parts.length}
              />
            </Suspense>
            {parts.length > 0 && (
              <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ px: 1.5, py: 1, borderTop: '1px solid', borderColor: 'divider' }}>
                <Typography sx={{ fontSize: 12, fontWeight: 800, color: 'text.secondary' }}>On this job:</Typography>
                {parts.map((pt) => <SoftPill key={pt.code} label={pt.name} color="#2563eb" />)}
              </Stack>
            )}
          </Box>

          <Box sx={{ minWidth: 0, pr: { md: 5 } }}>
            <Typography sx={{ fontSize: 12, fontWeight: 800, color: 'text.secondary', fontFamily: 'ui-monospace, monospace' }}>{job.jobNumber}</Typography>
            <Typography sx={{ fontSize: 30, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.1 }}>{job.vehicle?.registrationNumber || 'Unknown truck'}</Typography>
            <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>{[job.vehicle?.make, job.vehicle?.model].filter(Boolean).join(' ') || 'Truck'}{job.vehicle?.status ? ` · ${pretty(job.vehicle.status)}` : ''}</Typography>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1.25 }}>
              <SoftPill label={label} color={c} />
              <Tooltip title={impact.text}><Box component="span"><SoftPill label={impact.label} color={impact.color} /></Box></Tooltip>
              {job.safetyCritical && <SoftPill label="Safety critical" color="#dc2626" />}
              {!!job.reworkCount && <SoftPill label={`Rework ${job.reworkCount}`} color="#d97706" />}
              {job.costResponsibility && <SoftPill label={`Paid by ${pretty(job.costResponsibility).toLowerCase()}`} color={job.costResponsibility === 'INSURANCE' ? '#0284c7' : '#64748b'} />}
            </Stack>

            <Box sx={{ mt: 1.75, p: 1.5, borderRadius: '16px', bgcolor: (t) => alpha(t.palette.error.main, 0.05), border: '1px solid', borderColor: (t) => alpha(t.palette.error.main, 0.15) }}>
              <Stack direction="row" spacing={0.75} alignItems="center"><ReportIcon sx={{ fontSize: 17, color: 'error.main' }} /><Typography sx={{ fontSize: 12, fontWeight: 800, color: 'error.main', textTransform: 'uppercase', letterSpacing: '.05em' }}>The problem</Typography></Stack>
              <Typography sx={{ fontSize: 14.5, fontWeight: 700, mt: 0.5 }}>{job.defect || job.category || 'Not described'}</Typography>
              {job.description && job.description !== job.defect && <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.25 }}>{job.description}</Typography>}
            </Box>

            <Stack spacing={0.9} sx={{ mt: 1.75 }}>
              <Fact icon={EventIcon} label="Opened">{fmt(job.createdAt)} · {daysInWorkshop(job.createdAt).toLowerCase()}</Fact>
              <Fact icon={ScheduleIcon} label="Ready by">
                {etaEdit ? (
                  <TextField size="small" type="date" autoFocus defaultValue={eta ? iso(eta) : ''} inputProps={{ min: iso(job.createdAt), 'aria-label': 'Ready by' }}
                    onBlur={(e) => { setEtaEdit(false); const v = e.target.value; if (v !== (eta ? iso(eta) : '')) advance({ expectedReadyAt: v ? `${v}T17:00:00` : null }); }}
                    sx={{ '& .MuiOutlinedInput-root': { borderRadius: '10px', height: 34 } }} />
                ) : (
                  <Stack direction="row" spacing={0.5} alignItems="center">
                    <Box component="span" sx={{ color: late ? 'error.main' : eta ? 'text.primary' : 'text.disabled' }}>{eta ? `${fmt(eta)}${late ? ' · late' : ''}` : 'Not set'}</Box>
                    {canEditParts && job.status !== 'RELEASED' && <IconButton size="small" aria-label="Set the ETA" onClick={() => setEtaEdit(true)} sx={{ p: 0.4 }}><EditCalendarIcon sx={{ fontSize: 17, color: 'primary.main' }} /></IconButton>}
                  </Stack>
                )}
              </Fact>
              <Fact icon={AssignmentIcon} label="Raised by">
                {pretty(job.source || 'WORKSHOP')}
                {job.sourceReport && <Button size="small" endIcon={<OpenInNewIcon sx={{ fontSize: 14 }} />} onClick={() => navigate(`/sheq/cases/${job.sourceReport.id}`)} sx={{ ml: 0.5, py: 0, textTransform: 'none', fontWeight: 750 }}>Case {job.sourceReport.reportNumber}</Button>}
              </Fact>
              <Fact icon={PersonIcon} label="Mechanic">{job.assignedToId ? job.assignedTo?.name || job.assignedToId : <Box component="span" sx={{ color: 'text.disabled' }}>Not assigned</Box>}</Fact>
              <Fact icon={PaidIcon} label="Cost so far">{money(job.totalCost, job.currency)}</Fact>
            </Stack>
            {job.vehicle?.id && (
              <Button size="small" startIcon={<LocalShippingIcon />} onClick={() => navigate(`/fleet/vehicles/${job.vehicle.id}`)} sx={{ mt: 1.25, textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Open the truck</Button>
            )}
          </Box>
        </Box>
        <Box sx={{ mt: 2.25, mb: -2.25 }}><JobProgress job={job} /></Box>
      </Box>

      <DialogContent sx={{ p: { xs: 2, md: 2.5 } }}>
        {job.sheqReturnReason && !AWAITING_SHEQ.includes(job.status) && job.status !== 'RELEASED' && (
          <Alert severity="warning" sx={{ mb: 2, borderRadius: '14px' }}>
            <strong>Sent back by SHEQ{job.reworkCount ? ` (rework ${job.reworkCount})` : ''}:</strong> {job.sheqReturnReason}
            {job.sheqReturnedAt ? <Typography variant="caption" display="block" color="text.secondary">{new Date(job.sheqReturnedAt).toLocaleString()}</Typography> : null}
          </Alert>
        )}
        {BLOCKING.includes(job.operationalImpact) && job.status !== 'RELEASED' && (
          <Alert severity="error" icon={<HealthAndSafetyIcon />} sx={{ mb: 2, borderRadius: '14px' }}>This truck is on an operational hold. Dispatch stays blocked until SHEQ tests and releases it.</Alert>
        )}

        <BreakdownBanner job={job} />
        <InsuranceClaimBanner job={job} />
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1.5fr) minmax(0, 1fr)' }, alignItems: 'start' }}>
          {/* ── The work ── */}
          <Stack spacing={2}>
            {/* What happens next: the step buttons, SHEQ testing, or closed */}
            {stageOf(job.status) === 0 && (
              <Panel icon={TaskAltIcon} title="Next step" tone={B.main}>
                <Stack direction="row" spacing={0.8} flexWrap="wrap" useFlexGap>
                  {canEditParts && (job.nextStatuses || JOB_NEXT[job.status] || []).map((st) => (
                    <Button key={st} disableElevation variant={st === 'COMPLETED' ? 'contained' : 'outlined'} color={st === 'COMPLETED' ? 'success' : 'primary'}
                      disabled={st === 'COMPLETED' && job.completion?.ok === false} onClick={() => advance({ toStatus: st })}
                      sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800 }}>{NEXT_LABEL[st] || pretty(st)}</Button>
                  ))}
                  {canEditParts && job.completion && !job.completion.ok && (job.nextStatuses || JOB_NEXT[job.status] || []).includes('COMPLETED') && (
                    <Typography sx={{ width: '100%', fontSize: 12.5, color: 'warning.main', fontWeight: 700 }}>Before sending to SHEQ: {job.completion.reason}</Typography>
                  )}
                  {job.status === 'AWAITING_PAYMENT' && (
                    <Typography sx={{ width: '100%', fontSize: 12.5, color: 'text.secondary' }}>
                      The garage holds the truck until it is paid. {job.awaitingPayment?.paidAt ? `Finance paid${job.awaitingPayment.billNumber ? ` bill ${job.awaitingPayment.billNumber}` : ''} — collect the truck.` : 'Finance has been told; you will be notified when the bill is paid.'}
                    </Typography>
                  )}
                  {!canEditParts && <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>Workshop is working on this truck. You will be told when SHEQ releases it.</Typography>}
                </Stack>
              </Panel>
            )}
            {stageOf(job.status) === 1 && (
              <Panel icon={HealthAndSafetyIcon} title="SHEQ testing" tone="#0d9488"
                action={canSheqDecide ? <Button size="small" variant="contained" disableElevation onClick={() => navigate('/sheq/workshop-releases')} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>Open in SHEQ</Button> : null}>
                <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>
                  Workshop finished the repair{job.sentToSheqAt ? ` on ${new Date(job.sentToSheqAt).toLocaleString()}` : ''}. SHEQ now tests the truck and releases it to Fleet, or sends it back.
                </Typography>
              </Panel>
            )}
            {stageOf(job.status) === 2 && (
              <Panel icon={CheckCircleIcon} title="Released to Fleet" tone="#16a34a">
                <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>Tested by SHEQ and released{job.releasedAt ? ` on ${new Date(job.releasedAt).toLocaleString()}` : ''}.{job.releaseNotes ? ` ${job.releaseNotes}` : ''} This job card is closed.</Typography>
              </Panel>
            )}

            <Panel icon={EngineeringIcon} title="Diagnosis">
              {canEditParts ? (
                <TextField fullWidth multiline minRows={2} placeholder="What the mechanic found" defaultValue={job.diagnosis || ''} onBlur={(e) => e.target.value !== (job.diagnosis || '') && advance({ diagnosis: e.target.value })} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' } }} />
              ) : (
                <Typography sx={{ fontSize: 13.5, color: job.diagnosis ? 'text.primary' : 'text.secondary' }}>{job.diagnosis || 'Workshop has not recorded a diagnosis yet.'}</Typography>
              )}
            </Panel>

            <Panel icon={Inventory2Icon} title="Parts used" action={partsTotal ? <Typography sx={{ fontSize: 13, fontWeight: 800 }}>{money(partsTotal, job.currency)}</Typography> : null}>
              <Stack spacing={0.75}>
                {(job.parts || []).map((pt) => (
                  <Stack key={pt.id} direction="row" spacing={1} alignItems="center" sx={{ p: 1, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Typography sx={{ fontSize: 13.5, fontWeight: 750 }} noWrap>{pt.name}</Typography>
                      <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{Number(pt.quantity)} × {money(pt.unitCost, job.currency)}{pt.issuedFromStock ? ' · from stock' : ''}</Typography>
                    </Box>
                    <Typography sx={{ fontSize: 13.5, fontWeight: 850 }}>{money(pt.totalCost, job.currency)}</Typography>
                    {canEditParts && <IconButton size="small" aria-label={`Remove ${pt.name}`} onClick={() => deletePart(pt.id)}><DeleteOutlineIcon fontSize="small" /></IconButton>}
                  </Stack>
                ))}
                {!(job.parts || []).length && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No parts recorded yet.</Typography>}
              </Stack>
              {canEditParts && job.status !== 'RELEASED' && (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ mt: 1.5 }}>
                  <Autocomplete
                    size="small" sx={{ flex: 2, minWidth: 180 }} freeSolo options={partsCatalog}
                    getOptionLabel={(o) => (typeof o === 'string' ? o : `${o.name}${o.sku ? ` (${o.sku})` : ''} · ${o.quantity} in stock`)}
                    onInputChange={(_e, value, reason) => { if (reason === 'input') { setPartForm((f) => ({ ...f, name: value, inventoryItemId: '' })); searchPartsCatalog(value); } }}
                    onChange={(_e, value) => {
                      if (value && typeof value === 'object') setPartForm((f) => ({ ...f, inventoryItemId: value.id, name: value.name, unitCost: value.unitCost ?? f.unitCost }));
                      else setPartForm((f) => ({ ...f, inventoryItemId: '' }));
                    }}
                    renderInput={(params) => <TextField {...params} label="Part" placeholder="Search stock or type" sx={{ '& .MuiOutlinedInput-root': { borderRadius: '11px' } }} />}
                  />
                  <TextField size="small" type="number" label="Qty" sx={{ width: 80, '& .MuiOutlinedInput-root': { borderRadius: '11px' } }} value={partForm.quantity} onChange={(e) => setPartForm((f) => ({ ...f, quantity: e.target.value }))} />
                  <TextField size="small" type="number" label="Unit cost" sx={{ width: 120, '& .MuiOutlinedInput-root': { borderRadius: '11px' } }} value={partForm.unitCost} onChange={(e) => setPartForm((f) => ({ ...f, unitCost: e.target.value }))} />
                  {!job.stockApprovalRequired && <Tooltip title={partForm.inventoryItemId ? 'Issue this part at the store’s average cost' : 'Pick a part from stock to deduct it'}>
                    <FormControlLabel sx={{ whiteSpace: 'nowrap', mr: 0 }} control={<Switch size="small" checked={partForm.issuedFromStock} disabled={!partForm.inventoryItemId} onChange={(e) => setPartForm((f) => ({ ...f, issuedFromStock: e.target.checked }))} />} label={<Typography sx={{ fontSize: 12.5 }}>From stock</Typography>} />
                  </Tooltip>}
                  <Button variant="contained" disableElevation disabled={busy === 'add-part'} onClick={submitPart} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800 }}>Add</Button>
                </Stack>
              )}
            </Panel>

            <JobStoresPanel job={job} Panel={Panel} onChanged={onRefresh} />
            <LabourPanel job={job} Panel={Panel} canEdit={canEditParts} onChanged={onRefresh} />
            <EstimatePanel job={job} Panel={Panel} canEdit={canEditParts} onChanged={onRefresh} />
            <InspectionPanel job={job} Panel={Panel} canEdit={canEditParts} onChanged={onRefresh} />
            <ComponentsPanel job={job} Panel={Panel} />
            <WorkshopFuelPanel job={job} Panel={Panel} canEdit={canEditParts} onChanged={onRefresh} />
          </Stack>

          {/* ── Settings, the truck's record and the history ── */}
          <Stack spacing={2}>
            <Panel icon={TuneIcon} title="Impact & safety">
              <Stack spacing={1.25}>
                <FormControl size="small" fullWidth>
                  <InputLabel>Can the truck keep working?</InputLabel>
                  <Select disabled={!canEditParts} label="Can the truck keep working?" value={job.operationalImpact || 'MONITOR'} onChange={(e) => advance({ operationalImpact: e.target.value })} sx={{ borderRadius: '11px' }}>
                    {Object.entries(IMPACT).map(([k, it]) => <MenuItem key={k} value={k}><Box><Typography sx={{ fontSize: 13.5, fontWeight: 750 }}>{it.label}</Typography><Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{it.text}</Typography></Box></MenuItem>)}
                  </Select>
                </FormControl>
                <FormControlLabel control={<Switch disabled={!canEditParts} checked={!!job.safetyCritical} onChange={(e) => advance({ safetyCritical: e.target.checked })} />} label={<Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>Safety critical: SHEQ must release</Typography>} />
                {canEditParts && (
                  <Stack direction="row" spacing={1}>
                    <TextField fullWidth size="small" label="Mechanic" defaultValue={job.assignedToId || ''} onBlur={(e) => e.target.value !== (job.assignedToId || '') && advance({ assignedToId: e.target.value })} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '11px' } }} />
                    {!(job.labour || []).length && <TextField fullWidth size="small" type="number" label="Labour cost" defaultValue={job.labourCost ?? 0} onBlur={(e) => Number(e.target.value) !== Number(job.labourCost) && advance({ labourCost: Number(e.target.value) })} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '11px' } }} />}
                  </Stack>
                )}
              </Stack>
            </Panel>

            {job.vehicleExpense && (
              <Panel icon={PaidIcon} title="This truck in the workshop">
                <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 1 }}>
                  {[['All-time cost', money(job.vehicleExpense.totalCost, job.vehicleExpense.currency)], ['Job cards', job.vehicleExpense.totalJobs], ['Open', job.vehicleExpense.openJobs]].map(([k, v]) => (
                    <Box key={k} sx={{ p: 1, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 700 }}>{k}</Typography>
                      <Typography sx={{ fontSize: 15, fontWeight: 900 }} noWrap>{v}</Typography>
                    </Box>
                  ))}
                </Box>
              </Panel>
            )}

            <Panel icon={TimelineIcon} title="History">
              <Box sx={{ position: 'relative', pl: 2.25 }}>
                <Box sx={{ position: 'absolute', left: 6, top: 6, bottom: 6, width: 2, borderRadius: 2, bgcolor: 'divider' }} />
                <Stack spacing={1.25}>
                  {[...(job.history || [])].map((h) => {
                    const [hl, hc] = QUEUE_STATUS[h.toStatus] || [pretty(h.toStatus), '#64748b'];
                    return (
                      <Box key={h.id} sx={{ position: 'relative' }}>
                        <Box sx={{ position: 'absolute', left: -21, top: 4, width: 12, height: 12, borderRadius: '50%', bgcolor: hc, border: '2px solid', borderColor: 'background.paper' }} />
                        <Typography sx={{ fontSize: 13.5, fontWeight: 800, color: hc }}>{hl}</Typography>
                        {h.reason && <Typography sx={{ fontSize: 12.5 }}>{h.reason}</Typography>}
                        <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{new Date(h.createdAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</Typography>
                      </Box>
                    );
                  })}
                  <Box sx={{ position: 'relative' }}>
                    <Box sx={{ position: 'absolute', left: -21, top: 4, width: 12, height: 12, borderRadius: '50%', bgcolor: B.mid, border: '2px solid', borderColor: 'background.paper' }} />
                    <Typography sx={{ fontSize: 13.5, fontWeight: 800, color: B.mid }}>Job card opened</Typography>
                    <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{new Date(job.createdAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} · by {pretty(job.source || 'WORKSHOP')}</Typography>
                  </Box>
                </Stack>
              </Box>
            </Panel>
          </Stack>
        </Box>

        <Box sx={{ mt: 2 }}>
          <OperationalThread entityType="WORKSHOP_JOB" entityId={job.id} companyId={job.companyId} sourceModule="WORKSHOP" title="Conversation about this truck" />
        </Box>
      </DialogContent>
    </>
  );
}

export default function WorkshopQueue() {
  const confirm = useConfirm();
  const B = useBrand();
  const { toast } = useToast();
  const { user } = useAuth();
  const navigate = useNavigate();
  const canSheqDecide = ['SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'GENERAL_MANAGER', 'GCEO'].includes(user?.role);
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState({ pending: [], jobs: [] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(null);
  const [job, setJob] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [vehicles, setVehicles] = useState([]);
  const [createForm, setCreateForm] = useState({ vehicleId: '', category: 'GENERAL', defect: '', description: '', severity: 'MEDIUM', operationalImpact: 'MONITOR', safetyCritical: false });
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkStep, setBulkStep] = useState('upload'); // upload | preview | done
  const [bulkFile, setBulkFile] = useState(null);
  const [bulkResult, setBulkResult] = useState(null);
  const [bulkPreview, setBulkPreview] = useState([]);
  const [bulkIncluded, setBulkIncluded] = useState({});
  const [bulkSummary, setBulkSummary] = useState(null);
  const [partsCatalog, setPartsCatalog] = useState([]);
  const [partForm, setPartForm] = useState({ inventoryItemId: '', name: '', quantity: 1, unitCost: '', issuedFromStock: false });
  const canCreateJob = ['SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'TRANSPORT_COORDINATOR', 'DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER'].includes(user?.role);
  const canEditParts = ['SUPER_ADMIN', 'ICT_ADMIN', 'DEPARTMENT_MANAGER', 'WORKSHOP_MANAGER'].includes(user?.role);

  const load = useCallback(async () => {
    setLoading(true);
    try { const { data } = await api.get('/workshop/queue'); setData(data.data || { pending: [], jobs: [] }); }
    catch { setData({ pending: [], jobs: [] }); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  // Notification links open the job card directly: /workshop/issues?job=<id>
  useEffect(() => {
    const id = params.get('job');
    if (id) { openJob(id); params.delete('job'); setParams(params, { replace: true }); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const createJob = async (reportId) => {
    setBusy(reportId);
    try { const { data } = await api.post(`/workshop/from-report/${reportId}`, {}, { _silent: true }); toast.success(`Job ${data.data.jobNumber} ${data.created ? 'created' : '(already linked)'}`); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); } finally { setBusy(null); }
  };

  const openJob = async (id) => { try { const { data } = await api.get(`/workshop/jobs/${id}`); setJob(data.data); if (data.data.stockApprovalRequired) setPartForm((form) => ({ ...form, issuedFromStock: false })); if (!partsCatalog.length) searchPartsCatalog(); } catch { toast.error('Could not load job'); } };
  const advance = async (patch) => {
    try {
      await api.patch(`/workshop/jobs/${job.id}/advance`, patch, { _silent: true });
      if (patch.toStatus === 'COMPLETED') toast.success('Sent to SHEQ for testing');
      await openJob(job.id); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };

  const searchPartsCatalog = async (search) => {
    try { const { data } = await api.get('/workshop/parts-catalog', { params: search ? { search } : undefined, _silent: true }); setPartsCatalog(data.data || []); }
    catch { setPartsCatalog([]); }
  };
  const submitPart = async () => {
    if (!partForm.inventoryItemId && !partForm.name.trim()) return toast.error('Pick a part or enter its name');
    if (!Number(partForm.quantity) || Number(partForm.quantity) <= 0) return toast.error('Enter a quantity greater than zero');
    setBusy('add-part');
    try {
      await api.post(`/workshop/jobs/${job.id}/parts`, {
        inventoryItemId: partForm.inventoryItemId || undefined,
        name: partForm.name.trim() || undefined,
        quantity: Number(partForm.quantity),
        unitCost: partForm.unitCost === '' ? undefined : Number(partForm.unitCost),
        issuedFromStock: partForm.issuedFromStock,
      }, { _silent: true });
      toast.success('Part recorded');
      setPartForm({ inventoryItemId: '', name: '', quantity: 1, unitCost: '', issuedFromStock: false });
      await openJob(job.id);
      load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not record part'); }
    finally { setBusy(null); }
  };
  const deletePart = async (partId) => {
    if (!(await confirm({ title: 'Remove this part from the job?', message: 'It comes off the job card and its cost.', confirmLabel: 'Remove part', tone: 'danger' }))) return;
    try { await api.delete(`/workshop/jobs/${job.id}/parts/${partId}`, { _silent: true }); toast.success('Part removed'); await openJob(job.id); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not remove part'); }
  };

  const openCreate = async () => {
    setCreateOpen(true);
    if (!vehicles.length) {
      try { const { data: v } = await api.get('/workshop/vehicles', { _silent: true }); setVehicles(v.data || []); }
      catch (e) { toast.error(e.response?.data?.message || 'Could not load trucks'); }
    }
  };
  const openBreakdown = async () => {
    setBreakdownOpen(true);
    if (!vehicles.length) {
      try { const { data: v } = await api.get('/workshop/vehicles', { _silent: true }); setVehicles(v.data || []); }
      catch (e) { toast.error(e.response?.data?.message || 'Could not load trucks'); }
    }
  };
  const submitDirectJob = async () => {
    if (!createForm.vehicleId || !createForm.defect.trim()) return toast.error('Select a truck and describe the defect');
    setBusy('direct-create');
    try {
      const { data: r } = await api.post('/workshop/jobs', createForm, { _silent: true });
      toast.success(`Job ${r.data.jobNumber} created and sent to Workshop`);
      setCreateOpen(false);
      setCreateForm({ vehicleId: '', category: 'GENERAL', defect: '', description: '', severity: 'MEDIUM', operationalImpact: 'MONITOR', safetyCritical: false });
      load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create job card'); }
    finally { setBusy(null); }
  };
  const downloadTemplate = async () => {
    try {
      const r = await api.get('/workshop/jobs/import-template.xlsx', { responseType: 'blob', _silent: true });
      const url = URL.createObjectURL(r.data); const a = document.createElement('a'); a.href = url; a.download = 'workshop-job-card-import-template.xlsx'; a.click(); URL.revokeObjectURL(url);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not download template'); }
  };
  const previewBulk = async () => {
    if (!bulkFile) return toast.error('Choose an Excel or CSV file');
    setBusy('bulk-preview');
    try {
      const form = new FormData(); form.append('file', bulkFile);
      const { data: r } = await api.post('/workshop/jobs/bulk/preview', form, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      const rows = r.data?.preview || [];
      const inc = buildBulkImportSelection(rows);
      setBulkPreview(rows);
      setBulkIncluded(inc);
      setBulkSummary(r.data?.summary || null);
      setBulkStep('preview');
      if (!rows.length) toast.warning('No rows found in the uploaded file');
    } catch (e) { toast.error(e.response?.data?.message || 'Preview failed'); }
    finally { setBusy(null); }
  };
  const toggleBulkRow = (row) => setBulkIncluded((prev) => ({ ...prev, [row]: !prev[row] }));
  const bulkSelectedCount = bulkPreview.filter((p) => bulkIncluded[p.row]).length;

  const submitBulk = async () => {
    if (!bulkFile) return toast.error('Choose an Excel or CSV file');
    const excludeRows = bulkPreview.filter((p) => !bulkIncluded[p.row]).map((p) => p.row);
    if (!bulkSelectedCount) return toast.error('Select at least one row to create');
    setBusy('bulk-create');
    try {
      const form = new FormData();
      form.append('file', bulkFile);
      if (excludeRows.length) form.append('excludeRows', JSON.stringify(excludeRows));
      const { data: r } = await api.post('/workshop/jobs/bulk', form, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      setBulkResult(r.data); setBulkStep('done'); toast.success(`${r.data.created} job card(s) created`); load();
    } catch (e) { setBulkResult(e.response?.data?.data || null); toast.error(e.response?.data?.message || 'Bulk upload failed'); }
    finally { setBusy(null); }
  };
  const resetBulk = () => {
    setBulkStep('upload'); setBulkFile(null); setBulkResult(null); setBulkPreview([]); setBulkIncluded({}); setBulkSummary(null);
  };

  const [tile, setTile] = useState(null);
  const [query, setQuery] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [fPriority, setFPriority] = useState('');
  const [fType, setFType] = useState('');
  const [fAssignee, setFAssignee] = useState('');
  const [view, setView] = useState('list');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [selected, setSelected] = useState(() => new Set());

  const isTc = user?.role === 'TRANSPORT_COORDINATOR';
  const issues = toIssues(data);
  const counts = Object.fromEntries(Object.keys(GROUPS).map((k) => [k, issues.filter((i) => i.group === k).length]));
  const total = issues.length;
  const filtered = filterIssues(issues, { group: tile, query, status: fStatus, priority: fPriority, type: fType, assignee: fAssignee });
  const pages = Math.max(1, Math.ceil(filtered.length / perPage));
  const pageNo = Math.min(page, pages);
  const shown = filtered.slice((pageNo - 1) * perPage, pageNo * perPage);
  let at = 0;
  const ring = total ? `conic-gradient(${Object.entries(GROUPS).map(([k, g]) => { const from = at; at += (counts[k] / total) * 360; return `${g.color} ${from}deg ${at}deg`; }).join(', ')})` : B.wash;
  const week = lastSevenDays(issues.map((i) => i.openedAt));
  const weekTop = Math.max(5, Math.ceil(Math.max(...week.map((w) => w.count)) / 5) * 5);
  const statusOptions = [...new Set(issues.map((i) => i.status))].map((st) => [st, st === 'PENDING' ? 'Waiting for a job card' : (QUEUE_STATUS[st] || [pretty(st)])[0]]);
  const typeOptions = [...new Set(issues.map((i) => i.type).filter(Boolean))].map((t) => [t, t]);
  const assigneeOptions = [['__none', 'Not assigned'], ...[...new Set(issues.map((i) => i.assignee).filter(Boolean))].map((n) => [n, n])];
  const allOnPageSelected = shown.length > 0 && shown.every((i) => selected.has(i.id));
  const toggleOne = (id) => setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const togglePage = () => setSelected((prev) => { const n = new Set(prev); shown.forEach((i) => (allOnPageSelected ? n.delete(i.id) : n.add(i.id))); return n; });
  const exportSelected = () => {
    const rows = issues.filter((i) => selected.has(i.id));
    const head = ['Truck', 'Reference', 'Issue', 'Priority', 'Status', 'Progress %', 'Assigned to', 'Reported by', 'Opened', 'ETA'];
    const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [head, ...rows.map((i) => [i.vehicle?.registrationNumber, i.ref, i.title, i.priority, GROUPS[i.group].label, i.progress, i.assignee, pretty(i.reportedBy), fmtDay(i.openedAt), i.eta ? fmtDay(i.eta) : ''])].map((r) => r.map(cell).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = 'workshop-issues.csv'; link.click(); URL.revokeObjectURL(url);
  };
  const rowProps = { onOpen: openJob, navigate, toast, canCreate: canCreateJob };
  const quick = [
    ['Report Issue', AddCircleIcon, B.main, () => navigate('/report')],
    canCreateJob && ['Create Work Order', PostAddIcon, '#2563eb', openCreate],
    canCreateJob && ['Report a Breakdown', CarCrashIcon, '#dc2626', openBreakdown],
    canCreateJob && ['Bulk Upload', UploadFileIcon, '#0d9488', () => { resetBulk(); setBulkOpen(true); }],
    ['Schedule Service', EventAvailableIcon, '#ea580c', () => navigate('/workshop/maintenance-plans')],
  ].filter(Boolean);
  const pickGroup = (k) => { setTile((t) => (t === k ? null : k)); setPage(1); };

  return (
    <Deck label="Workshop issue queue">
      {isTc ? (
        <TcView issues={issues} counts={counts} loading={loading} onOpen={openJob} onReport={openCreate} canCreate={canCreateJob} />
      ) : (<>
      {/* ── Banner ── */}
      <Box sx={{
        position: 'relative', overflow: 'hidden', mb: 1.75, px: { xs: 2, md: 2.5 }, py: { xs: 2, md: 2.75 }, minHeight: { md: 112 }, borderRadius: '24px',
        background: (t) => (t.palette.mode === 'dark' ? 'linear-gradient(120deg, #1e1b4b, #312e81)' : `linear-gradient(120deg, #ffffff 0%, ${B.mist} 60%, ${B.wash} 100%)`),
        border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.14), boxShadow: '0 22px 44px -38px rgba(79,70,229,.7)',
      }}>
        <Box aria-hidden sx={{ display: { xs: 'none', md: 'block' }, position: 'absolute', top: 0, bottom: 0, right: 0, width: '46%', clipPath: 'polygon(14% 0, 100% 0, 100% 100%, 0 100%)', background: `linear-gradient(120deg, ${B.light} 0%, ${B.mid} 45%, ${B.deep} 100%)` }} />
        <Box aria-hidden sx={{ display: { xs: 'none', md: 'block' }, position: 'absolute', top: 0, bottom: 0, right: 0, width: '46%', clipPath: 'polygon(14% 0, 100% 0, 100% 100%, 0 100%)', backgroundImage: 'repeating-linear-gradient(90deg, rgba(255,255,255,.08) 0 2px, transparent 2px 70px), radial-gradient(60% 80% at 60% 100%, rgba(255,255,255,.35), transparent 70%)' }} />
        <Box component="img" src={HOWO_PICTURE} alt="" aria-hidden sx={{ display: { xs: 'none', md: 'block' }, position: 'absolute', right: 20, bottom: 6, height: '88%', maxWidth: '40%', objectFit: 'contain', filter: 'drop-shadow(0 14px 14px rgba(30,27,75,.45))' }} />
        <Stack direction="row" spacing={2} alignItems="center" sx={{ position: 'relative', maxWidth: { md: '56%' } }}>
          <Box sx={{ width: 64, height: 64, borderRadius: '18px', display: 'grid', placeItems: 'center', color: '#fff', background: `linear-gradient(135deg, ${B.light}, ${B.mid})`, boxShadow: `0 12px 24px -12px ${B.mid}`, flexShrink: 0 }}><BuildIcon sx={{ fontSize: 32 }} /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h1" sx={{ fontSize: { xs: 24, md: 32 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.1 }}>Workshop Issue Queue</Typography>
            <Typography sx={{ fontSize: 15, color: 'text.secondary', mt: 0.25 }}>Track, manage and resolve workshop issues and repairs.</Typography>
          </Box>
        </Stack>
      </Box>

      {/* ── Five tiles ── */}
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, minmax(0,1fr))', lg: 'repeat(5, minmax(0,1fr))' }, mb: 1.75 }}>
        {Object.entries(GROUPS).map(([k, g]) => (
          <QueueTile key={k} icon={g.icon} color={g.color} value={loading && !total ? null : counts[k]} label={k === 'SHEQ' ? 'Awaiting SHEQ Test' : g.label} active={tile === k} onClick={() => pickGroup(k)} />
        ))}
      </Box>

      {/* ── Overview ── */}
      <Box sx={{ display: 'grid', gap: 1.75, mb: 1.75, gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0,1fr))' } }}>
        <OverviewCard title="Issue Status Overview">
          <Stack direction={{ xs: 'row', md: 'column', xl: 'row' }} spacing={{ xs: 2.5, md: 1.5, xl: 2.5 }} alignItems="center">
            <Box sx={{ position: 'relative', width: { xs: 140, md: 118, xl: 140 }, height: { xs: 140, md: 118, xl: 140 }, flexShrink: 0, borderRadius: '50%', background: ring }} role="img" aria-label={`${total} total issues`}>
              <Box sx={{ position: 'absolute', inset: 18, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
                <Box><Typography sx={{ fontSize: 28, fontWeight: 900, lineHeight: 1 }}>{total}</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary', fontWeight: 650 }}>Total Issues</Typography></Box>
              </Box>
            </Box>
            <Stack spacing={0.9} sx={{ flex: 1, minWidth: 0, width: '100%' }}>
              {Object.entries(GROUPS).map(([k, g]) => (
                <Stack key={k} direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}><Box sx={{ width: 11, height: 11, borderRadius: '50%', bgcolor: g.color, flexShrink: 0 }} /><Typography sx={{ fontSize: 13.5, whiteSpace: 'nowrap' }}>{g.label}</Typography></Stack>
                  <Typography sx={{ fontSize: 13.5, fontWeight: 850, whiteSpace: 'nowrap' }}>{counts[k]} ({total ? Math.round((counts[k] / total) * 100) : 0}%)</Typography>
                </Stack>
              ))}
            </Stack>
          </Stack>
        </OverviewCard>

        <OverviewCard title={<>Workshop Trend <Box component="span" sx={{ fontWeight: 600, color: 'text.secondary' }}>(Last 7 Days)</Box></>}>
          <Box sx={{ display: 'grid', gridTemplateColumns: '22px 1fr', columnGap: 1 }}>
            <Stack justifyContent="space-between" sx={{ height: 130, pb: 0.25 }}>
              {[5, 4, 3, 2, 1, 0].map((f) => <Typography key={f} sx={{ fontSize: 11, color: 'text.secondary', textAlign: 'right', lineHeight: 1 }}>{Math.round((weekTop * f) / 5)}</Typography>)}
            </Stack>
            <Box sx={{ position: 'relative', height: 130 }}>
              {[0, 1, 2, 3, 4, 5].map((f) => <Box key={f} sx={{ position: 'absolute', left: 0, right: 0, top: `${(f / 5) * 100}%`, borderTop: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, f === 5 ? 0.14 : 0.06) }} />)}
              <Stack direction="row" alignItems="flex-end" spacing={1} sx={{ position: 'absolute', inset: 0, px: 0.5 }}>
                {week.map((w) => (
                  <Tooltip key={w.day.toISOString()} title={`${w.count} on ${w.day.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}`}>
                    <Box sx={{ flex: 1, display: 'flex', justifyContent: 'center', height: '100%', alignItems: 'flex-end' }}>
                      <Box sx={{ width: '62%', maxWidth: 30, height: `${(w.count / weekTop) * 100}%`, minHeight: w.count ? 6 : 0, borderRadius: '6px 6px 2px 2px', background: `linear-gradient(180deg, ${B.soft}, ${B.main})` }} />
                    </Box>
                  </Tooltip>
                ))}
              </Stack>
            </Box>
            <span />
            <Stack direction="row" spacing={1} sx={{ mt: 0.75, px: 0.5 }}>
              {week.map((w) => <Typography key={w.day.toISOString()} sx={{ flex: 1, textAlign: 'center', fontSize: 11, color: 'text.secondary', whiteSpace: 'nowrap' }}>{w.day.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}</Typography>)}
            </Stack>
          </Box>
        </OverviewCard>

        <OverviewCard title="Quick Actions">
          <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: `repeat(${quick.length}, minmax(0,1fr))`, md: `repeat(${Math.min(2, quick.length)}, minmax(0,1fr))`, lg: `repeat(${quick.length}, minmax(0,1fr))` } }}>
            {quick.map(([name, Icon, col, fn]) => (
              <ButtonBase key={name} onClick={fn} sx={{ flexDirection: 'column', gap: 1, py: 1.75, px: 0.75, borderRadius: '16px', border: '1px solid', borderColor: 'divider', bgcolor: (t) => alpha(t.palette.text.primary, 0.015), boxShadow: '0 10px 20px -18px rgba(49,46,129,.5)', fontSize: 13, fontWeight: 800, lineHeight: 1.25, textAlign: 'center', transition: 'transform .15s, border-color .15s', '&:hover': { transform: 'translateY(-2px)', borderColor: col } }}>
                <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', color: col, bgcolor: alpha(col, 0.12) }}><Icon sx={{ fontSize: 26 }} /></Box>
                {name}
              </ButtonBase>
            ))}
          </Box>
        </OverviewCard>
      </Box>

      {/* ── Tabs ── */}
      <Stack direction="row" spacing={1} sx={{ overflowX: 'auto', pb: 0.5, mb: 1.25 }}>
        {[[null, 'All Issues', total, LayersIcon], ...Object.entries(GROUPS).map(([k, g]) => [k, g.short, counts[k], g.icon])].map(([key, name, count, Icon]) => {
          const on = tile === key;
          const col = key ? GROUPS[key].color : B.main;
          return (
            <ButtonBase key={name} onClick={() => { setTile(key); setPage(1); }} aria-pressed={on}
              sx={{ flexShrink: 0, gap: 0.9, px: 1.75, height: 42, borderRadius: 99, fontSize: 14, fontWeight: 800, bgcolor: on ? B.main : 'background.paper', color: on ? '#fff' : 'text.primary', border: '1px solid', borderColor: on ? B.main : 'divider', boxShadow: on ? `0 10px 20px -12px ${B.main}` : '0 6px 14px -12px rgba(49,46,129,.5)' }}>
              <Icon sx={{ fontSize: 19, color: on ? '#fff' : col }} />{name} ({count})
            </ButtonBase>
          );
        })}
      </Stack>

      {/* ── Toolbar ── */}
      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1} alignItems={{ lg: 'center' }} sx={{ mb: 1.25 }}>
        <TextField size="small" placeholder="Search a truck, job, issue or reference…" value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} sx={{ flex: 1.6, minWidth: 220 }}
          inputProps={{ 'aria-label': 'Search issues' }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px', height: 44, bgcolor: 'background.paper' } }} />
        <Stack direction="row" spacing={1} sx={{ flex: 3, minWidth: 0, overflowX: 'auto', pt: 0.75 }}>
          <FilterSelect label="Status" all="All Statuses" value={fStatus} onChange={(v) => { setFStatus(v); setPage(1); }} options={statusOptions} />
          <FilterSelect label="Priority" all="All Priorities" value={fPriority} onChange={(v) => { setFPriority(v); setPage(1); }} options={Object.entries(PRIORITY).map(([k, v]) => [k, v.label])} />
          <FilterSelect label="Issue Type" all="All Types" value={fType} onChange={(v) => { setFType(v); setPage(1); }} options={typeOptions} />
          <FilterSelect label="Assigned To" all="All Technicians" value={fAssignee} onChange={(v) => { setFAssignee(v); setPage(1); }} options={assigneeOptions} />
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ flexShrink: 0 }}>
          <Stack direction="row" sx={{ p: 0.4, borderRadius: '12px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
            {[['list', ViewListIcon], ['grid', GridViewIcon]].map(([v, Icon]) => (
              <IconButton key={v} size="small" aria-label={`${v} view`} aria-pressed={view === v} onClick={() => setView(v)} sx={{ borderRadius: '9px', color: view === v ? '#fff' : 'text.secondary', bgcolor: view === v ? B.main : 'transparent', '&:hover': { bgcolor: view === v ? B.dark : 'action.hover' } }}><Icon fontSize="small" /></IconButton>
            ))}
          </Stack>
          {['SUPER_ADMIN', 'WORKSHOP_MANAGER'].includes(user?.role) && <Tooltip title="Job card settings"><IconButton aria-label="Job card settings" onClick={() => setSettingsOpen(true)} sx={{ borderRadius: '12px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', width: 44, height: 44 }}><TuneIcon fontSize="small" /></IconButton></Tooltip>}
          {canCreateJob && <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={openCreate} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 44, px: 2, bgcolor: B.main, '&:hover': { bgcolor: B.dark }, whiteSpace: 'nowrap' }}>Report a Truck Problem</Button>}
        </Stack>
      </Stack>

      {selected.size > 0 && (
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1, px: 1.5, py: 1, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.primary.main, 0.08) }}>
          <Typography sx={{ fontSize: 13.5, fontWeight: 800 }}>{selected.size} selected</Typography>
          <Button size="small" startIcon={<DownloadIcon />} onClick={exportSelected} sx={{ textTransform: 'none', fontWeight: 800 }}>Export</Button>
          <Button size="small" onClick={() => setSelected(new Set())} sx={{ textTransform: 'none', fontWeight: 700 }}>Clear</Button>
        </Stack>
      )}

      {/* ── The list ── */}
      <Box sx={{ borderRadius: '22px', bgcolor: view === 'list' ? 'background.paper' : 'transparent', border: view === 'list' ? '1px solid' : 'none', borderColor: 'divider', boxShadow: view === 'list' ? '0 16px 34px -30px rgba(49,46,129,.6)' : 'none', overflow: 'hidden' }}>
        {loading && !total ? (
          <Stack spacing={1} sx={{ p: 1.5 }}>{[0, 1, 2].map((k) => <Skeleton key={k} variant="rounded" height={64} animation="wave" sx={{ borderRadius: '14px' }} />)}</Stack>
        ) : !total ? (
          <Stack alignItems="center" spacing={1} sx={{ py: 6, px: 2, textAlign: 'center', bgcolor: 'background.paper', borderRadius: '22px' }}>
            <Box sx={{ width: 58, height: 58, borderRadius: '18px', display: 'grid', placeItems: 'center', color: 'success.main', bgcolor: (t) => alpha(t.palette.success.main, 0.1) }}><TaskAltIcon sx={{ fontSize: 28 }} /></Box>
            <Typography sx={{ fontWeight: 900, fontSize: 17 }}>No truck in the workshop</Typography>
            <Typography sx={{ fontSize: 13.5, color: 'text.secondary', maxWidth: 420 }}>When a truck has a problem, report it here and Workshop takes it from there.</Typography>
          </Stack>
        ) : view === 'list' ? (
          <Box sx={{ overflowX: 'auto' }}>
            <Box sx={{ minWidth: 1280 }}>
              <Box role="row" sx={{ display: 'grid', gridTemplateColumns: COLS, columnGap: 1.5, alignItems: 'center', px: 2, py: 0.75, borderBottom: '1px solid', borderColor: 'divider', fontSize: 12.5, fontWeight: 800, color: 'text.primary' }}>
                <Checkbox size="small" checked={allOnPageSelected} indeterminate={!allOnPageSelected && shown.some((i) => selected.has(i.id))} onChange={togglePage} inputProps={{ 'aria-label': 'Select all on this page' }} />
                <span>Truck</span><span>Issue / Description</span><span>Priority</span><span>Status</span><span>Progress</span><span>Assigned To</span><span>Reported By</span><span>Opened</span><span>ETA</span><span>Actions</span>
              </Box>
              {shown.map((i) => <IssueRow key={`${i.kind}-${i.id}`} issue={i} selected={selected.has(i.id)} onSelect={toggleOne} onAccept={() => createJob(i.id)} {...rowProps} />)}
              {!shown.length && <Typography sx={{ py: 5, textAlign: 'center', color: 'text.secondary', fontSize: 13 }}>No issue matches these filters.</Typography>}
            </Box>
          </Box>
        ) : (
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0,1fr))', md: 'repeat(3, minmax(0,1fr))', xl: 'repeat(4, minmax(0,1fr))' } }}>
            {shown.map((i) => <IssueCard key={`${i.kind}-${i.id}`} issue={i} selected={selected.has(i.id)} onSelect={toggleOne} onAccept={() => createJob(i.id)} {...rowProps} />)}
            {!shown.length && <Typography sx={{ py: 5, textAlign: 'center', color: 'text.secondary', fontSize: 13, gridColumn: '1 / -1' }}>No issue matches these filters.</Typography>}
          </Box>
        )}

        {total > 0 && (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ px: 2, py: 1.5, bgcolor: 'background.paper', borderTop: view === 'list' ? 'none' : '1px solid', borderColor: 'divider', mt: view === 'list' ? 0 : 1.5, borderRadius: view === 'list' ? 0 : '16px' }}>
            <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>
              Showing {filtered.length ? (pageNo - 1) * perPage + 1 : 0} – {Math.min(pageNo * perPage, filtered.length)} of {filtered.length} issue{filtered.length === 1 ? '' : 's'}
            </Typography>
            <Stack direction="row" spacing={1} alignItems="center">
              <IconButton aria-label="Previous page" disabled={pageNo <= 1} onClick={() => setPage(pageNo - 1)} sx={{ borderRadius: '10px', border: '1px solid', borderColor: 'divider' }}><ChevronLeftIcon /></IconButton>
              {Array.from({ length: pages }, (_, k) => k + 1).slice(Math.max(0, pageNo - 3), Math.max(0, pageNo - 3) + 5).map((n) => (
                <ButtonBase key={n} onClick={() => setPage(n)} aria-current={n === pageNo ? 'page' : undefined} sx={{ width: 38, height: 38, borderRadius: '10px', fontWeight: 800, color: n === pageNo ? '#fff' : 'text.primary', bgcolor: n === pageNo ? B.main : 'transparent' }}>{n}</ButtonBase>
              ))}
              <IconButton aria-label="Next page" disabled={pageNo >= pages} onClick={() => setPage(pageNo + 1)} sx={{ borderRadius: '10px', border: '1px solid', borderColor: 'divider' }}><ChevronRightIcon /></IconButton>
              <TextField select size="small" value={perPage} onChange={(e) => { setPerPage(Number(e.target.value)); setPage(1); }} sx={{ width: 130, '& .MuiOutlinedInput-root': { borderRadius: '10px' } }} inputProps={{ 'aria-label': 'Per page' }}>
                {[10, 25, 50].map((n) => <MenuItem key={n} value={n}>{n} per page</MenuItem>)}
              </TextField>
            </Stack>
          </Stack>
        )}
      </Box>

      </>)}

      {/* Report a truck problem: a TC, TM, OM or SHEQ raises a job card; Workshop runs the repair. */}
      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '22px' } }}>
        <DialogTitle sx={{ fontWeight: 900, pb: 0.5 }}>Report a truck problem</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: 13.5, color: 'text.secondary', mb: 2 }}>This opens a job card for Workshop. They diagnose and repair it; SHEQ tests and releases it back to Fleet.</Typography>
          <Stack spacing={2}>
            <Autocomplete
              options={vehicles}
              value={vehicles.find((v) => v.id === createForm.vehicleId) || null}
              onChange={(_e, v) => setCreateForm((f) => ({ ...f, vehicleId: v?.id || '' }))}
              getOptionLabel={(v) => v?.registrationNumber || ''}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              renderOption={(props, v) => (
                <li {...props} key={v.id}>
                  <Stack direction="row" spacing={1.25} alignItems="center" sx={{ width: '100%' }}>
                    <LocalShippingIcon sx={{ fontSize: 18, color: 'text.secondary' }} />
                    <Typography sx={{ fontWeight: 800, fontSize: 14 }}>{v.registrationNumber}</Typography>
                    <Typography sx={{ fontSize: 12.5, color: 'text.secondary', flex: 1 }} noWrap>{[v.make, v.model].filter(Boolean).join(' ')}</Typography>
                    <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{pretty(v.status)}</Typography>
                  </Stack>
                </li>
              )}
              renderInput={(params) => <TextField {...params} label="Truck" placeholder="Type a registration" sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' } }} />}
            />
            <TextField label="What is wrong?" placeholder="Brakes squealing, oil leak, cracked windscreen…" value={createForm.defect} onChange={(e) => setCreateForm((f) => ({ ...f, defect: e.target.value }))} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' } }} />
            <TextField multiline minRows={3} label="More detail (optional)" placeholder="When it started, what the driver noticed, where the truck is now" value={createForm.description} onChange={(e) => setCreateForm((f) => ({ ...f, description: e.target.value }))} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' } }} />
            <Box>
              <Typography sx={{ fontSize: 12, fontWeight: 800, color: 'text.secondary', mb: 0.75 }}>How serious?</Typography>
              <Stack direction="row" spacing={0.75}>
                {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((sv) => {
                  const on = createForm.severity === sv;
                  const c = SEVERITY[sv];
                  return <ButtonBase key={sv} aria-pressed={on} onClick={() => setCreateForm((f) => ({ ...f, severity: sv }))} sx={{ flex: 1, py: 0.9, borderRadius: '11px', fontSize: 13, fontWeight: 800, border: '1.5px solid', borderColor: on ? c : 'divider', color: on ? c : 'text.secondary', bgcolor: on ? alpha(c, 0.08) : 'transparent' }}>{pretty(sv)}</ButtonBase>;
                })}
              </Stack>
            </Box>
            <Box>
              <Typography sx={{ fontSize: 12, fontWeight: 800, color: 'text.secondary', mb: 0.75 }}>Can the truck keep working?</Typography>
              <Stack spacing={0.75} role="radiogroup" aria-label="Operational impact">
                {['MONITOR', 'RESTRICTED', 'TRIP_BLOCKER', 'GROUNDED'].map((k) => {
                  const it = IMPACT[k];
                  const on = createForm.operationalImpact === k;
                  return (
                    <ButtonBase key={k} role="radio" aria-checked={on} onClick={() => setCreateForm((f) => ({ ...f, operationalImpact: k }))}
                      sx={{ justifyContent: 'flex-start', gap: 1.25, px: 1.5, py: 1, borderRadius: '12px', textAlign: 'left', border: '1.5px solid', borderColor: on ? it.color : 'divider', bgcolor: on ? alpha(it.color, 0.06) : 'transparent' }}>
                      <Box sx={{ width: 16, height: 16, borderRadius: '50%', border: '2px solid', borderColor: on ? it.color : 'text.disabled', display: 'grid', placeItems: 'center', flexShrink: 0 }}>{on && <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: it.color }} />}</Box>
                      <Box>
                        <Typography sx={{ fontSize: 13.5, fontWeight: 800, color: on ? it.color : 'text.primary' }}>{it.label}</Typography>
                        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{it.text}</Typography>
                      </Box>
                    </ButtonBase>
                  );
                })}
              </Stack>
            </Box>
            <FormControlLabel control={<Switch checked={createForm.safetyCritical} onChange={(e) => setCreateForm((f) => ({ ...f, safetyCritical: e.target.checked, ...(e.target.checked && f.operationalImpact === 'MONITOR' ? { operationalImpact: 'GROUNDED' } : {}) }))} />}
              label={<Box><Typography sx={{ fontSize: 13.5, fontWeight: 800 }}>Safety-critical</Typography><Typography sx={{ fontSize: 12, color: 'text.secondary' }}>SHEQ must test and release it before it goes back on the road.</Typography></Box>} sx={{ alignItems: 'flex-start', '& .MuiSwitch-root': { mt: -0.5 } }} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setCreateOpen(false)} sx={{ textTransform: 'none', fontWeight: 700 }}>Cancel</Button>
          <Button variant="contained" disableElevation disabled={busy === 'direct-create' || !createForm.vehicleId || !createForm.defect.trim()} onClick={submitDirectJob} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>Send to Workshop</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={bulkOpen} onClose={() => setBulkOpen(false)} maxWidth={bulkStep === 'preview' ? 'lg' : 'md'} fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={workshopDialogTitleSx}>Bulk Job Card Upload</DialogTitle>
        <DialogContent dividers>
          {bulkStep === 'upload' && (
            <Stack spacing={2}>
              <Alert severity="info">Upload up to 500 job cards from Excel (.xlsx) or CSV. Nothing is created yet — you'll review and confirm on the next step.</Alert>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                <Button variant="outlined" onClick={downloadTemplate}>Download Excel template</Button>
                <Button component="label" variant="contained">Choose file<input hidden type="file" accept=".xlsx,.csv" onChange={(e) => setBulkFile(e.target.files?.[0] || null)} /></Button>
                {bulkFile && <Chip label={bulkFile.name} />}
              </Stack>
            </Stack>
          )}

          {bulkStep === 'preview' && (
            <Stack spacing={1.5}>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
                {bulkSummary && (
                  <>
                    <Chip size="small" label={`${bulkSummary.total} rows`} />
                    <Chip size="small" color="success" label={`${bulkSummary.ready} ready`} />
                    <Chip size="small" color="warning" label={`${bulkSummary.excluded} excluded`} />
                    <Chip size="small" color="primary" label={`${bulkSelectedCount} selected`} />
                  </>
                )}
              </Stack>
              <TableContainer sx={{ maxHeight: 340, border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell padding="checkbox" />
                      <TableCell>Row</TableCell>
                      <TableCell>Truck</TableCell>
                      <TableCell>Defect</TableCell>
                      <TableCell>Status</TableCell>
                      <TableCell>Message</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {bulkPreview.map((p) => (
                      <TableRow key={p.row} selected={!!bulkIncluded[p.row]} hover>
                        <TableCell padding="checkbox"><Checkbox size="small" checked={!!bulkIncluded[p.row]} disabled={!isBulkImportRowSelectable(p)} onChange={() => toggleBulkRow(p.row)} /></TableCell>
                        <TableCell>{p.row}</TableCell>
                        <TableCell sx={{ fontWeight: 700 }}>{p.registration || '—'}</TableCell>
                        <TableCell>{p.defect || '—'}</TableCell>
                        <TableCell><Chip size="small" color={p.status === 'ready' ? 'success' : 'error'} label={pretty(p.status)} /></TableCell>
                        <TableCell><Typography variant="caption">{p.message}</Typography></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Stack>
          )}

          {bulkStep === 'done' && bulkResult && (
            <Box>
              <Alert severity={bulkResult.failed ? 'warning' : 'success'} sx={{ mb: 1 }}>{bulkResult.created} created · {bulkResult.failed} failed · batch {bulkResult.batchRef}</Alert>
              {(bulkResult.results || []).filter((r) => !r.ok).slice(0, 20).map((r) => <Typography key={r.row} variant="body2" color="error.main">Row {r.row}{r.registration ? ` · ${r.registration}` : ''}: {r.error}</Typography>)}
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          {bulkStep === 'preview' && <Button onClick={resetBulk} disabled={busy === 'bulk-create'}>Back</Button>}
          <Button onClick={() => setBulkOpen(false)} disabled={busy === 'bulk-preview' || busy === 'bulk-create'}>Close</Button>
          {bulkStep === 'upload' && <Button variant="contained" disabled={!bulkFile || busy === 'bulk-preview'} onClick={previewBulk}>{busy === 'bulk-preview' ? 'Reading…' : 'Preview'}</Button>}
          {bulkStep === 'preview' && <Button variant="contained" disabled={!bulkSelectedCount || busy === 'bulk-create'} onClick={submitBulk}>{busy === 'bulk-create' ? 'Creating…' : `Create ${bulkSelectedCount} job card${bulkSelectedCount === 1 ? '' : 's'}`}</Button>}
        </DialogActions>
      </Dialog>

      <Dialog open={!!job} onClose={() => { setJob(null); setReleaseCheck(null); }} maxWidth="lg" fullWidth PaperProps={{ sx: { borderRadius: '24px', overflow: 'hidden' } }}>
        {job && <JobCard
          job={job}
          canEditParts={canEditParts}
          canSheqDecide={canSheqDecide}
          busy={busy}
          partsCatalog={partsCatalog}
          partForm={partForm}
          setPartForm={setPartForm}
          searchPartsCatalog={searchPartsCatalog}
          submitPart={submitPart}
          deletePart={deletePart}
          advance={advance}
          navigate={navigate}
          onRefresh={() => openJob(job.id)}
          onClose={() => { setJob(null); setReleaseCheck(null); }}
        />}
      </Dialog>
      {settingsOpen && <JobCardSettingsDialog onClose={() => setSettingsOpen(false)} />}
      {breakdownOpen && <BreakdownDialog vehicles={vehicles} onClose={() => setBreakdownOpen(false)} onDone={(j) => { setBreakdownOpen(false); load(); if (j?.id) openJob(j.id); }} />}
    </Deck>
  );
}

import { useEffect, useMemo, useState, useCallback } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Box, Button, ButtonBase, Chip, DialogContent, IconButton, InputAdornment, Skeleton, Stack, TextField, Divider, FormControlLabel, Switch, Tooltip, Typography, MenuItem, alpha,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import ReportProblemOutlinedIcon from '@mui/icons-material/ReportProblemOutlined';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import LocalShippingRoundedIcon from '@mui/icons-material/LocalShippingRounded';
import RvHookupRoundedIcon from '@mui/icons-material/RvHookupRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import InboxRoundedIcon from '@mui/icons-material/InboxRounded';
import HourglassTopRoundedIcon from '@mui/icons-material/HourglassTopRounded';
import CrisisAlertRoundedIcon from '@mui/icons-material/CrisisAlertRounded';
import BuildRoundedIcon from '@mui/icons-material/BuildRounded';
import { api } from '../../api/client.js';
import ReasonDialog from '../../components/common/ReasonDialog.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { reportingAreasForModules, roleFocusModules } from '../../utils/moduleAccess.js';
import { useI18n } from '../../context/I18nContext.jsx';
import { fleetDriverCode, fleetDriverText } from '../../i18n/fleetDriverCopy.js';
import { sheqDialogTitleSx, SheqFormDialog, ROOT_CAUSE_CATEGORIES, transitionWarning, sheqPageSx } from '../sheq/_ui.jsx';
import { Deck, Glass, StatusPill, useDeck } from '../../components/dashboard/commandUi.jsx';
import { PageTitle } from '../../components/dashboard/FigureTile.jsx';
import { TRACTOR_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import { Kpi, SEV_COLOR } from '../sheq/sheqDeck.jsx';

const statusColor = (s) => ({
  OPEN: 'info', WAITING_USER: 'warning', SUBMITTED: 'info', ACKNOWLEDGED: 'info', ASSIGNED: 'primary', IN_PROGRESS: 'primary',
  WAITING_REPORTER: 'warning', WAITING_EXTERNAL: 'warning', UNDER_INVESTIGATION: 'secondary',
  CORRECTIVE_ACTION_REQUIRED: 'warning', PENDING_VERIFICATION: 'secondary', RESOLVED: 'success',
  CLOSED: 'default', REOPENED: 'warning', REJECTED: 'error', CANCELLED: 'default', CONTAINED: 'info', TRANSFERRED: 'default',
}[s] || 'default');
const sevColor = (s) => ({ MINOR: 'default', MODERATE: 'info', SERIOUS: 'warning', CRITICAL: 'error' }[s] || 'default');
const CLOSED = ['RESOLVED', 'CLOSED', 'REJECTED', 'CANCELLED'];
const HIGH = ['SERIOUS', 'CRITICAL'];
const ago = (v) => {
  const days = Math.floor((Date.now() - new Date(v).getTime()) / 864e5);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
};

function Pill({ color, icon: Icon, children }) {
  const d = useDeck();
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.45, height: 22, px: 0.9, borderRadius: 999, lineHeight: 1, fontSize: d.fs(11.5), fontWeight: 750, whiteSpace: 'nowrap', color, bgcolor: alpha(color, d.dark ? 0.2 : 0.1) }}>
      {Icon && <Icon sx={{ fontSize: 14 }} />}{children}
    </Box>
  );
}

/** A case in the queue: severity strip, number + pills, what happened, where, truck/trailer. */
function IssueCard({ row, index, C, onOpen }) {
  const d = useDeck();
  const sev = SEV_COLOR[row.severity] || d.navy;
  const tone = statusColor(row.status);
  const statusC = tone === 'default' ? d.t.palette.text.secondary : d.tone(tone);
  const truck = row.fleetContext?.vehicle?.registrationNumber;
  const trailer = row.fleetContext?.trailer?.registrationNumber;
  const area = row.serviceArea;
  const responsible = row.responsibleArea || row.serviceArea;
  const done = CLOSED.includes(row.status);
  return (
    <ButtonBase onClick={onOpen} sx={{
      ...d.focus, display: 'block', width: '100%', textAlign: 'left', position: 'relative', overflow: 'hidden',
      borderRadius: '16px', border: `1px solid ${d.border}`, bgcolor: 'background.paper', pl: 1.75, pr: { xs: 1.25, sm: 1.5 }, py: 1.25,
      opacity: done ? 0.8 : 1,
      animation: 'deckFade .4s ease both', animationDelay: `${Math.min(index, 10) * 35}ms`,
      transition: 'box-shadow .15s ease, border-color .15s ease, opacity .15s ease',
      '&::before': { content: '""', position: 'absolute', left: 0, top: 12, bottom: 12, width: 3, borderRadius: '0 3px 3px 0', bgcolor: sev },
      '&:hover': { opacity: 1, borderColor: alpha(sev, 0.45), boxShadow: `0 12px 24px -20px ${sev}`, '& .chev': { transform: 'translateX(3px)', color: sev } },
    }}>
      <Stack direction="row" spacing={1.5} alignItems="center">
        {/* A truck case shows the truck; anything else shows its severity. */}
        {truck
          ? <Box sx={{ width: 52, height: 42, borderRadius: '12px', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: alpha(sev, 0.08) }}><Box component="img" src={TRACTOR_PICTURE} alt="" aria-hidden sx={{ width: '86%', height: '76%', objectFit: 'contain' }} /></Box>
          : <Box sx={{ width: 42, height: 42, borderRadius: '12px', display: 'grid', placeItems: 'center', flexShrink: 0, color: sev, bgcolor: alpha(sev, 0.12) }}><ReportProblemOutlinedIcon sx={{ fontSize: 21 }} /></Box>}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={0.8} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography sx={{ fontSize: d.fs(12.5), fontWeight: 800, color: d.navy }}>{row.reportNumber}</Typography>
            <Pill color={sev}>{C(row.severity)}</Pill>
            <Pill color={statusC}>{C(row.status)}</Pill>
            {row._jobCardRef && <Pill color={d.tone('warning')} icon={BuildRoundedIcon}>{row._jobCardRef}</Pill>}
            <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }}>· {ago(row.createdAt)}</Typography>
          </Stack>
          <Typography sx={{ mt: 0.4, fontSize: d.fs(14.5), fontWeight: 850, letterSpacing: '-0.01em', lineHeight: 1.3 }} noWrap>
            {row.categoryLabel || pretty(row.categoryCode || 'Case')}
          </Typography>
          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.6 }}>
            <Pill color={d.t.palette.text.secondary}>{C(area)}{responsible && responsible !== area ? ` → ${C(responsible)}` : ''}</Pill>
            {truck && <Pill color={d.navy} icon={LocalShippingRoundedIcon}>{truck}</Pill>}
            {trailer && <Pill color={d.tone('secondary')} icon={RvHookupRoundedIcon}>{trailer}</Pill>}
          </Stack>
        </Box>
        <ChevronRightRoundedIcon className="chev" sx={{ color: 'text.disabled', flexShrink: 0, transition: 'transform .18s ease, color .18s ease' }} />
      </Stack>
    </ButtonBase>
  );
}

const NEXT = {
  SUBMITTED: ['ACKNOWLEDGED', 'ASSIGNED', 'REJECTED'], ACKNOWLEDGED: ['ASSIGNED', 'IN_PROGRESS'],
  ASSIGNED: ['IN_PROGRESS', 'WAITING_REPORTER', 'UNDER_INVESTIGATION'],
  IN_PROGRESS: ['WAITING_REPORTER', 'UNDER_INVESTIGATION', 'CORRECTIVE_ACTION_REQUIRED', 'PENDING_VERIFICATION', 'RESOLVED'],
  UNDER_INVESTIGATION: ['CORRECTIVE_ACTION_REQUIRED', 'PENDING_VERIFICATION', 'RESOLVED'],
  CORRECTIVE_ACTION_REQUIRED: ['PENDING_VERIFICATION', 'RESOLVED'], PENDING_VERIFICATION: ['RESOLVED'],
  WAITING_REPORTER: ['IN_PROGRESS', 'RESOLVED'], RESOLVED: ['CLOSED', 'REOPENED'], CLOSED: ['REOPENED'], REOPENED: ['ASSIGNED', 'IN_PROGRESS'],
};
const CA_NEXT = {
  PROPOSED: ['APPROVED', 'REJECTED'], APPROVED: ['ASSIGNED', 'IN_PROGRESS'], ASSIGNED: ['IN_PROGRESS'],
  IN_PROGRESS: ['AWAITING_EVIDENCE', 'PENDING_VERIFICATION', 'COMPLETED'], AWAITING_EVIDENCE: ['PENDING_VERIFICATION', 'COMPLETED'],
  COMPLETED: ['PENDING_VERIFICATION', 'CLOSED'], PENDING_VERIFICATION: ['VERIFIED', 'REJECTED'], VERIFIED: ['CLOSED'], REJECTED: ['IN_PROGRESS', 'CLOSED'],
};
const INV_NEXT = { DRAFT: ['IN_PROGRESS'], IN_PROGRESS: ['PENDING_APPROVAL'], PENDING_APPROVAL: ['APPROVED', 'REJECTED'], APPROVED: ['CLOSED'], REJECTED: ['IN_PROGRESS'] };

const stageTone = (state) => ({
  COMPLETE: { color: 'success.main', bg: 'success.light', border: 'success.main' },
  CURRENT: { color: 'primary.main', bg: 'primary.light', border: 'primary.main' },
  SKIPPED: { color: 'text.secondary', bg: 'action.hover', border: 'divider' },
  PENDING: { color: 'text.disabled', bg: 'action.hover', border: 'divider' },
}[state] || { color: 'text.secondary', bg: 'action.hover', border: 'divider' });

function WorkflowChain({ workflow, lang }) {
  if (!workflow?.stages?.length) return null;
  return (
    <Box sx={{ mb: 1.5 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'flex-start', sm: 'center' }} spacing={0.75} sx={{ mb: 1 }}>
        <Typography variant="subtitle2" fontWeight={900}>Case responsibility chain</Typography>
        <Chip size="small" color="primary" label={`Responsible now: ${pretty(workflow.currentDepartment)}`} />
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: `repeat(${Math.min(workflow.stages.length, 3)}, minmax(0, 1fr))` }, gap: 0.75 }}>
        {workflow.stages.map((stage, index) => {
          const tone = stageTone(stage.state);
          return (
            <Box key={stage.key} sx={{ p: 1, minHeight: 92, borderRadius: 2, border: '1px solid', borderColor: tone.border, bgcolor: tone.bg, opacity: stage.state === 'PENDING' ? 0.68 : 1 }}>
              <Stack direction="row" spacing={0.75} alignItems="center">
                <Box sx={{ width: 23, height: 23, flex: '0 0 auto', borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: stage.state === 'COMPLETE' ? 'success.main' : stage.state === 'CURRENT' ? 'primary.main' : 'background.paper', color: stage.state === 'COMPLETE' || stage.state === 'CURRENT' ? 'common.white' : 'text.secondary', border: '1px solid', borderColor: tone.border, fontSize: 11, fontWeight: 900 }}>{stage.state === 'COMPLETE' ? '✓' : index + 1}</Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="caption" fontWeight={900} display="block" sx={{ color: tone.color }}>{stage.label}</Typography>
                  <Typography variant="caption" color="text.secondary" display="block">{pretty(stage.department)}</Typography>
                </Box>
              </Stack>
              {stage.note && <Typography variant="caption" display="block" sx={{ mt: 0.5 }}>{stage.note}</Typography>}
              {(stage.actor || stage.at) && <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.35 }}>{stage.actor?.name || ''}{stage.actor?.name && stage.at ? ' · ' : ''}{stage.at ? new Date(stage.at).toLocaleString(lang === 'sw' ? 'sw-TZ' : undefined) : ''}</Typography>}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

function CaseTimeline({ items, lang, L }) {
  if (!items?.length) return null;
  return (
    <Box sx={{ mt: 1.5 }}>
      <Typography variant="subtitle2" fontWeight={900} sx={{ mb: 0.75 }}>Full activity & comments</Typography>
      <Stack spacing={0}>
        {items.map((item, index) => (
          <Box key={item.id} sx={{ display: 'grid', gridTemplateColumns: '18px minmax(0, 1fr)', columnGap: 1 }}>
            <Box sx={{ position: 'relative', display: 'flex', justifyContent: 'center' }}>
              <Box sx={{ mt: 0.75, width: 10, height: 10, borderRadius: '50%', bgcolor: item.type === 'COMMENT' ? 'secondary.main' : item.department === 'SHEQ' ? 'warning.main' : 'primary.main', zIndex: 1 }} />
              {index < items.length - 1 && <Box sx={{ position: 'absolute', top: 15, bottom: -7, width: 2, bgcolor: 'divider' }} />}
            </Box>
            <Box sx={{ pb: 1.25 }}>
              <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" sx={{ gap: 0.35 }}>
                <Typography variant="body2" fontWeight={800}>{item.title}</Typography>
                <Chip size="small" variant="outlined" label={pretty(item.department)} sx={{ height: 20, fontSize: 10 }} />
                {item.isInternal && <Chip size="small" label={L('Internal')} sx={{ height: 20, fontSize: 10 }} />}
              </Stack>
              {item.detail && <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap' }}>{item.detail}</Typography>}
              <Typography variant="caption" color="text.disabled">
                {item.actor?.name || 'System'}{item.actor?.role ? ` · ${pretty(item.actor.role)}` : ''} · {new Date(item.at).toLocaleString(lang === 'sw' ? 'sw-TZ' : undefined)}
              </Typography>
            </Box>
          </Box>
        ))}
      </Stack>
    </Box>
  );
}

const SHEQ_CASE_ROLES = new Set(['SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO']);
const SHEQ_CASE_AREAS = new Set(['SAFETY', 'HEALTH', 'ENVIRONMENT', 'QUALITY', 'SECURITY']);
/** A report SHEQ works as a case: a SHEQ area, or another area linked to SHEQ (a road accident). */
export const isSheqCase = (r) => Boolean(r) && !r._legacyTicket && (SHEQ_CASE_AREAS.has(String(r.serviceArea || '').toUpperCase()) || r.sheqLinked === true);

export default function IssueManagement() {
  const d = useDeck();
  const { toast } = useToast();
  const { lang } = useI18n();
  const L = (text) => fleetDriverText(lang, text);
  const C = (code) => fleetDriverCode(lang, code, pretty(code));
  const navigate = useNavigate();
  const location = useLocation();
  const { id: routeIssueId } = useParams();
  const [searchParams] = useSearchParams();
  const { hasRole, user, moduleVisibility } = useAuth();
  const canManage = hasRole('DEPARTMENT_MANAGER');
  // Who may open the SHEQ case page (the backend's sheqManage roles).
  const opensSheqCase = SHEQ_CASE_ROLES.has(user?.role);
  const areaFilter = searchParams.get('area') || '';
  const areasFilter = searchParams.get('areas') || '';
  const selectedAreas = areasFilter ? areasFilter.split(',').map((v) => v.trim()).filter(Boolean) : [];
  const requestedScope = searchParams.get('scope') || 'mine';
  const enabledReportAreas = reportingAreasForModules(moduleVisibility);
  const focusModules = roleFocusModules(user);
  const focusReportAreas = focusModules ? reportingAreasForModules(Object.fromEntries(['ict', 'fleet', 'workshop', 'sheq'].map((key) => [key, focusModules.has(key)]))) : enabledReportAreas;
  const [scope, setScope] = useState(requestedScope);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState(null);
  const [caseData, setCaseData] = useState(null);
  const [comment, setComment] = useState('');
  const [internal, setInternal] = useState(false);
  const [rootCauseOpen, setRootCauseOpen] = useState(false);
  const [capaOpen, setCapaOpen] = useState(false);
  const [pendingTransition, setPendingTransition] = useState(null);
  const [rcForm, setRcForm] = useState({ category: 'HUMAN_ERROR', description: '' });
  const [capaForm, setCapaForm] = useState({ description: '' });
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const defaultAreas = scope === 'mine' ? enabledReportAreas : (focusReportAreas.length ? focusReportAreas : enabledReportAreas);
      const effectiveAreas = areasFilter || (!areaFilter ? defaultAreas.join(',') : '');
      const reportParams = { scope, ...(effectiveAreas ? { areas: effectiveAreas } : areaFilter ? { area: areaFilter } : {}) };
      const includesIct = moduleVisibility?.ict !== false && (!areaFilter || areaFilter === 'ICT') && (!effectiveAreas || effectiveAreas.split(',').includes('ICT'));
      if (scope === 'workshop') {
        const { data } = await api.get('/sheq/workshop-pending');
        setRows((data.data || []).filter((l) => l.report).map((l) => ({ ...l.report, _jobCardRef: l.jobCardRef })));
      } else if (scope === 'mine') {
        const [reports, legacy] = await Promise.all([
          api.get('/sheq/reports', { params: reportParams }),
          includesIct ? api.get('/tickets', { params: { scope: 'mine', limit: 300 } }) : Promise.resolve({ data: { data: [] } }),
        ]);
        const prioritySeverity = { LOW: 'MINOR', MEDIUM: 'MODERATE', HIGH: 'SERIOUS', CRITICAL: 'CRITICAL' };
        const legacyRows = (legacy.data.data || []).map((t) => ({
          id: t.id, reportNumber: t.ticketNo, serviceArea: 'ICT', categoryCode: t.category,
          categoryLabel: t.subject, severity: prioritySeverity[t.priority] || 'MODERATE', status: t.status,
          createdAt: t.createdAt, description: t.description, _legacyTicket: true,
        }));
        setRows([...(reports.data.data || []), ...legacyRows].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)));
      } else {
        const { data } = await api.get('/sheq/reports', { params: reportParams });
        setRows(data.data || []);
      }
    } catch { setRows([]); } finally { setLoading(false); }
  }, [scope, areaFilter, areasFilter, enabledReportAreas.join(','), focusReportAreas.join(','), moduleVisibility?.ict]);

  useEffect(() => { setScope(requestedScope); }, [requestedScope]);
  useEffect(() => { load(); }, [load]);

  const loadCase = useCallback(async (id) => {
    try { const { data } = await api.get(`/sheq/reports/${id}/case`); setCaseData(data.data); }
    catch { setCaseData(null); }
  }, []);

  const open = useCallback(async (id) => {
    try {
      const { data } = await api.get(`/sheq/reports/${id}`);
      // A SHEQ case opened by someone who runs SHEQ cases goes to the case
      // itself — links from the truck page and emails land here too.
      if (opensSheqCase && isSheqCase(data.data)) {
        navigate(`/sheq/cases/${id}`, { replace: true, state: location.state });
        return;
      }
      setDetail(data.data);
      if (data.data.canManage) await loadCase(id); else setCaseData(null);
    } catch {
      toast.error('Could not load issue');
      if (routeIssueId) navigate(location.state?.from || '/issues/my', { replace: true });
    }
  }, [loadCase, location.state, navigate, routeIssueId, toast, opensSheqCase]);

  useEffect(() => { if (routeIssueId) open(routeIssueId); }, [open, routeIssueId]);

  const closeDetail = () => {
    setDetail(null);
    setCaseData(null);
    if (routeIssueId) navigate(location.state?.from || '/issues/my', { replace: true });
  };

  const startInvestigation = async () => {
    try { await api.post(`/sheq/reports/${detail.id}/investigation`, {}); toast.success('Investigation opened'); open(detail.id); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };
  const advanceInvestigation = async (invId, status) => {
    try { await api.patch(`/sheq/investigations/${invId}`, { status }); toast.success(pretty(status)); loadCase(detail.id); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };
  const submitRootCause = async () => {
    if (!rcForm.description.trim()) return;
    setSaving(true);
    try {
      await api.post(`/sheq/reports/${detail.id}/root-causes`, { category: rcForm.category, description: rcForm.description.trim(), isPrimary: true });
      setRootCauseOpen(false);
      setRcForm({ category: 'HUMAN_ERROR', description: '' });
      loadCase(detail.id);
      toast.success('Root cause added');
    } catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
    finally { setSaving(false); }
  };
  const submitCapa = async () => {
    if (!capaForm.description.trim()) return;
    setSaving(true);
    try {
      await api.post(`/sheq/reports/${detail.id}/actions`, { description: capaForm.description.trim(), type: 'CORRECTIVE', priority: 'MEDIUM' });
      setCapaOpen(false);
      setCapaForm({ description: '' });
      loadCase(detail.id);
      load();
      toast.success('CAPA added');
    } catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
    finally { setSaving(false); }
  };
  const advanceAction = async (actId, status) => {
    try { await api.patch(`/sheq/actions/${actId}`, { status }); toast.success(pretty(status)); loadCase(detail.id); }
    catch (e) { toast.error(e.response?.data?.message || 'Not allowed'); }
  };
  const doTransition = async (to, reason) => {
    try {
      await api.patch(`/sheq/reports/${detail.id}/transition`, { toStatus: to, reason });
      toast.success(pretty(to));
      open(detail.id);
      load();
    } catch (e) { toast.error(e.response?.data?.message || 'Not allowed'); }
  };
  const transition = (to) => {
    if (['REJECTED', 'REOPENED', 'WAITING_REPORTER', 'CANCELLED'].includes(to)) {
      setPendingTransition(to);
      return;
    }
    doTransition(to);
  };
  const postComment = async () => {
    if (!comment.trim()) return;
    try { await api.post(`/sheq/reports/${detail.id}/comments`, { body: comment, isInternal: internal }); setComment(''); setInternal(false); open(detail.id); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };

  const pageTitle = scope === 'mine' ? L('My Issues') : scope === 'workshop' ? 'Workshop Pending' : selectedAreas.length ? 'Incident Queue' : 'Issue Queue';

  const scopeTabs = [
    { key: 'mine', label: L('My Issues') },
    ...(canManage ? [{ key: 'assigned', label: L('Assigned') }] : []),
    ...(canManage ? [{ key: 'team', label: L('Team') }] : []),
    ...(canManage && moduleVisibility?.workshop !== false ? [{ key: 'workshop', label: L('Workshop') }] : []),
  ];

  const openRow = (r) => {
    const from = { from: `${location.pathname}${location.search}` };
    if (r._legacyTicket) navigate(`/issues/legacy-ict/${r.id}`);
    // Straight to the SHEQ case — no stop at the general issue view first.
    else if (opensSheqCase && isSheqCase(r)) navigate(`/sheq/cases/${r.id}`, { state: from });
    else navigate(`/issues/${r.id}`, { state: from });
  };

  const stats = useMemo(() => ({
    all: rows.length,
    open: rows.filter((r) => !CLOSED.includes(r.status)).length,
    high: rows.filter((r) => HIGH.includes(r.severity) && !CLOSED.includes(r.status)).length,
    done: rows.filter((r) => CLOSED.includes(r.status)).length,
  }), [rows]);
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === 'open' && CLOSED.includes(r.status)) return false;
      if (filter === 'high' && (!HIGH.includes(r.severity) || CLOSED.includes(r.status))) return false;
      if (filter === 'done' && !CLOSED.includes(r.status)) return false;
      if (!q) return true;
      return [r.reportNumber, r.categoryLabel, r.categoryCode, r.serviceArea, r.responsibleArea, r.status, r.severity, r.description,
        r.fleetContext?.vehicle?.registrationNumber, r.fleetContext?.trailer?.registrationNumber].filter(Boolean).join(' ').toLowerCase().includes(q);
    });
  }, [rows, filter, search]);
  const toggle = (key) => setFilter((f) => (f === key ? 'all' : key));
  const quiet = !loading && !stats.open;

  return (
    <Box sx={sheqPageSx}>
    <Deck label={pageTitle}>
      <PageTitle
        icon={ReportProblemOutlinedIcon}
        title={pageTitle}
        lede={loading ? L('Loading…') : rows.length
          ? `${stats.open} open · ${stats.high} high priority · ${stats.done} resolved`
          : (scope === 'mine' ? L('Issues you have reported.') : L('Queues you can work from here.'))}
      >
        {!loading && <StatusPill label={quiet ? L('All clear') : `${stats.open} open`} tone={quiet ? 'success' : 'warning'} pulse={!quiet} />}
        <Tooltip title={L('Refresh issues')}><span><IconButton aria-label={L('Refresh issues')} onClick={load} disabled={loading} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px', width: 38, height: 38 }}><RefreshRoundedIcon sx={{ fontSize: 18 }} /></IconButton></span></Tooltip>
      </PageTitle>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.25, mb: 1.75 }}>
        <Kpi delay={0} icon={InboxRoundedIcon} tone="info" label={L('All cases')} value={stats.all} hint={L('In this queue')} selected={filter === 'all'} onClick={() => setFilter('all')} />
        <Kpi delay={45} icon={HourglassTopRoundedIcon} tone={stats.open ? 'warning' : 'success'} label={L('Still open')} value={stats.open} hint={L('Not resolved yet')} selected={filter === 'open'} onClick={() => toggle('open')} />
        <Kpi delay={90} icon={CrisisAlertRoundedIcon} tone={stats.high ? 'error' : 'success'} label={L('High priority')} value={stats.high} hint={L('Serious or critical, open')} selected={filter === 'high'} onClick={() => toggle('high')} />
        <Kpi delay={135} icon={TaskAltRoundedIcon} tone="success" label={L('Resolved')} value={stats.done} hint={L('Resolved or closed')} selected={filter === 'done'} onClick={() => toggle('done')} />
      </Box>

      <Glass>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ px: { xs: 1.5, sm: 2 }, pt: 1.75, pb: 1.25 }}>
          <Stack direction="row" spacing={0.75} sx={{ overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }}>
            {scopeTabs.length > 1 && scopeTabs.map((tab) => {
              const active = scope === tab.key;
              return (
                <ButtonBase key={tab.key} onClick={() => setScope(tab.key)} aria-pressed={active} sx={{
                  ...d.focus, flexShrink: 0, height: 34, px: 1.3, borderRadius: '10px', fontSize: 12.5, fontWeight: 750,
                  border: '1px solid', borderColor: active ? 'primary.main' : 'divider',
                  color: active ? '#fff' : 'text.primary', bgcolor: active ? 'primary.main' : 'background.paper',
                  transition: 'background-color .15s ease, color .15s ease, border-color .15s ease',
                  '&:hover': { borderColor: 'primary.main' },
                }}>{tab.label}</ButtonBase>
              );
            })}
          </Stack>
          <TextField size="small" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={L('Search number, truck, category…')}
            inputProps={{ 'aria-label': 'Search cases' }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon sx={{ fontSize: 18 }} /></InputAdornment> }}
            sx={{ width: { xs: '100%', md: 300 }, '& .MuiOutlinedInput-root': { height: 38, borderRadius: '12px' } }} />
        </Stack>

        <Stack spacing={0.9} sx={{ p: { xs: 1.25, sm: 1.75 }, pt: 0.5 }}>
          {loading && !rows.length ? [0, 1, 2].map((i) => <Skeleton key={i} variant="rounded" animation="wave" height={84} sx={{ borderRadius: '16px' }} />)
            : visible.length ? visible.map((r, i) => <IssueCard key={r.id} row={r} index={i} C={C} onOpen={() => openRow(r)} />)
              : (
                <Box sx={{ py: 6, textAlign: 'center' }}>
                  <TaskAltRoundedIcon sx={{ fontSize: 44, color: 'success.main', mb: 1 }} />
                  <Typography sx={{ fontWeight: 700 }}>{search.trim() || filter !== 'all' ? L('No cases match') : L('Nothing here')}</Typography>
                  <Typography sx={{ mt: 0.5, fontSize: d.fs(13), color: 'text.secondary' }}>
                    {search.trim() || filter !== 'all' ? L('Try another filter or search.') : L('This queue is empty right now.')}
                  </Typography>
                </Box>
              )}
        </Stack>
      </Glass>

      <Dialog open={!!detail} onClose={closeDetail} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        {detail && (<>
          <DialogTitle sx={sheqDialogTitleSx}>
            {detail.reportNumber}
            <Chip size="small" sx={{ ml: 1 }} color={statusColor(detail.status)} label={C(detail.status)} />
          </DialogTitle>
          <DialogContent dividers sx={{ pt: 1.5 }}>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" sx={{ gap: 0.5, mb: 1 }}>
              <Chip size="small" variant="outlined" label={C(detail.serviceArea)} />
              <Chip size="small" color={sevColor(detail.severity)} label={C(detail.severity)} />
              <Chip size="small" color="primary" variant="outlined" label={`Responsible: ${pretty(detail.workflow?.currentDepartment || detail.responsibleArea || detail.serviceArea)}`} />
              {detail.workshopPending && <Chip size="small" color="warning" label={L('Workshop')} />}
            </Stack>
            {(detail.fleetContext?.vehicle || detail.fleetContext?.trip) && <Box sx={{ p: 1.25, mb: 1.25, borderRadius: 2.25, border: '1px solid', borderColor: 'divider', bgcolor: 'action.hover' }}><Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between"><Box><Typography variant="caption" color="text.secondary">Truck / Trailer</Typography><Typography variant="body1" fontWeight={900}>{detail.fleetContext?.vehicle?.registrationNumber || 'Truck not resolved'}{detail.fleetContext?.trailer?.registrationNumber ? ` · Trailer ${detail.fleetContext.trailer.registrationNumber}` : ' · No trailer linked'}</Typography></Box>{detail.fleetContext?.trip && <Box><Typography variant="caption" color="text.secondary">Safari</Typography><Typography variant="body2" fontWeight={800}>{detail.fleetContext.trip.number}{detail.fleetContext.trip.origin || detail.fleetContext.trip.destination ? ` · ${detail.fleetContext.trip.origin || '—'} → ${detail.fleetContext.trip.destination || '—'}` : ''}</Typography></Box>}{detail.fleetContext?.driver && <Box><Typography variant="caption" color="text.secondary">Driver</Typography><Typography variant="body2" fontWeight={800}>{detail.fleetContext.driver.displayName || '—'}</Typography></Box>}</Stack></Box>}
            <Typography variant="body2" fontWeight={700} sx={{ mb: 0.5 }}>{detail.categoryLabel || detail.categoryCode}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{detail.description}</Typography>
            {detail.location && <Typography variant="caption" color="text.disabled" display="block" sx={{ mb: 1 }}>{detail.location}</Typography>}

            <WorkflowChain workflow={detail.workflow} lang={lang} />

            {(detail.attachments || []).length > 0 && (
              <Stack direction="row" flexWrap="wrap" sx={{ gap: 0.75, mb: 1.5 }}>
                {detail.attachments.map((a) => (
                  a.kind === 'IMAGE'
                    ? <Box key={a.id} component="a" href={a.fileKey} target="_blank" rel="noreferrer"><Box component="img" src={a.fileKey} alt="" sx={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }} /></Box>
                    : <Button key={a.id} size="small" variant="outlined" component="a" href={a.fileKey} target="_blank" rel="noreferrer">{a.fileName || L('File')}</Button>
                ))}
              </Stack>
            )}

            {detail.canManage && (NEXT[detail.status] || []).length > 0 && (
              <Stack direction="row" spacing={0.5} flexWrap="wrap" sx={{ gap: 0.5, mb: 1.5 }}>
                {(NEXT[detail.status] || []).map((s) => <Button key={s} size="small" variant="outlined" onClick={() => transition(s)}>{pretty(s)}</Button>)}
              </Stack>
            )}

            {detail.canManage && caseData && (
              <Box sx={{ p: 1.25, borderRadius: 2, bgcolor: 'action.hover', mb: 1.5 }}>
                <Typography variant="caption" fontWeight={800} color="text.secondary" display="block" sx={{ mb: 0.75 }}>Investigation & CAPA</Typography>
                {!caseData.investigation ? (
                  <Button size="small" variant="contained" onClick={startInvestigation}>Open investigation</Button>
                ) : (
                  <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" sx={{ gap: 0.5, mb: 1 }}>
                    <Chip size="small" label={caseData.investigation.investigationNumber} />
                    <Chip size="small" color="secondary" label={pretty(caseData.investigation.status)} />
                    {(INV_NEXT[caseData.investigation.status] || []).map((s) => (
                      <Button key={s} size="small" variant="outlined" onClick={() => advanceInvestigation(caseData.investigation.id, s)}>{pretty(s)}</Button>
                    ))}
                  </Stack>
                )}

                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 0.5 }}>
                  <Typography variant="caption" fontWeight={700}>Root causes</Typography>
                  <Button size="small" onClick={() => setRootCauseOpen(true)}>Add</Button>
                </Stack>
                {(caseData.rootCauses || []).map((rc) => (
                  <Typography key={rc.id} variant="body2" sx={{ mt: 0.25 }}>{pretty(rc.category)} — {rc.description}</Typography>
                ))}

                <Divider sx={{ my: 0.75 }} />
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Typography variant="caption" fontWeight={700}>CAPA</Typography>
                  <Button size="small" onClick={() => setCapaOpen(true)}>Add</Button>
                </Stack>
                {(caseData.actions || []).map((a) => (
                  <Box key={a.id} sx={{ py: 0.35 }}>
                    <Typography variant="body2"><b>{a.actionNumber}</b> · {a.description}</Typography>
                    <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" sx={{ gap: 0.5 }}>
                      <Chip size="small" color={a.status === 'VERIFIED' || a.status === 'CLOSED' ? 'success' : a.status === 'REJECTED' ? 'error' : 'default'} label={pretty(a.status)} />
                      {a.completionPct > 0 && <Chip size="small" label={`${a.completionPct}%`} />}
                      {(CA_NEXT[a.status] || []).map((s) => (
                        <Button key={s} size="small" variant="text" onClick={() => advanceAction(a.id, s)}>{pretty(s)}</Button>
                      ))}
                    </Stack>
                  </Box>
                ))}
              </Box>
            )}

            <CaseTimeline items={detail.workflow?.timeline} lang={lang} L={L} />

            <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.25 }}>
              <TextField size="small" fullWidth placeholder={L('Comment…')} value={comment} onChange={(e) => setComment(e.target.value)} />
              <Button variant="contained" onClick={postComment} disabled={!comment.trim()}>{L('Post')}</Button>
            </Stack>
            {detail.canManage && <FormControlLabel control={<Switch size="small" checked={internal} onChange={(e) => setInternal(e.target.checked)} />} label={L('Internal')} sx={{ mt: 0.5 }} />}
          </DialogContent>
          <DialogActions sx={{ px: 2, py: 1 }}><Button onClick={closeDetail}>{L('Close')}</Button></DialogActions>
        </>)}
      </Dialog>

      <SheqFormDialog
        open={rootCauseOpen}
        title="Add root cause"
        warning="Describe what caused this incident. This is recorded on the investigation."
        onClose={() => { setRootCauseOpen(false); setRcForm({ category: 'HUMAN_ERROR', description: '' }); }}
        onSubmit={submitRootCause}
        submitLabel="Add root cause"
        disableSubmit={!rcForm.description.trim()}
        loading={saving}
      >
        <Stack spacing={1.5}>
          <TextField select size="small" label="Category" value={rcForm.category} onChange={(e) => setRcForm((s) => ({ ...s, category: e.target.value }))}>
            {ROOT_CAUSE_CATEGORIES.map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
          </TextField>
          <TextField size="small" multiline minRows={3} label="Description" value={rcForm.description} onChange={(e) => setRcForm((s) => ({ ...s, description: e.target.value }))} placeholder="What failed and why?" />
        </Stack>
      </SheqFormDialog>

      <SheqFormDialog
        open={capaOpen}
        title="Add CAPA"
        warning="Corrective action required to close the loop on this case."
        onClose={() => { setCapaOpen(false); setCapaForm({ description: '' }); }}
        onSubmit={submitCapa}
        submitLabel="Add CAPA"
        disableSubmit={!capaForm.description.trim()}
        loading={saving}
      >
        <TextField size="small" multiline minRows={3} label="Action required" value={capaForm.description} onChange={(e) => setCapaForm({ description: e.target.value })} placeholder="What will be done to prevent recurrence?" />
      </SheqFormDialog>

      <ReasonDialog
        open={!!pendingTransition}
        title={`Move to ${pretty(pendingTransition || '')}`}
        description={pendingTransition ? transitionWarning(pendingTransition).text : undefined}
        label="Reason"
        confirmLabel={pretty(pendingTransition || 'Confirm')}
        confirmColor={pendingTransition === 'REJECTED' ? 'error' : pendingTransition === 'CANCELLED' ? 'warning' : 'primary'}
        alertSeverity={pendingTransition ? transitionWarning(pendingTransition).severity : 'info'}
        helperText="Required — saved on the case record."
        onCancel={() => setPendingTransition(null)}
        onConfirm={(reason) => { doTransition(pendingTransition, reason); setPendingTransition(null); }}
      />
    </Deck>
    </Box>
  );
}

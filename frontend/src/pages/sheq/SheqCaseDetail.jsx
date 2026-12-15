import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, CardContent, Checkbox, Chip, DialogContent, Divider, FormControlLabel, Grid, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import PersonIcon from '@mui/icons-material/PersonOutline';
import TimelineIcon from '@mui/icons-material/TimelineOutlined';
import PhoneIcon from '@mui/icons-material/PhoneOutlined';
import LocationOnIcon from '@mui/icons-material/LocationOnOutlined';
import DashboardIcon from '@mui/icons-material/DashboardOutlined';
import ReplyIcon from '@mui/icons-material/ReplyOutlined';
import SearchIcon from '@mui/icons-material/SearchOutlined';
import TaskIcon from '@mui/icons-material/TaskAltOutlined';
import PhotoLibraryIcon from '@mui/icons-material/PhotoLibraryOutlined';
import HistoryIcon from '@mui/icons-material/HistoryOutlined';
import ViewInArIcon from '@mui/icons-material/ViewInArOutlined';
import { api } from '../../api/client.js';
import { SummaryRow } from '../../components/common/ui.jsx';
import { Deck, Hero } from '../../components/dashboard/commandUi.jsx';
import OperationalThread from '../../components/operations/OperationalThread.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { SheqCaseActionMenu, SheqCaseTabs, SheqFormDialog, SheqInvestigationStatusSelect, SheqWorkflowStepSelect, ROOT_CAUSE_CATEGORIES } from './_ui.jsx';
import { cleanSheqIssueDescription, sheqCaseHeadline, sheqCategoryShort } from '../../utils/sheqCaseDisplay.js';
import { PurchasesForRecord } from '../procurement/RequestParts.jsx';
import IncidentReportDialog, { IncidentReportsList } from '../../components/sheq/IncidentReportDialog.jsx';
import ArticleIcon from '@mui/icons-material/ArticleOutlined';

// The reported truck in 3D; downloads only when the tab is opened.
const TruckTwinWorkspace = lazy(() => import('../../components/fleet/TruckTwinWorkspace.jsx'));

const SEV = { MINOR: 'default', MODERATE: 'info', SERIOUS: 'warning', CRITICAL: 'error' };
const STATUS = { SUBMITTED: 'info', ACKNOWLEDGED: 'info', ASSIGNED: 'primary', IN_PROGRESS: 'primary', WAITING_REPORTER: 'warning', WAITING_EXTERNAL: 'warning', CONTAINED: 'info', UNDER_INVESTIGATION: 'secondary', CORRECTIVE_ACTION_REQUIRED: 'warning', PENDING_VERIFICATION: 'secondary', RESOLVED: 'success', CLOSED: 'default', REOPENED: 'warning' };
const CASE_NEXT = {
  SUBMITTED: ['ACKNOWLEDGED', 'ASSIGNED'], ACKNOWLEDGED: ['ASSIGNED', 'IN_PROGRESS'],
  ASSIGNED: ['IN_PROGRESS', 'WAITING_REPORTER', 'WAITING_EXTERNAL', 'UNDER_INVESTIGATION'],
  IN_PROGRESS: ['WAITING_REPORTER', 'WAITING_EXTERNAL', 'CONTAINED', 'UNDER_INVESTIGATION', 'CORRECTIVE_ACTION_REQUIRED', 'PENDING_VERIFICATION', 'RESOLVED'],
  WAITING_REPORTER: ['IN_PROGRESS', 'RESOLVED'], WAITING_EXTERNAL: ['IN_PROGRESS', 'RESOLVED'],
  CONTAINED: ['UNDER_INVESTIGATION', 'CORRECTIVE_ACTION_REQUIRED', 'RESOLVED'],
  UNDER_INVESTIGATION: ['CORRECTIVE_ACTION_REQUIRED', 'PENDING_VERIFICATION', 'RESOLVED'],
  CORRECTIVE_ACTION_REQUIRED: ['PENDING_VERIFICATION', 'RESOLVED'], PENDING_VERIFICATION: ['RESOLVED', 'CORRECTIVE_ACTION_REQUIRED'],
  RESOLVED: ['CLOSED', 'REOPENED'], CLOSED: ['REOPENED'], REOPENED: ['ASSIGNED', 'IN_PROGRESS'],
};
const CA_NEXT = { PROPOSED: ['APPROVED', 'REJECTED'], APPROVED: ['ASSIGNED', 'IN_PROGRESS'], ASSIGNED: ['IN_PROGRESS'], IN_PROGRESS: ['AWAITING_EVIDENCE', 'PENDING_VERIFICATION', 'COMPLETED'], AWAITING_EVIDENCE: ['PENDING_VERIFICATION', 'COMPLETED'], COMPLETED: ['PENDING_VERIFICATION', 'CLOSED'], PENDING_VERIFICATION: ['VERIFIED', 'REJECTED'], VERIFIED: ['CLOSED'], REJECTED: ['IN_PROGRESS', 'CLOSED'] };

const Info = ({ label, value }) => <Box><Typography variant="caption" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={700}>{value ?? '—'}</Typography></Box>;

export default function SheqCaseDetail() {
  const { id } = useParams(); const navigate = useNavigate(); const { toast } = useToast();
  const [tab, setTab] = useState(0); const [report, setReport] = useState(null); const [caseData, setCaseData] = useState(null); const [context, setContext] = useState(null); const [assignees, setAssignees] = useState([]); const [loading, setLoading] = useState(true);
  const [respondOpen, setRespondOpen] = useState(false); const [assignOpen, setAssignOpen] = useState(false); const [escalateOpen, setEscalateOpen] = useState(false);
  const [memberOpen, setMemberOpen] = useState(false); const [witnessOpen, setWitnessOpen] = useState(false); const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [rootCauseOpen, setRootCauseOpen] = useState(false); const [capaOpen, setCapaOpen] = useState(false); const [editInvOpen, setEditInvOpen] = useState(null);
  const [rcForm, setRcForm] = useState({ category: 'MANAGEMENT_SYSTEM_WEAKNESS', description: '' }); const [capaDesc, setCapaDesc] = useState(''); const [invEditValue, setInvEditValue] = useState('');
  const [resp, setResp] = useState({ body: '', type: 'PUBLIC_RESPONSE', audience: 'REPORTER', toStatus: '' }); const [closureCheck, setClosureCheck] = useState(null); const [assignee, setAssignee] = useState(''); const [escalation, setEscalation] = useState({ reason: '', severity: '' });
  const [memberForm, setMemberForm] = useState({ userId:'', role:'MEMBER', responsibility:'' }); const [witnessForm, setWitnessForm] = useState({ witnessName:'', statement:'', contactRef:'', signed:false }); const [evidenceForm, setEvidenceForm] = useState({ type:'PHOTO', title:'', description:'', externalRef:'' });
  const [workshopOpen, setWorkshopOpen] = useState(false);
  const { user } = useAuth();
  const canHold = ['SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'GENERAL_MANAGER', 'GCEO'].includes(user?.role);
  // Incident reports: SHEQ issues a PDF / Word report for the case and shares it.
  const canReport = ['SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'DEPARTMENT_MANAGER', 'GENERAL_MANAGER', 'GCEO'].includes(user?.role);
  const [reportOpen, setReportOpen] = useState(false);
  const [incidentReports, setIncidentReports] = useState([]);
  const loadIncidentReports = useCallback(() => {
    if (!canReport) return;
    api.get(`/sheq/reports/${id}/incident-report`, { _silent: true }).then((res) => setIncidentReports(res.data.data?.issued || [])).catch(() => setIncidentReports([]));
  }, [id, canReport]);
  useEffect(() => { loadIncidentReports(); }, [loadIncidentReports]);
  const [holdOpen, setHoldOpen] = useState(false);
  const [holdForm, setHoldForm] = useState({ reason: '', includeTrailer: true, includeDriver: false });
  const [holdBusy, setHoldBusy] = useState(false);
  const [workshopBusy, setWorkshopBusy] = useState(false);
  const [workshopForm, setWorkshopForm] = useState({ defect: '', description: '', category: 'MAINTENANCE', severity: 'MEDIUM', operationalImpact: 'MONITOR', safetyCritical: false, routeToCompliance: false });
  const [workshopRejectOpen, setWorkshopRejectOpen] = useState(false);
  const [workshopRejectReason, setWorkshopRejectReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [r, c, x, a] = await Promise.all([api.get(`/sheq/reports/${id}`), api.get(`/sheq/reports/${id}/case`).catch(() => ({ data: { data: {} } })), api.get(`/sheq/reports/${id}/context`).catch(() => ({ data: { data: {} } })), api.get('/sheq/assignees').catch(() => ({ data: { data: [] } }))]);
      setReport(r.data.data); setCaseData(c.data.data || {}); setContext(x.data.data || {}); setAssignees(a.data.data || []); setAssignee(r.data.data.assignedToId || '');
    } catch (e) { toast.error(e.response?.data?.message || 'Could not load SHEQ case'); }
    finally { setLoading(false); }
  }, [id, toast]);
  useEffect(() => { load(); }, [load]);

  const doTake = async () => { try { await api.post(`/sheq/reports/${id}/take`, {}, { _silent: true }); toast.success('Case moved to your desk'); load(); } catch (e) { toast.error(e.response?.data?.message || 'Could not take case'); } };
  const doAssign = async () => { try { await api.patch(`/sheq/reports/${id}/assign`, { assignedToId: assignee || null }, { _silent: true }); toast.success('Assignment updated'); setAssignOpen(false); load(); } catch (e) { toast.error(e.response?.data?.message || 'Assignment failed'); } };
  const checkClosure = async () => {
    try { const { data } = await api.get(`/operations/prechecks/sheq/${id}/closure`, { _silent: true }); setClosureCheck(data.data); return data.data; }
    catch { setClosureCheck(null); return null; }
  };
  const doRespond = async () => {
    try {
      if (resp.toStatus === 'CLOSED') {
        const pre = await checkClosure();
        if (!pre?.eligible) return toast.error(`Closure readiness ${pre?.score || ''}: resolve the failed checks first.`);
      }
      await api.post(`/sheq/reports/${id}/respond`, { ...resp, toStatus: resp.toStatus || undefined }, { _silent: true });
      toast.success('Response saved'); setRespondOpen(false); setClosureCheck(null); setResp({ body: '', type: 'PUBLIC_RESPONSE', audience: 'REPORTER', toStatus: '' }); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Response failed'); }
  };
  const acknowledgeCase = async () => {
    try {
      await api.post(`/sheq/reports/${id}/respond`, { body: 'Case received and acknowledged by SHEQ.', type: 'ACKNOWLEDGEMENT', audience: 'REPORTER', toStatus: 'ACKNOWLEDGED' }, { _silent: true });
      toast.success('Case acknowledged'); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not acknowledge case'); }
  };
  const advanceCase = async (toStatus) => {
    try {
      await api.post(`/sheq/reports/${id}/respond`, { body: `Case moved to ${pretty(toStatus)}.`, type: 'FIELD_UPDATE', audience: 'REPORTER', toStatus }, { _silent: true });
      toast.success(`Case moved to ${pretty(toStatus)}`); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update case status'); }
  };
  // Block the case's truck (and optionally trailer / driver) from new trips, or release it.
  const openHold = () => { setHoldForm({ reason: '', includeTrailer: true, includeDriver: ['ROAD_ACCIDENT', 'WORKPLACE_ACCIDENT'].includes(report?.categoryCode) || ['SERIOUS', 'CRITICAL'].includes(report?.severity) }); setHoldOpen(true); };
  const saveHold = async () => {
    setHoldBusy(true);
    try {
      const hold = !report.dispatchHold;
      await api.post(`/sheq/reports/${id}/dispatch-hold`, { hold, ...holdForm }, { _silent: true });
      toast.success(hold ? 'Truck blocked from new trips' : 'Truck released for new trips');
      setHoldOpen(false); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update the dispatch hold'); }
    finally { setHoldBusy(false); }
  };
  const doEscalate = async () => { try { await api.post(`/sheq/reports/${id}/escalate`, { reason: escalation.reason, severity: escalation.severity || undefined }, { _silent: true }); toast.success('Case escalated'); setEscalateOpen(false); load(); } catch (e) { toast.error(e.response?.data?.message || 'Escalation failed'); } };
  const startInvestigation = async () => { try { await api.post(`/sheq/reports/${id}/investigation`, { method: 'FIVE_WHYS', scope: 'Determine immediate, contributing and systemic causes.' }, { _silent: true }); toast.success('Investigation opened'); load(); } catch (e) { toast.error(e.response?.data?.message || 'Could not open investigation'); } };
  const addRootCause = async () => {
    if (!rcForm.description.trim()) return;
    try { await api.post(`/sheq/reports/${id}/root-causes`, { category: rcForm.category, description: rcForm.description.trim(), isPrimary: !(caseData?.rootCauses || []).length }, { _silent: true }); setRootCauseOpen(false); setRcForm({ category: 'MANAGEMENT_SYSTEM_WEAKNESS', description: '' }); toast.success('Root cause added'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };
  const addAction = async () => {
    if (!capaDesc.trim()) return;
    try { await api.post(`/sheq/reports/${id}/actions`, { type: 'CORRECTIVE', description: capaDesc.trim(), priority: report?.severity === 'CRITICAL' ? 'CRITICAL' : 'HIGH', verificationRequired: true }, { _silent: true }); setCapaOpen(false); setCapaDesc(''); toast.success('CAPA added'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };
  const saveInvestigationField = async () => {
    const inv = caseData?.investigation; if (!inv || !editInvOpen) return;
    try { await api.patch(`/sheq/investigations/${inv.id}`, { [editInvOpen.field]: invEditValue }, { _silent: true }); setEditInvOpen(null); setInvEditValue(''); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };
  const openEditInvestigation = (field, label, current) => { setEditInvOpen({ field, label }); setInvEditValue(current || ''); };
  const advanceInvestigation = async (inv, status) => { try { await api.patch(`/sheq/investigations/${inv.id}`, { status }, { _silent: true }); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };
  const advanceAction = async (action, status) => { try { await api.patch(`/sheq/actions/${action.id}`, { status }, { _silent: true }); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };
  const addMember = async () => { if (!caseData?.investigation?.id || !memberForm.userId) return; try { await api.post(`/sheq/investigations/${caseData.investigation.id}/members`, memberForm, { _silent: true }); toast.success('Investigation team updated'); setMemberOpen(false); setMemberForm({ userId: '', role: 'MEMBER', responsibility: '' }); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };
  const addWitness = async () => { if (!witnessForm.witnessName.trim() || !witnessForm.statement.trim()) return; try { await api.post(`/sheq/reports/${id}/witnesses`, witnessForm, { _silent: true }); toast.success('Witness statement recorded'); setWitnessOpen(false); setWitnessForm({ witnessName: '', statement: '', contactRef: '', signed: false }); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };
  const addEvidence = async () => { if (!caseData?.investigation?.id || !evidenceForm.title.trim()) return; try { await api.post(`/sheq/investigations/${caseData.investigation.id}/evidence`, evidenceForm, { _silent: true }); toast.success('Evidence indexed'); setEvidenceOpen(false); setEvidenceForm({ type: 'PHOTO', title: '', description: '', externalRef: '' }); load(); } catch (e) { toast.error(e.response?.data?.message || 'Failed'); } };

  const openWorkshopReferral = () => {
    const critical = report?.severity === 'CRITICAL';
    setWorkshopForm({
      defect: report?.categoryLabel || pretty(report?.categoryCode || 'Maintenance defect'),
      description: issueSummary || report?.description || '',
      category: report?.categoryCode || report?.categoryLabel || 'MAINTENANCE',
      severity: critical ? 'CRITICAL' : report?.severity === 'SERIOUS' ? 'HIGH' : report?.severity === 'MODERATE' ? 'MEDIUM' : 'LOW',
      operationalImpact: critical ? 'GROUNDED' : report?.severity === 'SERIOUS' ? 'TRIP_BLOCKER' : 'MONITOR',
      safetyCritical: critical,
    });
    setWorkshopOpen(true);
  };
  const approveWorkshopReferral = async () => {
    if (!workshopForm.defect.trim()) return toast.error('Describe the truck defect');
    setWorkshopBusy(true);
    try {
      const { data: r } = await api.post(`/sheq/reports/${id}/workshop-decision`, { action: 'APPROVE', ...workshopForm }, { _silent: true });
      toast.success(r.data.job ? `Workshop job ${r.data.job.jobNumber} created` : 'Approved — routed to Compliance for an insurance/cost decision');
      setWorkshopOpen(false); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not create Workshop job card'); }
    finally { setWorkshopBusy(false); }
  };
  const rejectWorkshopReferral = async () => {
    if (!workshopRejectReason.trim()) return toast.error('Enter a reason for rejecting the Workshop referral');
    setWorkshopBusy(true);
    try { await api.post(`/sheq/reports/${id}/workshop-decision`, { action: 'REJECT', reason: workshopRejectReason.trim() }, { _silent: true }); toast.success('Workshop referral rejected'); setWorkshopRejectOpen(false); setWorkshopRejectReason(''); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not reject Workshop referral'); }
    finally { setWorkshopBusy(false); }
  };


  const responses = report?.responses || [];
  const vehicle = context?.vehicle; const trailer = context?.trailer; const driver = context?.driver; const trip = context?.trip; const compliance = context?.compliance;
  const emergencySource = context?.emergencySource;
  const mapLat = report?.gpsLat ?? emergencySource?.gpsLat;
  const mapLng = report?.gpsLng ?? emergencySource?.gpsLng;
  const emergencyPhotos = [
    ...(Array.isArray(emergencySource?.photoKeys) ? emergencySource.photoKeys : []),
    ...(report?.attachments || []).filter((a) => a.kind === 'IMAGE').map((a) => a.fileKey),
  ].filter((v, i, arr) => v && arr.indexOf(v) === i);
  const assigneeName = useMemo(() => assignees.find((a) => a.id === report?.assignedToId)?.displayName || null, [assignees, report]);
  const issueSummary = useMemo(
    () => cleanSheqIssueDescription(report?.description, { emergencySource }),
    [report?.description, emergencySource],
  );
  const reporter = report?.reporter;
  const reporterLabel = reporter?.isAnonymous ? 'Anonymous reporter' : reporter?.name || 'Reporter not recorded';
  const caseTitle = useMemo(
    () => sheqCaseHeadline(report, { vehicle, trailer }),
    [report, vehicle, trailer],
  );
  const caseTabs = useMemo(() => [
    { key: 0, label: 'Overview', icon: DashboardIcon },
    { key: 1, label: 'Fleet & Driver', icon: LocalShippingIcon },
    // The reported truck in 3D, opened on the part this case is about.
    ...(context?.vehicle?.id || report?.relatedVehicleId ? [{ key: 7, label: 'Truck 360', icon: ViewInArIcon }] : []),
    { key: 2, label: 'Responses', icon: ReplyIcon, count: responses.length },
    { key: 3, label: 'Investigation', icon: SearchIcon },
    { key: 4, label: 'CAPA', icon: TaskIcon, count: caseData?.actions?.length || 0 },
    { key: 5, label: 'Evidence', icon: PhotoLibraryIcon, count: (report?.attachments?.length || 0) + emergencyPhotos.length },
    { key: 6, label: 'Timeline', icon: HistoryIcon },
  ], [responses.length, caseData?.actions?.length, report?.attachments?.length, emergencyPhotos.length, context?.vehicle?.id, report?.relatedVehicleId]);
  const memberName = (userId) => { const u=(caseData?.memberDirectory||[]).find(x=>x.id===userId); return u ? `${u.firstName} ${u.lastName}` : userId; };
  if (loading || !report) {
    return (
      <Deck label="SHEQ case">
        <Hero kicker="SHEQ" title="SHEQ case" lede="Loading this case." />
      </Deck>
    );
  }

  return <Deck label="SHEQ case">
    <Hero
      kicker="SHEQ"
      title={caseTitle}
      lede={report.reportNumber}
      actions={(
        <SheqCaseActionMenu
          label="Case actions"
          size="medium"
          status={report.status}
          severity={report.severity}
          showTake={!report.assignedToId}
          showAssign
          showEscalate
          onTake={doTake}
          onAssign={() => setAssignOpen(true)}
          onEscalate={() => setEscalateOpen(true)}
          onRespond={() => setRespondOpen(true)}
          showOpen={false}
        />
      )}
      links={[{ label: 'SHEQ desk', onClick: () => navigate('/sheq/desk') }]}
    />
    <Card sx={{ mb: 2 }}><CardContent><Grid container spacing={2}>
      <Grid item xs={12} md={8}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1.25 }}>
          <Chip color={SEV[report.severity] || 'default'} label={report.severity} />
          <Chip color={STATUS[report.status] || 'default'} label={pretty(report.status)} />
          {vehicle?.registrationNumber && <Chip icon={<LocalShippingIcon />} variant="outlined" label={`Truck ${vehicle.registrationNumber}`} />}
          {trailer?.registrationNumber && <Chip variant="outlined" label={`Trailer ${trailer.registrationNumber}`} />}
          {/* The part of the truck it was reported against (3D truck / Report an Issue). */}
          {(report.components?.length ? report.components : report.component ? [report.component] : []).map((c) => <Chip key={c.componentCode} color="error" variant="outlined" label={`Part: ${c.componentName}`} sx={{ fontWeight: 700 }} />)}
          {sheqCategoryShort(report) && <Chip variant="outlined" color="warning" label={sheqCategoryShort(report)} />}
          {report.escalationLevel > 0 && <Chip color="warning" label={`Escalation L${report.escalationLevel}`} />}
        </Stack>
        {issueSummary ? (
          <Typography variant="body1" fontWeight={600} sx={{ lineHeight: 1.55 }}>{issueSummary}</Typography>
        ) : (
          <Typography variant="body2" color="text.secondary">No description recorded.</Typography>
        )}
        <Box sx={{ mt: 2, pt: 1.5, borderTop: '1px solid', borderColor: 'divider' }}>
          {(report.workshopJobs || []).map((wj) => {
            const awaiting = ['COMPLETED', 'TESTING'].includes(wj.status);
            const released = wj.status === 'RELEASED';
            return (
              <Alert key={wj.id} severity={awaiting ? 'warning' : released ? 'success' : 'info'} sx={{ mb: 1.25, borderRadius: 2 }}
                action={<Button color="inherit" size="small" onClick={() => navigate(awaiting ? '/sheq/workshop-releases' : `/workshop/issues?job=${wj.id}`)}>{awaiting ? 'Test & release' : 'Open job card'}</Button>}>
                <strong>Workshop {wj.jobNumber}:</strong>{' '}
                {awaiting ? 'repair done — waiting for SHEQ to test the truck.' : released ? 'tested by SHEQ and released to Fleet.' : `in Workshop (${pretty(wj.status)})${wj.reworkCount ? ` · rework ${wj.reworkCount}` : ''}.`}
              </Alert>
            );
          })}
          {report.dispatchHold && (
            <Alert severity="error" sx={{ mb: 1.25, borderRadius: 2 }}>
              <strong>Dispatch hold:</strong> the truck{report.heldTrailerId ? ', hooked trailer' : ''}{report.heldDriverId ? ' and driver' : ''} cannot take new trips
              {report.dispatchHoldMode === 'AUTO' ? ' (automatic for this case type)' : ''}{report.dispatchHoldReason ? ` — ${report.dispatchHoldReason}` : ''}. Released when the case is resolved or closed.
            </Alert>
          )}
          {!report.dispatchHold && report.dispatchHoldReleasedAt && (
            <Alert severity="success" sx={{ mb: 1.25, borderRadius: 2 }}>
              Dispatch hold released{report.dispatchHoldReleaseReason ? ` — ${report.dispatchHoldReleaseReason}` : ''}.
            </Alert>
          )}
          <Typography variant="overline" color="text.secondary" fontWeight={800}>Case controls</Typography>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
            {canReport && <Button size="small" variant="contained" color="secondary" disableElevation startIcon={<ArticleIcon />} onClick={() => setReportOpen(true)}>Incident report</Button>}
            {report.status === 'SUBMITTED' && <Button size="small" variant="contained" onClick={acknowledgeCase}>Acknowledge</Button>}
            {!report.assignedToId && !['CLOSED', 'CANCELLED'].includes(report.status) && <Button size="small" variant="outlined" onClick={doTake}>Take ownership</Button>}
            {!caseData?.investigation && !['RESOLVED', 'CLOSED', 'CANCELLED'].includes(report.status) && <Button size="small" variant="outlined" color="secondary" onClick={startInvestigation}>Start investigation</Button>}
            <Button size="small" variant="outlined" onClick={() => setRespondOpen(true)}>Respond / change status</Button>
            {!['CLOSED', 'CANCELLED'].includes(report.status) && <Button size="small" variant="outlined" color="warning" onClick={() => setEscalateOpen(true)}>Escalate</Button>}
            {canHold && report.relatedVehicleId && (report.dispatchHold || !['RESOLVED', 'CLOSED', 'CANCELLED', 'REJECTED', 'TRANSFERRED', 'DRAFT'].includes(report.status)) && (
              <Button size="small" variant={report.dispatchHold ? 'outlined' : 'contained'} color={report.dispatchHold ? 'success' : 'error'} disableElevation startIcon={<LocalShippingIcon />} onClick={openHold}>
                {report.dispatchHold ? 'Release truck' : 'Block truck from new trips'}
              </Button>
            )}
          </Stack>
          {!!incidentReports.length && (
            <Box sx={{ mt: 1.5 }}>
              <Typography variant="overline" color="text.secondary" fontWeight={800}>Incident reports</Typography>
              <IncidentReportsList reportId={id} reports={incidentReports} onChanged={loadIncidentReports} />
            </Box>
          )}
          {canReport && <IncidentReportDialog open={reportOpen} reportId={id} onClose={() => { setReportOpen(false); load(); }} onIssued={loadIncidentReports} />}
          {!!(CASE_NEXT[report.status] || []).length && (
            <Box sx={{ mt: 1, maxWidth: 420 }}>
              <SheqWorkflowStepSelect currentStatus={report.status} nextSteps={CASE_NEXT[report.status]} onAdvance={advanceCase} label="Next workflow status" confirmLabel="Update case" />
            </Box>
          )}
        </Box>
        {(emergencySource?.reporterName || emergencySource?.reporterPhone) && (
          <Box sx={{ mt: 2, p: 1.5, borderRadius: 2, bgcolor: (t) => alpha(t.palette.error.main, 0.06), border: '1px solid', borderColor: (t) => alpha(t.palette.error.main, 0.2) }}>
            <Typography variant="overline" color="error.main" fontWeight={800} sx={{ letterSpacing: '0.08em' }}>Reporter</Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ mt: 0.5 }}>
              <Box>
                <Typography variant="body2" fontWeight={800}>{emergencySource.reporterName || 'Anonymous'}</Typography>
                <Typography variant="body2" color="text.secondary">{emergencySource.reporterPhone || 'No phone'}</Typography>
                {emergencySource.reference && <Typography variant="caption" color="text.disabled">Ref {emergencySource.reference}</Typography>}
              </Box>
              <Stack direction="row" spacing={1}>
                {emergencySource.reporterPhone && <Button size="small" variant="contained" color="error" startIcon={<PhoneIcon />} href={`tel:${emergencySource.reporterPhone}`}>Call</Button>}
                {emergencySource.reporterPhone && <Button size="small" variant="outlined" href={`https://wa.me/${String(emergencySource.reporterPhone).replace(/\D/g, '')}`} target="_blank" rel="noopener">WhatsApp</Button>}
              </Stack>
            </Stack>
          </Box>
        )}
      </Grid>
      <Grid item xs={12} md={4}>
        <SummaryRow label="Case owner" value={assigneeName || 'Unassigned'} />
        <SummaryRow label="Reported by" value={reporterLabel} />
        {!reporter?.isAnonymous && reporter?.role && <SummaryRow label="Reporter role" value={pretty(reporter.role)} />}
        {!reporter?.isAnonymous && reporter?.department && <SummaryRow label="Reporter department" value={reporter.department} />}
        {!reporter?.isAnonymous && reporter?.email && <SummaryRow label="Reporter email" value={reporter.email} />}
        {!reporter?.isAnonymous && reporter?.phone && <SummaryRow label="Reporter phone" value={reporter.phone} />}
        <SummaryRow label="Reported" value={new Date(report.createdAt).toLocaleString()} />
        <SummaryRow label="SLA resolve by" value={report.slaResolveBy ? new Date(report.slaResolveBy).toLocaleString() : '—'} />
      </Grid>
    </Grid></CardContent></Card>

    <SheqCaseTabs tabs={caseTabs} value={tab} onChange={setTab} />

    <Box sx={{ mt: 2 }}>
      {tab === 0 && <Grid container spacing={2}>
        <Grid item xs={12} md={7}>
          <Card sx={{ height: '100%' }}><CardContent><Typography variant="subtitle1" fontWeight={800} gutterBottom>Incident details</Typography><Grid container spacing={2}>{[
            ['Area', pretty(report.serviceArea)],
            ['Category', sheqCategoryShort(report) || report.categoryLabel || pretty(report.categoryCode)],
            ['Location', report.location || (mapLat != null ? `${mapLat}, ${mapLng}` : null)],
            ['Event date/time', report.eventAt ? new Date(report.eventAt).toLocaleString() : null],
            ...(!emergencySource && report.witnessDetails ? [['Witness details', report.witnessDetails]] : []),
          ].map(([l,v]) => <Grid item xs={12} sm={6} key={l}><Info label={l} value={v} /></Grid>)}</Grid></CardContent></Card>
        </Grid>
        <Grid item xs={12} md={5}>
          <Card sx={{ height: '100%' }}><CardContent><Typography variant="subtitle1" fontWeight={800} gutterBottom>Connected records</Typography><SummaryRow label="Truck" value={vehicle?.registrationNumber || 'Not linked'} /><SummaryRow label="Trailer" value={trailer?.registrationNumber || 'Not linked'} />{(report.components?.length ? report.components : report.component ? [report.component] : []).length > 0 && <SummaryRow label={report.components?.length > 1 ? 'Truck parts' : 'Truck part'} value={(report.components?.length ? report.components : [report.component]).map((c) => `${c.componentName} (${c.section || 'Truck'})`).join(', ')} />}<SummaryRow label="Driver" value={driver?.displayName || 'Not linked'} /><SummaryRow label="Driver phone" value={driver?.phone || '—'} /><SummaryRow label="Driver licence" value={driver?.licenceNumber || '—'} /><SummaryRow label="Trip" value={trip?.number || 'Not linked'} /><SummaryRow label="Fleet source" value={report.relatedIncidentType ? pretty(report.relatedIncidentType) : 'Manual report'} /><SummaryRow label="Workshop pending" value={report.workshopPending ? 'Yes' : 'No'} /><SummaryRow label="Workshop review" value={report.workshopReviewStatus ? pretty(report.workshopReviewStatus) : 'Not requested'} />{report.complianceDecision && <SummaryRow label="Repair cost" value={`${pretty(report.complianceDecision)}${report.insuranceClaimRef ? ` · ${report.insuranceClaimRef}` : ''}`} />}{(vehicle?.id || report.relatedVehicleId) && !['APPROVED', 'PENDING_COMPLIANCE'].includes(report.workshopReviewStatus) && <Stack spacing={1} sx={{ mt: 1.5 }}><Button fullWidth variant="contained" color={report.workshopReviewStatus === 'SHEQ_REVIEW' ? 'warning' : 'primary'} onClick={openWorkshopReferral}>{report.workshopReviewStatus === 'SHEQ_REVIEW' ? 'Approve & Create Job Card' : 'Create Workshop Job Card'}</Button>{report.workshopReviewStatus === 'SHEQ_REVIEW' && <Button fullWidth variant="outlined" color="error" onClick={() => setWorkshopRejectOpen(true)}>Reject Workshop Referral</Button>}</Stack>}{report.workshopReviewStatus === 'PENDING_COMPLIANCE' && <Alert severity="info" sx={{ mt: 1.5 }}>Approved — waiting for Compliance to decide whether the repair is covered by insurance or the company.</Alert>}{report.workshopReviewStatus === 'APPROVED' && <Alert severity="success" sx={{ mt: 1.5 }}>Workshop referral approved and linked to a Job Card.</Alert>}</CardContent></Card>
        </Grid>

        {mapLat != null && mapLng != null && (
              <Grid item xs={12}>
                <Card sx={{ height: '100%', overflow: 'hidden' }}>
                  <CardContent sx={{ p: { xs: 2, sm: 2.25 }, '&:last-child': { pb: { xs: 2, sm: 2.25 } } }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1} sx={{ mb: 1 }}>
                      <Box>
                        <Typography variant="subtitle1" fontWeight={800}>Reporter location</Typography>
                        <Typography variant="caption" color="text.secondary">Satellite view · {Number(mapLat).toFixed(6)}, {Number(mapLng).toFixed(6)}</Typography>
                      </Box>
                      <Button size="small" startIcon={<LocationOnIcon />} href={`https://www.google.com/maps?q=${mapLat},${mapLng}`} target="_blank" rel="noopener">Open map</Button>
                    </Stack>
                    <Box sx={{ borderRadius: 2.5, overflow: 'hidden', border: '1px solid', borderColor: 'divider', bgcolor: 'action.hover' }}>
                      <Box component="iframe" title="Reporter satellite map" src={`https://maps.google.com/maps?q=${mapLat},${mapLng}&t=k&z=18&output=embed`} sx={{ display: 'block', width: '100%', height: { xs: 220, md: 280 }, border: 0 }} loading="lazy" />
                    </Box>
                  </CardContent>
                </Card>
              </Grid>
        )}

        {emergencyPhotos.length > 0 && (
          <Grid item xs={12}>
            <Card><CardContent>
              <Typography variant="subtitle1" fontWeight={800} gutterBottom>QR evidence photos</Typography>
              <Stack direction="row" spacing={1.25} flexWrap="wrap" useFlexGap>
                {emergencyPhotos.map((photo, index) => (
                  <Box key={`${photo}-${index}`} component="a" href={photo} target="_blank" rel="noreferrer" sx={{ display: 'block', borderRadius: 2.5, overflow: 'hidden', border: '1px solid', borderColor: 'divider', transition: 'transform .15s ease', '&:hover': { transform: 'scale(1.02)' } }}>
                    <Box component="img" src={photo} alt={`Evidence ${index + 1}`} sx={{ width: { xs: '100%', sm: 160 }, maxWidth: 220, height: 120, objectFit: 'cover', display: 'block' }} />
                  </Box>
                ))}
              </Stack>
            </CardContent></Card>
          </Grid>
        )}
      </Grid>}

      {tab === 1 && <Grid container spacing={2}>
        <Grid item xs={12} md={4}><Card><CardContent><Stack direction="row" spacing={1} alignItems="center"><LocalShippingIcon color="primary"/><Typography fontWeight={800}>Vehicle</Typography></Stack><Divider sx={{ my: 1.5 }} /><SummaryRow label="Registration" value={vehicle?.registrationNumber} /><SummaryRow label="Make / model" value={[vehicle?.make, vehicle?.model].filter(Boolean).join(' ') || '—'} /><SummaryRow label="Status" value={vehicle?.status} /><SummaryRow label="Odometer" value={vehicle?.currentOdometer ? `${Number(vehicle.currentOdometer).toLocaleString()} km` : '—'} />{vehicle?.id && <Button fullWidth sx={{ mt: 1.5 }} variant="outlined" onClick={() => navigate(`/fleet/vehicles/${vehicle.id}`)}>Open Fleet Profile</Button>}</CardContent></Card></Grid>
        <Grid item xs={12} md={4}><Card><CardContent><Stack direction="row" spacing={1} alignItems="center"><PersonIcon color="primary"/><Typography fontWeight={800}>Driver</Typography></Stack><Divider sx={{ my: 1.5 }} /><SummaryRow label="Name" value={driver?.displayName || 'Not linked'} /><SummaryRow label="Employee no" value={driver?.employee?.employeeNo || '—'} /><SummaryRow label="Phone" value={driver?.phone || '—'} /><SummaryRow label="Email" value={driver?.employee?.companyEmail || '—'} /><SummaryRow label="Licence" value={driver?.licenceNumber ? `${driver.licenceNumber}${driver.licenceClass ? ` (${driver.licenceClass})` : ''}` : '—'} /><SummaryRow label="Licence expiry" value={driver?.licenceExpiry ? new Date(driver.licenceExpiry).toLocaleDateString() : '—'} /><SummaryRow label="Safety score" value={driver?.safetyScore != null ? `${driver.safetyScore}/100` : '—'} /><SummaryRow label="Risk rating" value={driver?.riskRating ?? '—'} />{driver?.phone && <Button fullWidth sx={{ mt: 1.5 }} startIcon={<PhoneIcon />} href={`tel:${driver.phone}`}>Call driver</Button>}</CardContent></Card></Grid>
        <Grid item xs={12} md={4}><Card><CardContent><Stack direction="row" spacing={1} alignItems="center"><TimelineIcon color="primary"/><Typography fontWeight={800}>Trip safety</Typography></Stack><Divider sx={{ my: 1.5 }} /><SummaryRow label="Trip" value={trip?.number} /><SummaryRow label="Route" value={trip ? `${trip.origin || '—'} → ${trip.destination || '—'}` : '—'} /><SummaryRow label="Safety score" value={compliance?.safetyScore != null ? `${compliance.safetyScore}/100` : '—'} /><SummaryRow label="Violations" value={compliance?.totalViolations ?? 0} />{compliance?.id && <Button fullWidth sx={{ mt: 1.5 }} variant="outlined" onClick={() => navigate(`/fleet/closeout/${compliance.id}`)}>Open Trip Closeout</Button>}</CardContent></Card></Grid>
        {/* What Procurement is buying for this case (PPE, repairs, signage…), and asking for more. */}
        <Grid item xs={12}><Card><CardContent><PurchasesForRecord source={{ type: 'SHEQ_REPORT', id: report.id, label: `SHEQ case ${report.reportNumber}`, department: 'SHEQ' }} title="Purchases for this case" /></CardContent></Card></Grid>
        <Grid item xs={12}><Card><CardContent><Typography variant="subtitle1" fontWeight={800} gutterBottom>Linked safety events</Typography>{(compliance?.violations || []).slice(0,10).map((v) => <Alert key={v.id} severity={v.status === 'DISMISSED' ? 'info' : v.type === 'NO_GO_ZONE' ? 'error' : 'warning'} sx={{ mb: 1 }}><b>{pretty(v.type)}</b> · {v.location || 'Location not recorded'} · {v.recordedValue ?? '—'} / limit {v.allowedLimit ?? '—'} · {pretty(v.status)}</Alert>)}{!(compliance?.violations || []).length && <Typography color="text.secondary">No linked trip violations.</Typography>}</CardContent></Card></Grid>
      </Grid>}

      {tab === 7 && (vehicle?.id || report.relatedVehicleId) && (
        <Suspense fallback={<Box sx={{ height: 460, borderRadius: 4, bgcolor: 'action.hover' }} />}>
          <TruckTwinWorkspace
            vehicleId={vehicle?.id || report.relatedVehicleId}
            truckNumber={vehicle?.registrationNumber}
            trailerNumber={trailer ? trailer.registrationNumber || null : undefined}
            initialPart={report.component?.componentCode || null}
            chips={report.component?.componentName ? <Chip size="small" color="error" label={`Reported: ${report.component.componentName}`} sx={{ fontWeight: 700 }} /> : null}
          />
        </Suspense>
      )}

      {tab === 2 && <Card><CardContent><Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}><Typography variant="subtitle1" fontWeight={800}>Structured SHEQ responses</Typography><Button variant="contained" onClick={() => setRespondOpen(true)}>Add Response</Button></Stack>{responses.length ? responses.map((r) => <Box key={r.id} sx={{ p: 1.5, mb: 1, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}><Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap"><Chip size="small" label={pretty(r.type)} /><Chip size="small" variant="outlined" label={pretty(r.audience)} />{r.statusAfter && <Chip size="small" color={STATUS[r.statusAfter] || 'default'} label={pretty(r.statusAfter)} />}</Stack><Typography variant="body2" sx={{ mt: 1 }}>{r.body}</Typography>{r.actionTaken && <Typography variant="caption" display="block" color="text.secondary">Action: {r.actionTaken}</Typography>}<Typography variant="caption" color="text.disabled">{new Date(r.createdAt).toLocaleString()}</Typography></Box>) : <Typography color="text.secondary">No structured responses yet.</Typography>}</CardContent></Card>}

      {tab === 3 && <Grid container spacing={2}>
        <Grid item xs={12} lg={8}><Card><CardContent><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography variant="subtitle1" fontWeight={800}>Investigation workspace</Typography>{!caseData?.investigation && <Button variant="contained" onClick={startInvestigation}>Open Investigation</Button>}</Stack>
        {caseData?.investigation ? <Box sx={{mt:2}}><Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap><Chip label={caseData.investigation.investigationNumber}/><Chip variant="outlined" label={pretty(caseData.investigation.method||'METHOD_NOT_SET')}/></Stack>
        <SheqInvestigationStatusSelect status={caseData.investigation.status} onApply={(st) => advanceInvestigation(caseData.investigation, st)} />
        <Grid container spacing={2} sx={{mt:.5}}><Grid item xs={12}><Info label="Scope" value={caseData.investigation.scope}/><Button size="small" onClick={()=>openEditInvestigation('scope','Investigation scope', caseData.investigation.scope)}>Edit scope</Button></Grid><Grid item xs={12} md={6}><Info label="Investigation summary" value={caseData.investigation.summary}/><Button size="small" onClick={()=>openEditInvestigation('summary','Investigation summary', caseData.investigation.summary)}>Update summary</Button></Grid><Grid item xs={12} md={6}><Info label="Timeline / sequence" value={caseData.investigation.timeline}/><Button size="small" onClick={()=>openEditInvestigation('timeline','Incident sequence / timeline', caseData.investigation.timeline)}>Update timeline</Button></Grid><Grid item xs={12}><Info label="Conclusion" value={caseData.investigation.conclusion}/><Button size="small" onClick={()=>openEditInvestigation('conclusion','Investigation conclusion', caseData.investigation.conclusion)}>Update conclusion</Button></Grid></Grid>
        <Divider sx={{my:2}}/><Stack direction="row" justifyContent="space-between"><Typography fontWeight={800}>Investigation team</Typography><Button size="small" onClick={()=>setMemberOpen(true)}>Add Team Member</Button></Stack>{(caseData.investigation.members||[]).length?(caseData.investigation.members||[]).map(m=><Box key={m.id} sx={{py:1,borderBottom:'1px solid',borderColor:'divider'}}><Typography variant="body2" fontWeight={800}>{memberName(m.userId)} · {pretty(m.role)}</Typography><Typography variant="caption" color="text.secondary">{m.responsibility||'No specific responsibility recorded'}</Typography></Box>):<Typography variant="body2" color="text.secondary" sx={{mt:1}}>No investigation team members yet.</Typography>}
        <Divider sx={{my:2}}/><Stack direction="row" justifyContent="space-between"><Typography fontWeight={800}>Witness statements</Typography><Button size="small" onClick={()=>setWitnessOpen(true)}>Add Statement</Button></Stack>{(caseData.investigation.witnesses||[]).length?(caseData.investigation.witnesses||[]).map(w=><Alert key={w.id} severity="info" sx={{mt:1}}><b>{w.witnessName}</b>{w.signedAt?' · Signed':''}<br/>{w.statement}</Alert>):<Typography variant="body2" color="text.secondary" sx={{mt:1}}>No witness statements recorded.</Typography>}
        <Divider sx={{my:2}}/><Stack direction="row" justifyContent="space-between"><Typography fontWeight={800}>Investigation evidence index</Typography><Button size="small" onClick={()=>setEvidenceOpen(true)}>Index Evidence</Button></Stack>{(caseData.investigation.evidence||[]).length?(caseData.investigation.evidence||[]).map(e=><Box key={e.id} sx={{py:1,borderBottom:'1px solid',borderColor:'divider'}}><Stack direction="row" spacing={1}><Chip size="small" label={pretty(e.type)}/><Typography variant="body2" fontWeight={800}>{e.title}</Typography></Stack><Typography variant="caption" color="text.secondary">{e.description||e.externalRef||'Indexed evidence'}</Typography></Box>):<Typography variant="body2" color="text.secondary" sx={{mt:1}}>No indexed evidence yet.</Typography>}</Box>:<Typography color="text.secondary" sx={{mt:2}}>Open an investigation to create a formal team, witness statements, evidence index and root-cause record.</Typography>}</CardContent></Card></Grid>
        <Grid item xs={12} lg={4}><Card><CardContent><Stack direction="row" justifyContent="space-between"><Typography fontWeight={800}>Root causes</Typography><Button size="small" onClick={() => setRootCauseOpen(true)} disabled={!caseData?.investigation}>Add</Button></Stack>{(caseData?.rootCauses||[]).map(rc=><Alert key={rc.id} severity={rc.isPrimary?'warning':'info'} sx={{mt:1}}><b>{pretty(rc.category)}</b>{rc.isPrimary?' · Primary':''}: {rc.description}</Alert>)}{!(caseData?.rootCauses||[]).length&&<Typography variant="body2" color="text.secondary" sx={{mt:1}}>No root causes recorded.</Typography>}</CardContent></Card></Grid>
      </Grid>}

      {tab === 4 && <Card><CardContent><Stack direction="row" justifyContent="space-between"><Typography variant="subtitle1" fontWeight={800}>Corrective & Preventive Actions</Typography><Button variant="contained" onClick={() => setCapaOpen(true)}>Add CAPA</Button></Stack>{(caseData?.actions || []).map((a) => <Box key={a.id} sx={{ py: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}><Stack direction={{ xs:'column', md:'row' }} justifyContent="space-between" gap={1}><Box sx={{ flex: 1 }}><Typography fontWeight={800}>{a.actionNumber} · {pretty(a.type)}</Typography><Typography variant="body2">{a.description}</Typography><Typography variant="caption" color="text.secondary">Due {a.dueDate ? new Date(a.dueDate).toLocaleDateString() : 'not set'} · {a.completionPct}% complete</Typography></Box><Box sx={{ minWidth: { md: 320 } }}><SheqWorkflowStepSelect currentStatus={a.status} nextSteps={CA_NEXT[a.status] || []} onAdvance={(s) => advanceAction(a, s)} label="CAPA step" confirmLabel="Update CAPA" /></Box></Stack></Box>)}{!(caseData?.actions || []).length && <Typography color="text.secondary" sx={{ mt: 2 }}>No corrective actions yet.</Typography>}</CardContent></Card>}

      {tab === 5 && <Card><CardContent><Typography variant="subtitle1" fontWeight={800} gutterBottom>Evidence & attachments</Typography><Stack direction="row" flexWrap="wrap" sx={{ gap: 1 }}>{(report.attachments || []).map((a) => a.kind === 'IMAGE' ? <Box component="a" href={a.fileKey} target="_blank" rel="noreferrer" key={a.id}><Box component="img" src={a.fileKey} alt={a.fileName || 'evidence'} sx={{ width: 150, height: 120, objectFit: 'cover', borderRadius: 2, border: '1px solid', borderColor:'divider' }} /></Box> : <Button key={a.id} component="a" href={a.fileKey} target="_blank" rel="noreferrer" variant="outlined">{a.fileName || 'Document'}</Button>)}{!(report.attachments || []).length && emergencyPhotos.map((photo, index) => <Box component="a" href={photo} target="_blank" rel="noreferrer" key={photo}><Box component="img" src={photo} alt={`QR evidence ${index + 1}`} sx={{ width: 150, height: 120, objectFit: 'cover', borderRadius: 2, border: '1px solid', borderColor:'divider' }} /></Box>)}</Stack>{!(report.attachments || []).length && !emergencyPhotos.length && <Typography color="text.secondary">No evidence files attached.</Typography>}</CardContent></Card>}

      {tab === 6 && <Card><CardContent><Typography variant="subtitle1" fontWeight={800} gutterBottom>Case timeline</Typography>{(report.history || []).map((h) => <Box key={h.id} sx={{ py: 1, borderBottom:'1px solid', borderColor:'divider' }}><Typography variant="body2" fontWeight={700}>{pretty(h.toStatus)}</Typography><Typography variant="caption" color="text.secondary">{new Date(h.createdAt).toLocaleString()}{h.reason ? ` · ${h.reason}` : ''}</Typography></Box>)}<Divider sx={{ my: 2 }} /><Typography fontWeight={800}>Conversation</Typography>{(report.comments || []).map((c) => <Box key={c.id} sx={{ py: 1 }}><Typography variant="body2">{c.body} {c.isInternal && <Chip size="small" label="Internal" color="secondary" />}</Typography><Typography variant="caption" color="text.disabled">{new Date(c.createdAt).toLocaleString()}</Typography></Box>)}</CardContent></Card>}
    </Box>

    <Box sx={{mt:2}}><OperationalThread entityType="SHEQ_CASE" entityId={report.id} companyId={report.companyId} sourceModule="SHEQ" title="Cross-team case conversation" /></Box>
    <Dialog open={workshopOpen} onClose={() => setWorkshopOpen(false)} fullWidth maxWidth="sm"><DialogTitle>{report.workshopReviewStatus === 'SHEQ_REVIEW' ? 'Approve Driver Defect for Workshop' : 'Create Workshop Job Card'}</DialogTitle><DialogContent dividers><Stack spacing={2}><Alert severity="info">The SHEQ case stays as the source record. Approval creates a linked Workshop Job Card and transfers the truck to Workshop control.</Alert><TextField fullWidth label="Defect / maintenance problem" value={workshopForm.defect} onChange={(e)=>setWorkshopForm({...workshopForm,defect:e.target.value})}/><TextField fullWidth label="Category" value={workshopForm.category} onChange={(e)=>setWorkshopForm({...workshopForm,category:e.target.value})}/><TextField fullWidth multiline minRows={3} label="What Workshop should inspect / repair" value={workshopForm.description} onChange={(e)=>setWorkshopForm({...workshopForm,description:e.target.value})}/><Grid container spacing={1.5}><Grid item xs={12} sm={6}><TextField select fullWidth label="Severity" value={workshopForm.severity} onChange={(e)=>setWorkshopForm({...workshopForm,severity:e.target.value})}>{['LOW','MEDIUM','HIGH','CRITICAL'].map(v=><MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}</TextField></Grid><Grid item xs={12} sm={6}><TextField select fullWidth label="Operational impact" value={workshopForm.operationalImpact} onChange={(e)=>setWorkshopForm({...workshopForm,operationalImpact:e.target.value})}>{['INFORMATIONAL','MONITOR','RESTRICTED','TRIP_BLOCKER','GROUNDED'].map(v=><MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}</TextField></Grid></Grid><TextField select fullWidth label="Safety critical?" value={workshopForm.safetyCritical ? 'YES':'NO'} onChange={(e)=>setWorkshopForm({...workshopForm,safetyCritical:e.target.value==='YES'})}><MenuItem value="NO">No</MenuItem><MenuItem value="YES">Yes — require SHEQ controlled release</MenuItem></TextField>{report.complianceReviewEnabled && <FormControlLabel control={<Checkbox checked={workshopForm.routeToCompliance} onChange={(e)=>setWorkshopForm({...workshopForm,routeToCompliance:e.target.checked})}/>} label="Send to Compliance first for an insurance-vs-company cost decision (skips straight to Workshop if unchecked)"/>}</Stack></DialogContent><DialogActions><Button onClick={()=>setWorkshopOpen(false)}>Cancel</Button><Button variant="contained" disabled={workshopBusy || !workshopForm.defect.trim()} onClick={approveWorkshopReferral}>{workshopForm.routeToCompliance ? 'Send to Compliance' : 'Create & Send to Workshop'}</Button></DialogActions></Dialog>
    <Dialog open={workshopRejectOpen} onClose={()=>setWorkshopRejectOpen(false)} fullWidth maxWidth="sm"><DialogTitle>Reject Workshop Referral</DialogTitle><DialogContent dividers><Alert severity="warning" sx={{ mb: 2 }}>Reject only when the driver-reported issue does not require Workshop action. The reason is saved in the SHEQ case conversation.</Alert><TextField fullWidth multiline minRows={3} label="Reason" value={workshopRejectReason} onChange={(e)=>setWorkshopRejectReason(e.target.value)} /></DialogContent><DialogActions><Button onClick={()=>setWorkshopRejectOpen(false)}>Cancel</Button><Button color="error" variant="contained" disabled={workshopBusy || !workshopRejectReason.trim()} onClick={rejectWorkshopReferral}>Reject Referral</Button></DialogActions></Dialog>
    <Dialog open={memberOpen} onClose={()=>setMemberOpen(false)} fullWidth maxWidth="sm"><DialogTitle>Add Investigation Team Member</DialogTitle><DialogContent dividers><Stack spacing={2}><TextField select label="User" value={memberForm.userId} onChange={e=>setMemberForm({...memberForm,userId:e.target.value})}>{assignees.map(a=><MenuItem key={a.id} value={a.id}>{a.displayName} · {pretty(a.role)}</MenuItem>)}</TextField><TextField select label="Investigation role" value={memberForm.role} onChange={e=>setMemberForm({...memberForm,role:e.target.value})}>{['LEAD','MEMBER','TECHNICAL_ADVISOR','WITNESS_LIAISON','MANAGEMENT_REP'].map(v=><MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}</TextField><TextField multiline minRows={2} label="Responsibility" value={memberForm.responsibility} onChange={e=>setMemberForm({...memberForm,responsibility:e.target.value})}/></Stack></DialogContent><DialogActions><Button onClick={()=>setMemberOpen(false)}>Cancel</Button><Button variant="contained" disabled={!memberForm.userId} onClick={addMember}>Add Member</Button></DialogActions></Dialog>
    <Dialog open={witnessOpen} onClose={()=>setWitnessOpen(false)} fullWidth maxWidth="sm"><DialogTitle>Witness Statement</DialogTitle><DialogContent dividers><Stack spacing={2}><TextField label="Witness name" value={witnessForm.witnessName} onChange={e=>setWitnessForm({...witnessForm,witnessName:e.target.value})}/><TextField label="Contact / employee reference" value={witnessForm.contactRef} onChange={e=>setWitnessForm({...witnessForm,contactRef:e.target.value})}/><TextField multiline minRows={6} label="Statement" value={witnessForm.statement} onChange={e=>setWitnessForm({...witnessForm,statement:e.target.value})}/><TextField select label="Statement confirmation" value={witnessForm.signed?'signed':'recorded'} onChange={e=>setWitnessForm({...witnessForm,signed:e.target.value==='signed'})}><MenuItem value="recorded">Recorded — signature pending</MenuItem><MenuItem value="signed">Witness confirmed / signed</MenuItem></TextField></Stack></DialogContent><DialogActions><Button onClick={()=>setWitnessOpen(false)}>Cancel</Button><Button variant="contained" disabled={!witnessForm.witnessName.trim()||!witnessForm.statement.trim()} onClick={addWitness}>Save Statement</Button></DialogActions></Dialog>
    <Dialog open={evidenceOpen} onClose={()=>setEvidenceOpen(false)} fullWidth maxWidth="sm"><DialogTitle>Index Investigation Evidence</DialogTitle><DialogContent dividers><Stack spacing={2}><TextField select label="Evidence type" value={evidenceForm.type} onChange={e=>setEvidenceForm({...evidenceForm,type:e.target.value})}>{['PHOTO','VIDEO','DOCUMENT','CCTV','GPS_TRACK','TELEMATICS','STATEMENT','POLICE_REPORT','MEDICAL_REPORT','WORKSHOP_RECORD','OTHER'].map(v=><MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}</TextField><TextField label="Evidence title" value={evidenceForm.title} onChange={e=>setEvidenceForm({...evidenceForm,title:e.target.value})}/><TextField label="External / tracking / document reference" value={evidenceForm.externalRef} onChange={e=>setEvidenceForm({...evidenceForm,externalRef:e.target.value})}/><TextField multiline minRows={3} label="Description / relevance" value={evidenceForm.description} onChange={e=>setEvidenceForm({...evidenceForm,description:e.target.value})}/></Stack></DialogContent><DialogActions><Button onClick={()=>setEvidenceOpen(false)}>Cancel</Button><Button variant="contained" disabled={!evidenceForm.title.trim()} onClick={addEvidence}>Index Evidence</Button></DialogActions></Dialog>
    <Dialog open={respondOpen} onClose={() => { setRespondOpen(false); setClosureCheck(null); }} fullWidth maxWidth="sm"><DialogTitle>SHEQ Response</DialogTitle><DialogContent dividers><Stack spacing={2}><TextField select size="small" label="Type" value={resp.type} onChange={(e)=>setResp({...resp,type:e.target.value})}>{['ACKNOWLEDGEMENT','PUBLIC_RESPONSE','IMMEDIATE_ACTION','REQUEST_INFORMATION','FIELD_UPDATE','INTERNAL_NOTE','MANAGEMENT_DIRECTION','RESOLUTION_NOTE'].map(v=><MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}</TextField><TextField select size="small" label="Audience" value={resp.audience} onChange={(e)=>setResp({...resp,audience:e.target.value})}><MenuItem value="REPORTER">Reporter</MenuItem><MenuItem value="INTERNAL">Internal SHEQ</MenuItem><MenuItem value="MANAGEMENT">Management</MenuItem></TextField><TextField select size="small" label="Move case to" value={resp.toStatus} onChange={async (e)=>{ const toStatus=e.target.value; setResp({...resp,toStatus}); if(toStatus==='CLOSED') await checkClosure(); else setClosureCheck(null); }}><MenuItem value="">Keep current status</MenuItem>{['ACKNOWLEDGED','IN_PROGRESS','WAITING_REPORTER','CONTAINED','UNDER_INVESTIGATION','CORRECTIVE_ACTION_REQUIRED','PENDING_VERIFICATION','RESOLVED','CLOSED'].map(v=><MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}</TextField>{resp.toStatus==='CLOSED' && closureCheck && <Alert severity={closureCheck.eligible?'success':'warning'}><Typography variant="body2" fontWeight={800}>Closure readiness {closureCheck.score}</Typography>{(closureCheck.checks||[]).map(c=><Typography key={c.label} variant="caption" display="block">{c.passed?'✓':'✕'} {c.label} — {c.reason}</Typography>)}</Alert>}<TextField multiline minRows={5} label="Response / action taken" value={resp.body} onChange={(e)=>setResp({...resp,body:e.target.value})} /></Stack></DialogContent><DialogActions><Button onClick={()=>setRespondOpen(false)}>Cancel</Button><Button variant="contained" onClick={doRespond} disabled={!resp.body.trim()}>Save</Button></DialogActions></Dialog>
    <Dialog open={assignOpen} onClose={()=>setAssignOpen(false)} fullWidth maxWidth="xs"><DialogTitle>Assign SHEQ Case</DialogTitle><DialogContent dividers><TextField select fullWidth label="SHEQ Officer / Manager" value={assignee} onChange={(e)=>setAssignee(e.target.value)}><MenuItem value="">Unassigned</MenuItem>{assignees.map(a=><MenuItem key={a.id} value={a.id}>{a.displayName} · {pretty(a.role)}</MenuItem>)}</TextField></DialogContent><DialogActions><Button onClick={()=>setAssignOpen(false)}>Cancel</Button><Button variant="contained" onClick={doAssign}>Save</Button></DialogActions></Dialog>
    <Dialog open={holdOpen} onClose={() => !holdBusy && setHoldOpen(false)} fullWidth maxWidth="sm">
      <DialogTitle>{report.dispatchHold ? 'Release truck for new trips' : 'Block truck from new trips'}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Alert severity={report.dispatchHold ? 'info' : 'warning'}>
            {report.dispatchHold
              ? 'Fleet can allocate the truck, trailer and driver again once released (unless another case still holds them).'
              : 'While blocked, Fleet cannot allocate this truck to a new trip or cargo shipment. Trips already running are not changed.'}
          </Alert>
          {!report.dispatchHold && (
            <Box>
              <FormControlLabel control={<Checkbox checked={holdForm.includeTrailer} onChange={(e) => setHoldForm({ ...holdForm, includeTrailer: e.target.checked })} />} label="Also block the hooked trailer" />
              <FormControlLabel control={<Checkbox checked={holdForm.includeDriver} onChange={(e) => setHoldForm({ ...holdForm, includeDriver: e.target.checked })} />} label="Also block the driver (suspended until released)" />
            </Box>
          )}
          <TextField multiline minRows={3} required label={report.dispatchHold ? 'Why is it safe to release?' : 'Reason for blocking'} value={holdForm.reason} onChange={(e) => setHoldForm({ ...holdForm, reason: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setHoldOpen(false)} disabled={holdBusy}>Cancel</Button>
        <Button variant="contained" color={report.dispatchHold ? 'success' : 'error'} disabled={holdBusy || !holdForm.reason.trim()} onClick={saveHold}>{report.dispatchHold ? 'Release' : 'Block truck'}</Button>
      </DialogActions>
    </Dialog>
    <Dialog open={escalateOpen} onClose={()=>setEscalateOpen(false)} fullWidth maxWidth="sm"><DialogTitle>Escalate Case</DialogTitle><DialogContent dividers><Stack spacing={2}><TextField select label="Escalated severity" value={escalation.severity} onChange={(e)=>setEscalation({...escalation,severity:e.target.value})}><MenuItem value="">Keep {report.severity}</MenuItem><MenuItem value="SERIOUS">Serious</MenuItem><MenuItem value="CRITICAL">Critical</MenuItem></TextField><TextField multiline minRows={4} label="Reason for escalation" value={escalation.reason} onChange={(e)=>setEscalation({...escalation,reason:e.target.value})} /></Stack></DialogContent><DialogActions><Button onClick={()=>setEscalateOpen(false)}>Cancel</Button><Button color="warning" variant="contained" disabled={!escalation.reason.trim()} onClick={doEscalate}>Escalate</Button></DialogActions></Dialog>

    <SheqFormDialog
      open={rootCauseOpen}
      title="Add root cause"
      warning="Describe what caused this incident. This is recorded on the investigation."
      onClose={() => { setRootCauseOpen(false); setRcForm({ category: 'MANAGEMENT_SYSTEM_WEAKNESS', description: '' }); }}
      onSubmit={addRootCause}
      submitLabel="Add root cause"
      disableSubmit={!rcForm.description.trim()}
    >
      <Stack spacing={1.5}>
        <TextField select size="small" label="Category" value={rcForm.category} onChange={(e) => setRcForm({ ...rcForm, category: e.target.value })}>
          {ROOT_CAUSE_CATEGORIES.map((c) => <MenuItem key={c} value={c}>{pretty(c)}</MenuItem>)}
        </TextField>
        <TextField size="small" multiline minRows={3} label="Description" value={rcForm.description} onChange={(e) => setRcForm({ ...rcForm, description: e.target.value })} placeholder="What failed and why?" />
      </Stack>
    </SheqFormDialog>

    <SheqFormDialog
      open={capaOpen}
      title="Add CAPA"
      warning="Corrective action required to close the loop on this case."
      onClose={() => { setCapaOpen(false); setCapaDesc(''); }}
      onSubmit={addAction}
      submitLabel="Add CAPA"
      disableSubmit={!capaDesc.trim()}
    >
      <TextField size="small" multiline minRows={3} label="Action required" value={capaDesc} onChange={(e) => setCapaDesc(e.target.value)} placeholder="What will be done to prevent recurrence?" />
    </SheqFormDialog>

    <SheqFormDialog
      open={!!editInvOpen}
      title={editInvOpen?.label || 'Update investigation'}
      warning="This update is saved on the formal investigation record."
      onClose={() => { setEditInvOpen(null); setInvEditValue(''); }}
      onSubmit={saveInvestigationField}
      submitLabel="Save"
      disableSubmit={!invEditValue.trim()}
    >
      <TextField size="small" multiline minRows={4} fullWidth label={editInvOpen?.label || 'Details'} value={invEditValue} onChange={(e) => setInvEditValue(e.target.value)} />
    </SheqFormDialog>
  </Deck>;
}

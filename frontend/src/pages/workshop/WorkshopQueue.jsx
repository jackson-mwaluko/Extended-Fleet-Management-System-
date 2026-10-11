import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Card, CardContent, Chip, Button, Typography, Stack, Paper, Dialog, DialogTitle, DialogContent, DialogActions, TextField, FormControlLabel, Switch, FormControl, InputLabel, Select, MenuItem, Alert, Divider, Autocomplete, IconButton, Table, TableHead, TableRow, TableCell, TableBody, TableContainer, Checkbox, Skeleton } from '@mui/material';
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
import { WorkshopRegisterTable, workshopDialogTitleSx } from './_ui.jsx';
import { Deck, Glass, Hero, StatusPill } from '../../components/dashboard/commandUi.jsx';

const jobColor = (s) => ({ REPORTED: 'info', REVIEWED: 'info', ASSIGNED: 'primary', DIAGNOSIS: 'primary', AWAITING_APPROVAL: 'warning', WAITING_FOR_PARTS: 'warning', UNDER_REPAIR: 'secondary', TESTING: 'secondary', COMPLETED: 'success', RELEASED: 'default' }[s] || 'default');
const sevColor = (s) => ({ MINOR: 'default', MODERATE: 'info', SERIOUS: 'warning', CRITICAL: 'error' }[s] || 'default');
const JOB_NEXT = {
  REPORTED: ['REVIEWED', 'ASSIGNED'], REVIEWED: ['ASSIGNED', 'DIAGNOSIS'], ASSIGNED: ['DIAGNOSIS'],
  DIAGNOSIS: ['AWAITING_APPROVAL', 'WAITING_FOR_PARTS', 'UNDER_REPAIR'], AWAITING_APPROVAL: ['WAITING_FOR_PARTS', 'UNDER_REPAIR'],
  WAITING_FOR_PARTS: ['UNDER_REPAIR'], UNDER_REPAIR: ['TESTING', 'WAITING_FOR_PARTS'], TESTING: ['COMPLETED', 'UNDER_REPAIR'], COMPLETED: ['TESTING'],
};
const money = (n, c = 'TZS') => `${c} ${Number(n || 0).toLocaleString()}`;

function SectionLabel({ icon: Icon, children }) {
  return (
    <Stack direction="row" spacing={0.8} alignItems="center" sx={{ mb: 1 }}>
      <Icon sx={{ fontSize: 17 }} color="action" />
      <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: '0.06em' }}>{children}</Typography>
    </Stack>
  );
}

export default function WorkshopQueue() {
  const { toast } = useToast();
  const { user } = useAuth();
  const navigate = useNavigate();
  const canSheqRelease = ['SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER'].includes(user?.role);
  const [data, setData] = useState({ pending: [], jobs: [] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(null);
  const [job, setJob] = useState(null);
  const [releaseCheck, setReleaseCheck] = useState(null);
  const [releaseChecking, setReleaseChecking] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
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
  const canCreateJob = ['SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'TRANSPORT_COORDINATOR', 'DEPARTMENT_MANAGER'].includes(user?.role);
  const canEditParts = ['SUPER_ADMIN', 'ICT_ADMIN', 'DEPARTMENT_MANAGER'].includes(user?.role);

  const load = useCallback(async () => {
    setLoading(true);
    try { const { data } = await api.get('/workshop/queue'); setData(data.data || { pending: [], jobs: [] }); }
    catch { setData({ pending: [], jobs: [] }); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const createJob = async (reportId) => {
    setBusy(reportId);
    try { const { data } = await api.post(`/workshop/from-report/${reportId}`, {}, { _silent: true }); toast.success(`Job ${data.data.jobNumber} ${data.created ? 'created' : '(already linked)'}`); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); } finally { setBusy(null); }
  };

  const refreshReleaseCheck = async (id) => {
    if (!id) return;
    setReleaseChecking(true);
    try { const { data } = await api.get(`/operations/prechecks/workshop/${id}/release`, { _silent: true }); setReleaseCheck(data.data); }
    catch { setReleaseCheck(null); } finally { setReleaseChecking(false); }
  };
  const openJob = async (id) => { try { const { data } = await api.get(`/workshop/jobs/${id}`); setJob(data.data); await refreshReleaseCheck(id); if (!partsCatalog.length) searchPartsCatalog(); } catch { toast.error('Could not load job'); } };
  const advance = async (patch) => {
    try { const { data } = await api.patch(`/workshop/jobs/${job.id}/advance`, patch, { _silent: true }); setJob({ ...job, ...data.data }); await refreshReleaseCheck(job.id); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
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
    if (!window.confirm('Remove this part from the job?')) return;
    try { await api.delete(`/workshop/jobs/${job.id}/parts/${partId}`, { _silent: true }); toast.success('Part removed'); await openJob(job.id); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not remove part'); }
  };
  const release = async () => {
    try {
      const { data: pre } = await api.get(`/operations/prechecks/workshop/${job.id}/release`, { _silent: true });
      setReleaseCheck(pre.data);
      if (!pre.data?.eligible) return toast.error(`Release readiness ${pre.data?.score || ''}: resolve the failed checks first.`);
      await api.post(`/workshop/jobs/${job.id}/release`, {}, { _silent: true });
      toast.success('Vehicle released to service. Fleet readiness will recalculate automatically.'); setJob(null); setReleaseCheck(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Release not allowed'); }
  };
  const sheqRelease = async () => {
    try {
      const { data } = await api.post(`/workshop/jobs/${job.id}/sheq-release`, { comment: 'Safety repair independently verified through Workshop release control.' }, { _silent: true });
      setJob({ ...job, ...data.data });
      toast.success('SHEQ safety verification recorded');
      await refreshReleaseCheck(job.id);
      load();
    } catch (e) { toast.error(e.response?.data?.message || 'SHEQ verification failed'); }
  };

  const openCreate = async () => {
    setCreateOpen(true);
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

  const calm = !loading && data.pending.length === 0 && data.jobs.length === 0;

  return (
    <Deck label="Workshop issue queue">
      <Hero
        kicker="Workshop"
        title="Issue queue"
        lede={calm ? 'No reports are waiting and no job cards are open.' : 'Reports waiting for a job card, and cards still in the workshop.'}
        status={!loading && <StatusPill label={calm ? 'Running smoothly' : 'Needs a look'} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        refreshing={loading}
        onRefresh={load}
        refreshLabel="Refresh workshop queue"
        links={canCreateJob ? [
          { label: 'Bulk upload', onClick: () => { resetBulk(); setBulkOpen(true); } },
          { label: 'Create job card', onClick: openCreate },
        ] : undefined}
      />
      {loading && !data.pending.length && !data.jobs.length ? (
        <Stack spacing={2}>
          <Skeleton variant="rounded" height={180} sx={{ borderRadius: '22px' }} />
          <Skeleton variant="rounded" height={180} sx={{ borderRadius: '22px' }} />
        </Stack>
      ) : (
        <Stack spacing={2}>
          <Glass sx={{ overflow: 'hidden' }}>
            <Box sx={{ px: 2.2, pt: 2, pb: 1.2 }}>
              <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Awaiting job card</Typography>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{data.pending.length} report{data.pending.length === 1 ? '' : 's'} waiting</Typography>
            </Box>
            {!data.pending.length ? (
              <Typography sx={{ px: 2.2, pb: 2.4, color: 'text.secondary', fontWeight: 600 }}>Nothing is waiting for a job card.</Typography>
            ) : (
              <WorkshopRegisterTable
                quiet
                headers={['Report', 'Truck', 'Severity', 'Defect', 'Action']}
                rows={data.pending.map((p) => ({ ...p, id: p.reportId }))}
                renderRow={(p) => [
                  p.report.reportNumber,
                  p.vehicle
                    ? <Box><Typography fontWeight={750}>{p.vehicle.registrationNumber}</Typography><Typography variant="caption" color="text.secondary">{[p.vehicle.make, p.vehicle.model].filter(Boolean).join(' ') || '—'}</Typography></Box>
                    : <Typography variant="body2" color="text.disabled">Unlinked</Typography>,
                  <Chip size="small" color={sevColor(p.report.severity)} label={p.report.severity} />,
                  p.report.categoryLabel || p.report.description?.slice(0, 60) || '—',
                  <Button size="small" variant="contained" disableElevation startIcon={<BuildIcon />} disabled={busy === p.reportId || !p.report.relatedVehicleId} onClick={() => createJob(p.reportId)} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Create job card</Button>,
                ]}
              />
            )}
          </Glass>

          <Glass sx={{ overflow: 'hidden' }}>
            <Box sx={{ px: 2.2, pt: 2, pb: 1.2 }}>
              <Typography sx={{ fontWeight: 700, letterSpacing: '-0.02em' }}>Open job cards</Typography>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{data.jobs.length} card{data.jobs.length === 1 ? '' : 's'} in the workshop</Typography>
            </Box>
            {!data.jobs.length ? (
              <Typography sx={{ px: 2.2, pb: 2.4, color: 'text.secondary', fontWeight: 600 }}>No open job cards.</Typography>
            ) : (
              <WorkshopRegisterTable
                quiet
                headers={['Job', 'Truck', 'Source', 'Status', 'Operational impact', 'Description', 'Cost']}
                rows={data.jobs}
                maxHeight={560}
                onRowClick={(j) => openJob(j.id)}
                renderRow={(j) => [
                  j.jobNumber,
                  j.vehicle
                    ? <Box><Typography fontWeight={750} color="primary.main">{j.vehicle.registrationNumber}</Typography><Typography variant="caption" color="text.secondary">{[j.vehicle.make, j.vehicle.model].filter(Boolean).join(' ') || '—'}</Typography></Box>
                    : <Typography variant="body2" color="text.disabled">Unknown truck</Typography>,
                  <Chip size="small" variant="outlined" label={pretty(j.source || 'WORKSHOP')} />,
                  <Chip size="small" color={jobColor(j.status)} label={pretty(j.status)} />,
                  <Chip size="small" color={['GROUNDED', 'TRIP_BLOCKER'].includes(j.operationalImpact) ? 'error' : j.operationalImpact === 'RESTRICTED' ? 'warning' : 'default'} label={pretty(j.operationalImpact || 'MONITOR')} />,
                  j.description?.slice(0, 70) || '—',
                  j.totalCost != null ? money(j.totalCost, j.currency) : '—',
                ]}
              />
            )}
          </Glass>
        </Stack>
      )}

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={workshopDialogTitleSx}>Create Workshop Job Card</DialogTitle>
        <DialogContent dividers><Stack spacing={2} sx={{ pt: .5 }}>
          <Alert severity="info">TM, OM, Transport Coordinators and SHEQ can raise a job card here. Workshop retains control of diagnosis, repair and release.</Alert>
          <TextField select fullWidth label="Truck" value={createForm.vehicleId} onChange={(e) => setCreateForm((f) => ({ ...f, vehicleId: e.target.value }))}>
            <MenuItem value="">Select truck</MenuItem>{vehicles.map((v) => <MenuItem key={v.id} value={v.id}>{v.registrationNumber} · {[v.make, v.model].filter(Boolean).join(' ') || 'Truck'} · {pretty(v.status)}</MenuItem>)}
          </TextField>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}><TextField fullWidth label="Category" value={createForm.category} onChange={(e) => setCreateForm((f) => ({ ...f, category: e.target.value }))} /><TextField fullWidth label="Defect / problem" value={createForm.defect} onChange={(e) => setCreateForm((f) => ({ ...f, defect: e.target.value }))} /></Stack>
          <TextField fullWidth multiline minRows={3} label="Maintenance request / explanation" value={createForm.description} onChange={(e) => setCreateForm((f) => ({ ...f, description: e.target.value }))} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <TextField select fullWidth label="Severity" value={createForm.severity} onChange={(e) => setCreateForm((f) => ({ ...f, severity: e.target.value }))}>{['LOW','MEDIUM','HIGH','CRITICAL'].map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField>
            <TextField select fullWidth label="Operational impact" value={createForm.operationalImpact} onChange={(e) => setCreateForm((f) => ({ ...f, operationalImpact: e.target.value }))}>{['INFORMATIONAL','MONITOR','RESTRICTED','TRIP_BLOCKER','GROUNDED'].map((x) => <MenuItem key={x} value={x}>{pretty(x)}</MenuItem>)}</TextField>
          </Stack>
          <FormControlLabel control={<Switch checked={createForm.safetyCritical} onChange={(e) => setCreateForm((f) => ({ ...f, safetyCritical: e.target.checked, ...(e.target.checked && f.operationalImpact === 'MONITOR' ? { operationalImpact: 'GROUNDED' } : {}) }))} />} label="Safety-critical — require controlled release" />
        </Stack></DialogContent>
        <DialogActions><Button onClick={() => setCreateOpen(false)}>Cancel</Button><Button variant="contained" disabled={busy === 'direct-create' || !createForm.vehicleId || !createForm.defect.trim()} onClick={submitDirectJob}>Create & send to Workshop</Button></DialogActions>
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

      <Dialog open={!!job} onClose={() => { setJob(null); setReleaseCheck(null); }} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        {job && (<>
          <DialogTitle sx={workshopDialogTitleSx}>
            <Stack direction="row" spacing={1.2} alignItems="center" flexWrap="wrap" useFlexGap>
              <Box sx={{ width: 36, height: 36, borderRadius: 2.2, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.12 : 0.2), color: 'primary.main', flexShrink: 0 }}><BuildIcon fontSize="small" /></Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography fontWeight={850} lineHeight={1.2}>{job.jobNumber}</Typography>
                {job.vehicle && <Typography variant="caption" color="text.secondary">{job.vehicle.registrationNumber} · {[job.vehicle.make, job.vehicle.model].filter(Boolean).join(' ') || 'Truck'}</Typography>}
              </Box>
              <Stack direction="row" spacing={0.6} flexWrap="wrap" useFlexGap>
                <Chip size="small" color={jobColor(job.status)} label={pretty(job.status)} />
                {job.requiresSecondApprover && <Chip size="small" color="warning" label="Controlled release" />}
                {job.safetyCritical && <Chip size="small" color="error" variant="outlined" label="Safety-critical" />}
                {job.costResponsibility && <Chip size="small" variant="outlined" color={job.costResponsibility === 'INSURANCE' ? 'info' : 'default'} label={`Cost: ${pretty(job.costResponsibility)}${job.insuranceClaimRef ? ` · ${job.insuranceClaimRef}` : ''}`} />}
                {job.sourceReport && <Chip size="small" variant="outlined" clickable onClick={() => navigate(`/sheq/cases/${job.sourceReport.id}`)} label={`SHEQ case ${job.sourceReport.reportNumber}`} />}
              </Stack>
            </Stack>
          </DialogTitle>
          <DialogContent dividers>

            {job.vehicle && (
              <Paper variant="outlined" sx={{ p: 1.6, mb: 2, borderRadius: 2.5, bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.035 : 0.07) }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} justifyContent="space-between">
                  <Stack direction="row" spacing={1.2} alignItems="center">
                    <Box sx={{ width: 40, height: 40, borderRadius: 2.4, display: 'grid', placeItems: 'center', bgcolor: 'primary.main', color: 'primary.contrastText', flexShrink: 0 }}><LocalShippingIcon fontSize="small" /></Box>
                    <Box>
                      <Typography fontWeight={900}>{job.vehicle.registrationNumber}</Typography>
                      <Typography variant="caption" color="text.secondary">{[job.vehicle.make, job.vehicle.model].filter(Boolean).join(' ') || 'Truck'} · {pretty(job.vehicle.status || '—')}</Typography>
                    </Box>
                  </Stack>
                  {job.vehicleExpense && (
                    <Stack direction="row" spacing={2.5} sx={{ pl: { sm: 2 }, borderLeft: { sm: '1px solid' }, borderColor: 'divider' }}>
                      <Box>
                        <Stack direction="row" spacing={0.4} alignItems="center"><PaidIcon sx={{ fontSize: 14 }} color="action" /><Typography variant="caption" color="text.secondary">Truck's all-time expense</Typography></Stack>
                        <Typography fontWeight={900}>{money(job.vehicleExpense.totalCost, job.vehicleExpense.currency)}</Typography>
                      </Box>
                      <Box>
                        <Typography variant="caption" color="text.secondary" display="block">Jobs</Typography>
                        <Typography fontWeight={900}>{job.vehicleExpense.totalJobs}<Typography component="span" variant="caption" color="text.secondary"> ({job.vehicleExpense.openJobs} open)</Typography></Typography>
                      </Box>
                    </Stack>
                  )}
                </Stack>
              </Paper>
            )}

            <SectionLabel icon={AssignmentIcon}>Diagnosis</SectionLabel>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{job.description || 'No description recorded.'}</Typography>
            <TextField fullWidth size="small" label="Diagnosis" multiline minRows={2} sx={{ mb: 2.5 }} defaultValue={job.diagnosis || ''} onBlur={(e) => e.target.value !== (job.diagnosis || '') && advance({ diagnosis: e.target.value })} />

            <SectionLabel icon={EngineeringIcon}>Assignment &amp; cost</SectionLabel>
            <Stack direction="row" spacing={2} sx={{ mb: 2.5 }}>
              <TextField fullWidth size="small" label="Mechanic (user id)" defaultValue={job.assignedToId || ''} onBlur={(e) => e.target.value !== (job.assignedToId || '') && advance({ assignedToId: e.target.value })} />
              <TextField fullWidth size="small" type="number" label="Labour cost" defaultValue={job.labourCost ?? 0} onBlur={(e) => Number(e.target.value) !== Number(job.labourCost) && advance({ labourCost: Number(e.target.value) })} />
            </Stack>

            <SectionLabel icon={Inventory2Icon}>Parts used</SectionLabel>
            {!!(job.parts || []).length && (
              <Table size="small" sx={{ mb: 1.5 }}>
                <TableHead>
                  <TableRow>
                    <TableCell>Part</TableCell>
                    <TableCell align="right">Qty</TableCell>
                    <TableCell align="right">Unit cost</TableCell>
                    <TableCell align="right">Total</TableCell>
                    <TableCell />
                    {canEditParts && <TableCell align="right" sx={{ width: 40 }} />}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {job.parts.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>{p.name}</TableCell>
                      <TableCell align="right">{Number(p.quantity)}</TableCell>
                      <TableCell align="right">{money(p.unitCost, job.currency)}</TableCell>
                      <TableCell align="right">{money(p.totalCost, job.currency)}</TableCell>
                      <TableCell>{p.issuedFromStock && <Chip size="small" variant="outlined" label="From stock" />}</TableCell>
                      {canEditParts && <TableCell align="right"><IconButton size="small" onClick={() => deletePart(p.id)}><DeleteOutlineIcon fontSize="small" /></IconButton></TableCell>}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {canEditParts && (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.2} alignItems={{ sm: 'center' }} sx={{ mb: 2.5 }}>
                <Autocomplete
                  size="small" sx={{ flex: 2, minWidth: 200 }} freeSolo options={partsCatalog}
                  getOptionLabel={(o) => (typeof o === 'string' ? o : `${o.name}${o.sku ? ` (${o.sku})` : ''} · ${o.quantity} in stock`)}
                  onInputChange={(_e, value, reason) => { if (reason === 'input') { setPartForm((f) => ({ ...f, name: value, inventoryItemId: '' })); searchPartsCatalog(value); } }}
                  onChange={(_e, value) => {
                    if (value && typeof value === 'object') setPartForm((f) => ({ ...f, inventoryItemId: value.id, name: value.name, unitCost: value.unitCost ?? f.unitCost }));
                    else setPartForm((f) => ({ ...f, inventoryItemId: '' }));
                  }}
                  renderInput={(params) => <TextField {...params} label="Part (search stock or type freely)" />}
                />
                <TextField size="small" type="number" label="Qty" sx={{ width: 90 }} value={partForm.quantity} onChange={(e) => setPartForm((f) => ({ ...f, quantity: e.target.value }))} />
                <TextField size="small" type="number" label="Unit cost" sx={{ width: 120 }} value={partForm.unitCost} onChange={(e) => setPartForm((f) => ({ ...f, unitCost: e.target.value }))} />
                <FormControlLabel
                  sx={{ whiteSpace: 'nowrap' }}
                  control={<Switch size="small" checked={partForm.issuedFromStock} disabled={!partForm.inventoryItemId} onChange={(e) => setPartForm((f) => ({ ...f, issuedFromStock: e.target.checked }))} />}
                  label="Deduct from stock"
                />
                <Button variant="outlined" disabled={busy === 'add-part'} onClick={submitPart}>Add</Button>
              </Stack>
            )}

            <SectionLabel icon={TuneIcon}>Status &amp; safety</SectionLabel>
            <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
              <FormControlLabel control={<Switch disabled={!canEditParts} checked={!!job.safetyCritical} onChange={(e) => advance({ safetyCritical: e.target.checked })} />} label="Safety-critical" />
              <FormControlLabel control={<Switch checked={!!job.testPassed} onChange={(e) => advance({ testPassed: e.target.checked })} />} label="Test passed" />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }}>
              <FormControl size="small" fullWidth>
                <InputLabel>Operational impact</InputLabel>
                <Select disabled={!canEditParts} label="Operational impact" value={job.operationalImpact || 'MONITOR'} onChange={(e) => advance({ operationalImpact: e.target.value })}>
                  <MenuItem value="INFORMATIONAL">Informational</MenuItem>
                  <MenuItem value="MONITOR">Can operate with monitoring</MenuItem>
                  <MenuItem value="RESTRICTED">Restricted operation</MenuItem>
                  <MenuItem value="TRIP_BLOCKER">Trip blocker</MenuItem>
                  <MenuItem value="GROUNDED">Vehicle grounded</MenuItem>
                </Select>
              </FormControl>
              <FormControlLabel control={<Switch checked={!!job.sheqReleaseRequired} onChange={(e) => advance({ sheqReleaseRequired: e.target.checked })} />} label="Require SHEQ release" sx={{ whiteSpace: 'nowrap' }} />
            </Stack>

            {['TRIP_BLOCKER', 'GROUNDED'].includes(job.operationalImpact) && (
              <Alert severity="error" icon={<HealthAndSafetyIcon />} sx={{ mb: 1.5 }}>This job is an active operational hold. Fleet dispatch remains blocked until the job is safely released.</Alert>
            )}
            {job.sheqReleaseRequired && (
              <Alert severity={job.sheqReleasedAt ? 'success' : 'warning'} sx={{ mb: 1.5 }}>
                {job.sheqReleasedAt ? `SHEQ safety verification completed ${new Date(job.sheqReleasedAt).toLocaleString()}.` : 'Independent SHEQ safety verification is required after testing and before Workshop release.'}
              </Alert>
            )}
            {job.sheqReleaseRequired && !job.sheqReleasedAt && job.testPassed && canSheqRelease && (
              <Button variant="contained" color="warning" onClick={sheqRelease} sx={{ mb: 1.5 }}>SHEQ Safety Release</Button>
            )}

            <Divider sx={{ my: 2 }} />
            <SectionLabel icon={TaskAltIcon}>Advance</SectionLabel>
            <Stack direction="row" spacing={0.7} flexWrap="wrap" sx={{ gap: 0.7 }}>
              {canEditParts && (JOB_NEXT[job.status] || []).map((s) => <Button key={s} size="small" variant="outlined" onClick={() => advance({ toStatus: s })}>{pretty(s)}</Button>)}
              {!(JOB_NEXT[job.status] || []).length && <Typography variant="body2" color="text.secondary">No further workflow transitions from this status.</Typography>}
            </Stack>

            {['COMPLETED', 'TESTING'].includes(job.status) && (
              <Box sx={{ mt: 2.5 }}>
                <Paper variant="outlined" sx={{ p: 1.6, borderRadius: 2.5, bgcolor: 'action.hover' }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                    <Box><Typography fontWeight={850}>Release Readiness</Typography><Typography variant="caption" color="text.secondary">What must be true before Workshop hands the truck back to Fleet.</Typography></Box>
                    <Chip size="small" color={releaseCheck?.eligible ? 'success' : 'warning'} label={releaseChecking ? 'Checking…' : (releaseCheck?.score || '—')} />
                  </Stack>
                  {(releaseCheck?.checks || []).map((c) => <Stack key={c.label} direction="row" spacing={1} alignItems="flex-start" sx={{ py: .45 }}>
                    {c.passed ? <CheckCircleIcon fontSize="small" color="success"/> : <CancelIcon fontSize="small" color="error"/>}
                    <Box><Typography variant="body2" fontWeight={750}>{c.label}</Typography><Typography variant="caption" color="text.secondary">{c.reason}</Typography></Box>
                  </Stack>)}
                </Paper>
                {canEditParts && <Button variant="contained" color="success" sx={{ mt: 1.5 }} onClick={release} disabled={releaseChecking || !releaseCheck?.eligible}>Release vehicle to service</Button>}
                {job.requiresSecondApprover && <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>Requires an independent approver (not the assigned mechanic){job.safetyCritical ? ', and testing must have passed' : ''}.</Typography>}
                {job.sheqReleaseRequired && !job.sheqReleasedAt && <Typography variant="caption" color="warning.main" display="block" sx={{ mt: 0.5 }}>Waiting for SHEQ safety release.</Typography>}
              </Box>
            )}

            {!!(job.history || []).length && (
              <>
                <Divider sx={{ my: 2 }} />
                <SectionLabel icon={TimelineIcon}>Status history</SectionLabel>
                <Stack spacing={1}>
                  {job.history.map((h) => (
                    <Stack key={h.id} direction="row" spacing={1.2} alignItems="flex-start">
                      <Chip size="small" color={jobColor(h.toStatus)} label={pretty(h.toStatus)} sx={{ mt: 0.2 }} />
                      <Box sx={{ minWidth: 0 }}>
                        {h.reason && <Typography variant="body2">{h.reason}</Typography>}
                        <Typography variant="caption" color="text.secondary">{new Date(h.createdAt).toLocaleString()}</Typography>
                      </Box>
                    </Stack>
                  ))}
                </Stack>
              </>
            )}

            <Divider sx={{ my: 2 }} />
            <OperationalThread entityType="WORKSHOP_JOB" entityId={job.id} companyId={job.companyId} sourceModule="WORKSHOP" title="Workshop conversation & cross-team action" />
          </DialogContent>
          <DialogActions><Button onClick={() => { setJob(null); setReleaseCheck(null); }}>Close</Button></DialogActions>
        </>)}
      </Dialog>
    </Deck>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Autocomplete, Box, Button, Card, CardContent, Chip, DialogContent, Grid, MenuItem, Stack, Tab, Tabs, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import SchoolIcon from '@mui/icons-material/SchoolOutlined';
import FireExtinguisherIcon from '@mui/icons-material/FireExtinguisherOutlined';
import { api } from '../../api/client.js';
import { EmptyState } from '../../components/common/ui.jsx';
import { Deck, Hero, Stat, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { SheqFormDialog } from './_ui.jsx';

const PPE = ['HELMET', 'REFLECTIVE_VEST', 'SAFETY_BOOTS', 'GLOVES', 'EYE_PROTECTION', 'HEARING_PROTECTION', 'RESPIRATOR', 'COVERALLS', 'FALL_PROTECTION', 'RAIN_GEAR', 'OTHER'];
const EMG = ['FIRE_EXTINGUISHER', 'FIRST_AID_KIT', 'SPILL_KIT', 'FIRE_HOSE', 'SMOKE_DETECTOR', 'ALARM', 'EMERGENCY_LIGHT', 'EYE_WASH', 'SAFETY_SHOWER', 'DEFIBRILLATOR', 'OTHER'];

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
};

function chipSx(color) {
  if (!color || color === 'default') {
    return { borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette.text.primary, 0.08), color: 'text.secondary' };
  }
  return { borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette[color].main, 0.15), color: `${color}.main` };
}

const btnSx = { borderRadius: 2, textTransform: 'none', fontWeight: 700 };
const headSx = { '& th': { fontWeight: 800, color: 'text.secondary', borderColor: (t) => alpha(t.palette.divider, 0.6) } };
const rowSx = { '& td': { borderColor: (t) => alpha(t.palette.divider, 0.5) } };

export default function SheqAssurance() {
  const { toast } = useToast();
  const [tab, setTab] = useState(0);
  const [ppe, setPpe] = useState([]);
  const [ppeIssues, setPpeIssues] = useState([]);
  const [matrix, setMatrix] = useState([]);
  const [summary, setSummary] = useState({});
  const [courses, setCourses] = useState([]);
  const [equipment, setEquipment] = useState([]);
  const [open, setOpen] = useState(false);
  const [issue, setIssue] = useState(null);
  const [assignCourse, setAssignCourse] = useState(null);
  const [assignSession, setAssignSession] = useState({ sessionAt: '', dueAt: '', sessionLocation: '' });
  const [assignEmployeeIds, setAssignEmployeeIds] = useState([]);
  const [assignDriverIds, setAssignDriverIds] = useState([]);
  const [assignTrainerName, setAssignTrainerName] = useState('');
  const [assignTrainerUserIds, setAssignTrainerUserIds] = useState([]);
  const [trainingRecord, setTrainingRecord] = useState(null);
  const [trainingForm, setTrainingForm] = useState({});
  const [trainingFile, setTrainingFile] = useState(null);
  const [trainingPeople, setTrainingPeople] = useState({ employees: [], drivers: [] });
  const [adHocOpen, setAdHocOpen] = useState(false);
  const [adHocForm, setAdHocForm] = useState({ trainingName: '', trainerName: '', trainerUserIds: [], employeeIds: [], driverIds: [], completedAt: '', expiryDate: '', status: 'PENDING', sessionAt: '', dueAt: '', sessionLocation: '' });
  const [adHocFile, setAdHocFile] = useState(null);
  const [form, setForm] = useState({});

  const load = useCallback(async () => {
    const [a, b, c, d, e, f] = await Promise.all([
      api.get('/sheq/ppe-stock').catch(() => ({ data: { data: [] } })),
      api.get('/sheq/training-matrix').catch(() => ({ data: { data: [], summary: {} } })),
      api.get('/sheq/training-courses').catch(() => ({ data: { data: [] } })),
      api.get('/sheq/emergency-equipment').catch(() => ({ data: { data: [] } })),
      api.get('/sheq/training-people').catch(() => ({ data: { data: { employees: [], drivers: [] } } })),
      api.get('/sheq/ppe-issues').catch(() => ({ data: { data: [] } })),
    ]);
    setPpe(a.data.data || []); setMatrix(b.data.data || []); setSummary(b.data.summary || {}); setCourses(c.data.data || []); setEquipment(d.data.data || []); setTrainingPeople(e.data.data || { employees: [], drivers: [] }); setPpeIssues(f.data.data || []);
  }, []);
  useEffect(() => { load(); }, [load]);

  const stats = useMemo(() => ({
    low: ppe.filter((x) => x.lowStock).length,
    expired: summary.expired || 0,
    overdue: summary.overdue || 0,
    pending: summary.pending || 0,
    emg: equipment.filter((x) => x.overdue || ['DEFECTIVE', 'OUT_OF_SERVICE', 'EXPIRED'].includes(x.status)).length,
  }), [ppe, summary, equipment]);

  const save = async () => {
    try {
      if (tab === 0) await api.post('/sheq/ppe-stock', form, { _silent: true });
      else if (tab === 1) await api.post('/sheq/training-courses', form, { _silent: true });
      else await api.post('/sheq/emergency-equipment', form, { _silent: true });
      toast.success('Saved'); setOpen(false); setForm({}); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not save'); }
  };
  const issuePpe = async () => {
    if (!form.employeeId && !form.driverId) { toast.error('Select an employee or driver'); return; }
    try { await api.post(`/sheq/ppe-stock/${issue.id}/issue`, form, { _silent: true }); toast.success('PPE issued and stock updated'); setIssue(null); setForm({}); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not issue PPE'); }
  };
  const saveAdHocTraining = async () => {
    if (!adHocForm.trainingName.trim() || (!adHocForm.employeeIds.length && !adHocForm.driverIds.length)) return;
    try {
      let evidenceKey;
      if (adHocFile) {
        const fd = new FormData(); fd.append('file', adHocFile);
        const upload = await api.post('/sheq/uploads', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
        evidenceKey = upload.data.data.key;
      }
      const selectedTrainerNames = trainingPeople.employees.filter((p) => adHocForm.trainerUserIds.includes(p.userId)).map((p) => p.name);
      const trainerName = [...selectedTrainerNames, adHocForm.trainerName.trim()].filter(Boolean).join(', ');
      await api.post('/sheq/training/bulk', { ...adHocForm, trainerName, evidenceKey, sessionAt: adHocForm.sessionAt ? new Date(adHocForm.sessionAt).toISOString() : null, dueAt: adHocForm.dueAt ? new Date(adHocForm.dueAt).toISOString() : null, sessionLocation: adHocForm.sessionLocation.trim() || null }, { _silent: true });
      toast.success(`Ad hoc training assigned to ${adHocForm.employeeIds.length + adHocForm.driverIds.length} people`);
      setAdHocOpen(false); setAdHocFile(null); setAdHocForm({ trainingName: '', trainerName: '', trainerUserIds: [], employeeIds: [], driverIds: [], completedAt: '', expiryDate: '', status: 'PENDING', sessionAt: '', dueAt: '', sessionLocation: '' }); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not add training'); }
  };
  const submitAssignCourse = async () => {
    if (!assignCourse || (!assignEmployeeIds.length && !assignDriverIds.length)) return;
    const selectedTrainerNames = trainingPeople.employees.filter((p) => assignTrainerUserIds.includes(p.userId)).map((p) => p.name);
    const trainerName = [...selectedTrainerNames, assignTrainerName.trim()].filter(Boolean).join(', ');
    const session = { sessionAt: assignSession.sessionAt ? new Date(assignSession.sessionAt).toISOString() : null, dueAt: assignSession.dueAt ? new Date(assignSession.dueAt).toISOString() : null, sessionLocation: assignSession.sessionLocation.trim() || null };
    try { await api.post(`/sheq/training-courses/${assignCourse.id}/assign`, { employeeIds: assignEmployeeIds, driverIds: assignDriverIds, trainerUserIds: assignTrainerUserIds, trainerName, ...session }, { _silent: true }); toast.success(`Training assigned to ${assignEmployeeIds.length + assignDriverIds.length} people; trainees and trainers were notified${session.sessionAt ? ' and will be reminded the day before' : ''}`); setAssignCourse(null); setAssignEmployeeIds([]); setAssignDriverIds([]); setAssignTrainerName(''); setAssignTrainerUserIds([]); setAssignSession({ sessionAt: '', dueAt: '', sessionLocation: '' }); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not assign'); }
  };
  const openTrainingRecord = (record) => {
    setTrainingRecord(record);
    setTrainingFile(null);
    setTrainingForm({ completedAt: record.completedAt ? String(record.completedAt).slice(0, 10) : '', dueAt: (record.dueAt || record.sessionAt) ? String(record.dueAt || record.sessionAt).slice(0, 10) : '', expiryDate: record.expiryDate ? String(record.expiryDate).slice(0, 10) : '', score: record.score ?? '', competencyLevel: record.competencyLevel || '', trainerName: record.trainerName || '', evidenceKey: record.evidenceKey || '' });
  };
  const saveTrainingRecord = async () => {
    if (!trainingRecord) return;
    try {
      let evidenceKey = trainingForm.evidenceKey;
      if (trainingFile) {
        const fd = new FormData(); fd.append('file', trainingFile);
        const uploaded = await api.post('/sheq/uploads', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
        evidenceKey = uploaded.data.data.key;
      }
      await api.patch(`/sheq/training-records/${trainingRecord.id}`, { ...trainingForm, dueAt: trainingForm.dueAt || null, score: trainingForm.score === '' ? null : Number(trainingForm.score), evidenceKey }, { _silent: true });
      toast.success('Training record updated'); setTrainingRecord(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update training record'); }
  };
  const recognizeTraining = async (record) => {
    try { await api.post(`/sheq/training-records/${record.id}/recognize`, {}, { _silent: true }); toast.success('Thank-you recognition sent'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not recognize attendee'); }
  };
  const inspect = async (r) => {
    try { await api.patch(`/sheq/emergency-equipment/${r.id}/inspect`, { status: 'SERVICEABLE', nextInspectionAt: new Date(Date.now() + 30 * 864e5).toISOString() }, { _silent: true }); toast.success('Inspection recorded'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };

  const addLabel = tab === 0 ? 'PPE Stock' : tab === 1 ? 'Course' : 'Emergency Equipment';

  const pressure = stats.low + stats.expired + stats.overdue + stats.pending + stats.emg;
  const quiet = pressure === 0;

  return (
    <Deck label="Assurance">
      <Hero
        kicker="SHEQ"
        title="Assurance"
        lede="PPE, training, and emergency equipment."
        status={<StatusPill label={quiet ? 'All clear' : 'Needs a look'} tone={quiet ? 'success' : 'warning'} pulse={!quiet} />}
        onRefresh={load}
        refreshLabel="Refresh assurance"
        actions={(
          <>
          {tab === 0 && (
            // PPE held in Stores: a PPE requisition for a person; issuing it is recorded in the PPE issues below.
            <Button size="small" variant="outlined" href="/stores/requisitions?new=ppe" sx={{ borderRadius: 999, textTransform: "none", fontWeight: 700, height: 32, mr: 1 }}>Request PPE from Stores</Button>
          )}
          {tab !== 0 && <Button
            size="small"
            variant="contained"
            disableElevation
            startIcon={<AddIcon sx={{ fontSize: 16 }} />}
            onClick={() => { setForm(tab === 0 ? { ppeType: 'HELMET', quantityOnHand: 0, reorderLevel: 5 } : tab === 1 ? { name: '', category: 'SAFETY', validityMonths: 12, mandatoryForDrivers: false } : { type: 'FIRE_EXTINGUISHER', status: 'SERVICEABLE' }); setOpen(true); }}
            sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 }}
          >
            Add {addLabel}
          </Button>}
          </>
        )}
      />

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 1.5 }}>
        <Stat icon={Inventory2Icon} tone={stats.low ? 'warning' : 'info'} label="PPE low stock" value={stats.low} />
        <Stat icon={SchoolIcon} tone={stats.expired ? 'error' : 'info'} label="Training expired" value={stats.expired} />
        <Stat icon={SchoolIcon} tone={stats.overdue ? 'error' : 'info'} label="Training overdue" value={stats.overdue} />
        <Stat icon={SchoolIcon} tone={stats.pending ? 'warning' : 'info'} label="Training pending" value={stats.pending} />
        <Stat icon={FireExtinguisherIcon} tone={stats.emg ? 'error' : 'info'} label="Equipment attention" value={stats.emg} />
      </Box>

      <Card sx={{ ...softCard, mb: 2.5, overflow: 'hidden' }}>
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" sx={{ px: 1, '& .MuiTab-root': { textTransform: 'none', fontWeight: 700, minHeight: 52 }, '& .MuiTabs-indicator': { height: 3, borderRadius: 3 } }}>
          <Tab label="PPE Stock & Issue" />
          <Tab label="Competency & Training" />
          <Tab label="Emergency Equipment" />
        </Tabs>
      </Card>

      {tab === 0 && (
        <Stack spacing={2}>
        <Card sx={{ ...softCard, overflow: 'hidden' }}>
          <Alert severity="info" sx={{ m: 1.5, borderRadius: 3 }}>PPE stock is kept in Stores, so there is one balance. Receive PPE in Stores & Procurement; issue it from here (a Stores PPE requisition for the person), and the issue is recorded below.</Alert>
          {!ppe.length ? <EmptyState title="No PPE items in Stores yet" /> : (
            <Box sx={{ overflowX: 'auto' }}><Table size="small">
              <TableHead><TableRow sx={headSx}><TableCell>Item</TableCell><TableCell>Type / Size</TableCell><TableCell>On Hand</TableCell><TableCell>Reorder</TableCell><TableCell>Store / Batch</TableCell><TableCell>Expiry</TableCell><TableCell>Status</TableCell><TableCell align="right">Action</TableCell></TableRow></TableHead>
              <TableBody>{ppe.map((r) => (
                <TableRow key={r.id} hover sx={rowSx}>
                  <TableCell><Typography variant="body2" fontWeight={800}>{r.itemCode}</Typography><Typography variant="caption" display="block" color="text.secondary">{r.itemName}</Typography></TableCell>
                  <TableCell>{r.source === 'STORES' ? 'Stores item' : `${pretty(r.ppeType)}${r.sizeCode ? ` · ${r.sizeCode}` : ''}`}</TableCell>
                  <TableCell><b>{r.quantityOnHand}</b> {r.unitOfIssue}</TableCell>
                  <TableCell>{r.reorderLevel}</TableCell>
                  <TableCell>{r.source === 'STORES'
                    ? (r.warehouses?.length ? r.warehouses.map((w) => `${w.name}: ${w.free}`).join(' · ') : '—')
                    : r.storageLocation || '—'}<Typography variant="caption" display="block" color="text.secondary">{r.source === 'STORES' ? (r.reserved ? `${r.reserved} reserved for requisitions` : '') : r.batchRef || ''}</Typography></TableCell>
                  <TableCell>{r.expiryDate ? new Date(r.expiryDate).toLocaleDateString() : '—'}</TableCell>
                  <TableCell>
                    <Chip size="small" label={r.lowStock ? 'Reorder' : 'Available'} sx={chipSx(r.lowStock ? 'warning' : 'success')} />
                    {r.heldOutsideStores && <Chip size="small" label="Held outside Stores" sx={{ ...chipSx('warning'), ml: 0.5 }} />}
                  </TableCell>
                  <TableCell align="right">{r.source === 'STORES'
                    ? <Button size="small" disabled={!r.quantityOnHand} href={`/stores/requisitions?new=ppe&item=${r.itemId}`} sx={btnSx}>Issue</Button>
                    : <Button size="small" disabled={!r.quantityOnHand} onClick={() => { setIssue(r); setForm({ quantity: 1, employeeId: '', driverId: '', issuedFor: '' }); }} sx={btnSx}>Issue</Button>}</TableCell>
                </TableRow>
              ))}</TableBody>
            </Table></Box>
          )}
        </Card>
        <Card sx={{ ...softCard, overflow: 'hidden' }}>
          <CardContent sx={{ pb: 1 }}><Typography fontWeight={900}>PPE Issue History</Typography><Typography variant="caption" color="text.secondary">Stock issues and existing issue-register records.</Typography></CardContent>
          {!ppeIssues.length ? <Box sx={{ px: 2, pb: 2 }}><EmptyState title="No PPE issues recorded" /></Box> : <Box sx={{ overflowX: 'auto' }}><Table size="small">
            <TableHead><TableRow sx={headSx}><TableCell>Issued</TableCell><TableCell>Person</TableCell><TableCell>Item</TableCell><TableCell>Qty</TableCell><TableCell>Size</TableCell><TableCell>Reason</TableCell><TableCell>Replacement due</TableCell></TableRow></TableHead>
            <TableBody>{ppeIssues.map((r) => <TableRow key={r.id} hover sx={rowSx}><TableCell>{new Date(r.issuedAt).toLocaleDateString()}</TableCell><TableCell><Typography variant="body2" fontWeight={700}>{r.personName}</Typography><Typography variant="caption" color="text.secondary">{r.employeeNo || ''}</Typography></TableCell><TableCell>{pretty(r.ppeType)}</TableCell><TableCell>{r.quantity}</TableCell><TableCell>{r.size || '—'}</TableCell><TableCell>{r.issuedFor || '—'}</TableCell><TableCell>{r.replacementDue ? new Date(r.replacementDue).toLocaleDateString() : '—'}</TableCell></TableRow>)}</TableBody>
          </Table></Box>}
        </Card>
        </Stack>
      )}

      {tab === 1 && (
        <Grid container spacing={2}>
          <Grid item xs={12} md={4}>
            <Card sx={{ ...softCard, height: '100%' }}>
              <CardContent sx={{ p: 2 }}>
                <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1}><Typography fontWeight={900}>Course Catalogue</Typography><Button size="small" onClick={() => { setAdHocForm({ trainingName: '', trainerName: '', trainerUserIds: [], employeeIds: [], driverIds: [], completedAt: '', expiryDate: '', status: 'PENDING', sessionAt: '', dueAt: '', sessionLocation: '' }); setAdHocFile(null); setAdHocOpen(true); }} sx={btnSx}>Add ad hoc training</Button></Stack>
                <Stack spacing={1} sx={{ mt: 1.25 }}>{courses.map((c) => (
                  <Box key={c.id} sx={{ p: 1.4, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), bgcolor: (t) => alpha(t.palette.text.primary, 0.02), transition: '.2s ease', '&:hover': { borderColor: 'primary.main' } }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={800}>{c.courseCode} · {c.name}</Typography>
                        <Typography variant="caption" color="text.secondary">{c.validityMonths ? `${c.validityMonths} months validity` : 'No expiry'}{c.mandatoryForDrivers ? ' · Mandatory for drivers' : ''}{c.provider ? ` · Trainers: ${c.provider}` : ''}</Typography>
                      </Box>
                      <Button size="small" onClick={() => { setAssignCourse(c); setAssignEmployeeIds([]); setAssignDriverIds([]); setAssignTrainerName(c.provider || ''); setAssignTrainerUserIds([]); setAssignSession({ sessionAt: '', dueAt: '', sessionLocation: '' }); }} sx={btnSx}>Assign</Button>
                    </Stack>
                  </Box>
                ))}</Stack>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={8}>
            <Card sx={{ ...softCard, overflow: 'hidden' }}>
              {!matrix.length ? <EmptyState title="No training assignments" /> : (
                <Box sx={{ overflowX: 'auto' }}><Table size="small">
                  <TableHead><TableRow sx={headSx}><TableCell>Person</TableCell><TableCell>Training</TableCell><TableCell>Trainer(s)</TableCell><TableCell>Due</TableCell><TableCell>Completed</TableCell><TableCell>Expiry</TableCell><TableCell>Score / Level</TableCell><TableCell>Status</TableCell><TableCell>Evidence / Action</TableCell></TableRow></TableHead>
                  <TableBody>{matrix.map((r) => (
                    <TableRow key={r.id} hover sx={rowSx}>
                      <TableCell><Typography variant="body2" fontWeight={800}>{r.personName || r.employeeId || r.driverId || '—'}</Typography><Typography variant="caption" display="block" color="text.secondary">{r.employeeNo || ''}</Typography></TableCell>
                      <TableCell>{r.trainingName}</TableCell>
                      <TableCell>{r.trainerName || '—'}</TableCell>
                      <TableCell>{(r.dueAt || r.sessionAt) ? new Date(r.dueAt || r.sessionAt).toLocaleDateString() : '—'}</TableCell>
                      <TableCell>{r.completedAt ? new Date(r.completedAt).toLocaleDateString() : '—'}</TableCell>
                      <TableCell>{r.expiryDate ? new Date(r.expiryDate).toLocaleDateString() : '—'}</TableCell>
                      <TableCell>{r.score != null ? `${r.score}%` : r.competencyLevel || '—'}</TableCell>
                      <TableCell><Chip size="small" label={r.currentStatus} sx={chipSx(['EXPIRED', 'OVERDUE'].includes(r.currentStatus) ? 'error' : r.currentStatus === 'EXPIRING' ? 'warning' : r.currentStatus === 'VALID' ? 'success' : 'info')} /></TableCell>
                      <TableCell><Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap">{r.evidenceKey && <Button size="small" component="a" href={r.evidenceKey} target="_blank">Evidence</Button>}<Button size="small" onClick={() => openTrainingRecord(r)}>Record result</Button>{r.currentStatus === 'VALID' && !r.recognitionSentAt && <Button size="small" color="secondary" onClick={() => recognizeTraining(r)}>Thank attendee</Button>}{r.recognitionSentAt && <Chip size="small" color="success" label="Recognized" />}</Stack></TableCell>
                    </TableRow>
                  ))}</TableBody>
                </Table></Box>
              )}
            </Card>
          </Grid>
        </Grid>
      )}

      {tab === 2 && (
        <Card sx={{ ...softCard, overflow: 'hidden' }}>
          {!equipment.length ? <EmptyState title="No emergency equipment registered" /> : (
            <Box sx={{ overflowX: 'auto' }}><Table size="small">
              <TableHead><TableRow sx={headSx}><TableCell>Equipment</TableCell><TableCell>Type</TableCell><TableCell>Location</TableCell><TableCell>Serial</TableCell><TableCell>Last Inspected</TableCell><TableCell>Next Inspection</TableCell><TableCell>Status</TableCell><TableCell align="right">Action</TableCell></TableRow></TableHead>
              <TableBody>{equipment.map((r) => (
                <TableRow key={r.id} hover sx={rowSx}>
                  <TableCell><Typography variant="body2" fontWeight={800}>{r.equipmentNumber}</Typography><Typography variant="caption" display="block" color="text.secondary">{r.description || ''}</Typography></TableCell>
                  <TableCell>{pretty(r.type)}</TableCell>
                  <TableCell>{r.location || '—'}</TableCell>
                  <TableCell>{r.serialNumber || '—'}</TableCell>
                  <TableCell>{r.lastInspectedAt ? new Date(r.lastInspectedAt).toLocaleDateString() : '—'}</TableCell>
                  <TableCell><Typography variant="body2" color={r.overdue ? 'error.main' : 'inherit'} fontWeight={r.overdue ? 700 : 400}>{r.nextInspectionAt ? new Date(r.nextInspectionAt).toLocaleDateString() : '—'}</Typography></TableCell>
                  <TableCell><Chip size="small" label={r.overdue ? 'Inspection overdue' : pretty(r.status)} sx={chipSx(r.status === 'SERVICEABLE' && !r.overdue ? 'success' : 'warning')} /></TableCell>
                  <TableCell align="right"><Button size="small" onClick={() => inspect(r)} sx={btnSx}>Inspect</Button></TableCell>
                </TableRow>
              ))}</TableBody>
            </Table></Box>
          )}
        </Card>
      )}

      {/* Add dialog */}
      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Add {tab === 0 ? 'PPE Stock Item' : tab === 1 ? 'Training Course' : 'Emergency Equipment'}</DialogTitle>
        <DialogContent dividers><Stack spacing={2}>
          {tab === 0 ? <>
            <TextField select label="PPE type" value={form.ppeType || 'HELMET'} onChange={(e) => setForm({ ...form, ppeType: e.target.value })}>{PPE.map((v) => <MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}</TextField>
            <TextField label="Item name" value={form.itemName || ''} onChange={(e) => setForm({ ...form, itemName: e.target.value })} />
            <TextField label="Item code (optional)" value={form.itemCode || ''} onChange={(e) => setForm({ ...form, itemCode: e.target.value })} />
            <Grid container spacing={2}>
              <Grid item xs={6}><TextField fullWidth type="number" label="Quantity on hand" value={form.quantityOnHand ?? 0} onChange={(e) => setForm({ ...form, quantityOnHand: e.target.value })} /></Grid>
              <Grid item xs={6}><TextField fullWidth type="number" label="Reorder level" value={form.reorderLevel ?? 5} onChange={(e) => setForm({ ...form, reorderLevel: e.target.value })} /></Grid>
            </Grid>
            <TextField label="Size" value={form.sizeCode || ''} onChange={(e) => setForm({ ...form, sizeCode: e.target.value })} />
            <TextField label="Storage location" value={form.storageLocation || ''} onChange={(e) => setForm({ ...form, storageLocation: e.target.value })} />
          </> : tab === 1 ? <>
            <TextField label="Course name" value={form.name || ''} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <TextField label="Course code (optional)" value={form.courseCode || ''} onChange={(e) => setForm({ ...form, courseCode: e.target.value })} />
            <TextField label="Category" value={form.category || ''} onChange={(e) => setForm({ ...form, category: e.target.value })} />
            <TextField type="number" label="Validity months" value={form.validityMonths || ''} onChange={(e) => setForm({ ...form, validityMonths: e.target.value })} />
            <TextField type="number" label="Pass mark %" value={form.passMark || ''} onChange={(e) => setForm({ ...form, passMark: e.target.value })} />
            <TextField label="Provider / trainer(s)" value={form.provider || ''} onChange={(e) => setForm({ ...form, provider: e.target.value })} helperText="Enter one or more trainers or the training provider." />
          </> : <>
            <TextField select label="Equipment type" value={form.type || 'FIRE_EXTINGUISHER'} onChange={(e) => setForm({ ...form, type: e.target.value })}>{EMG.map((v) => <MenuItem key={v} value={v}>{pretty(v)}</MenuItem>)}</TextField>
            <TextField label="Equipment number (optional)" value={form.equipmentNumber || ''} onChange={(e) => setForm({ ...form, equipmentNumber: e.target.value })} />
            <TextField label="Description" value={form.description || ''} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            <TextField label="Location" value={form.location || ''} onChange={(e) => setForm({ ...form, location: e.target.value })} />
            <TextField label="Serial number" value={form.serialNumber || ''} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} />
            <TextField type="date" InputLabelProps={{ shrink: true }} label="Next inspection" value={form.nextInspectionAt || ''} onChange={(e) => setForm({ ...form, nextInspectionAt: e.target.value })} />
            <TextField type="date" InputLabelProps={{ shrink: true }} label="Expiry date" value={form.expiryDate || ''} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} />
          </>}
        </Stack></DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}><Button onClick={() => setOpen(false)} sx={btnSx}>Cancel</Button><Button variant="contained" disableElevation onClick={save} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>Save</Button></DialogActions>
      </Dialog>

      {/* Issue PPE dialog */}
      <Dialog open={!!issue} onClose={() => setIssue(null)} fullWidth maxWidth="xs" PaperProps={{ sx: { borderRadius: 4, backgroundImage: 'none' } }}>
        <DialogTitle sx={{ fontWeight: 900 }}>Issue PPE · {issue?.itemName}</DialogTitle>
        <DialogContent dividers>
          <Alert severity="info" sx={{ mb: 2, borderRadius: 3 }}>Available: {issue?.quantityOnHand || 0} {issue?.unitOfIssue}</Alert>
          <Stack spacing={2}>
            <TextField type="number" label="Quantity" value={form.quantity || 1} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
            <Autocomplete options={trainingPeople.employees} value={trainingPeople.employees.find((p) => p.id === form.employeeId) || null} onChange={(_e, p) => setForm((f) => ({ ...f, employeeId: p?.id || '', driverId: '' }))} getOptionLabel={(p) => p.employeeNo ? `${p.name} (${p.employeeNo})` : p.name} isOptionEqualToValue={(a, b) => a.id === b.id} filterOptions={(opts, { inputValue }) => opts.filter((p) => `${p.name} ${p.employeeNo}`.toLowerCase().includes(inputValue.toLowerCase()))} renderInput={(params) => <TextField {...params} label="Employee" placeholder="Search name or employee ID" />}/>
            <Autocomplete options={trainingPeople.drivers} value={trainingPeople.drivers.find((p) => p.id === form.driverId) || null} onChange={(_e, p) => setForm((f) => ({ ...f, driverId: p?.id || '', employeeId: '' }))} getOptionLabel={(p) => `${p.name}${p.truck ? ` · ${p.truck}` : ''}`} isOptionEqualToValue={(a, b) => a.id === b.id} filterOptions={(opts, { inputValue }) => opts.filter((p) => `${p.name} ${p.truck}`.toLowerCase().includes(inputValue.toLowerCase()))} renderInput={(params) => <TextField {...params} label="Driver" placeholder="Search name or truck number" />}/>
            <TextField label="Issued for / reason" value={form.issuedFor || ''} onChange={(e) => setForm({ ...form, issuedFor: e.target.value })} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}><Button onClick={() => setIssue(null)} sx={btnSx}>Cancel</Button><Button variant="contained" disableElevation onClick={issuePpe} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>Issue PPE</Button></DialogActions>
      </Dialog>

      <SheqFormDialog
        open={!!assignCourse}
        title={`Assign training · ${assignCourse?.name || ''}`}
        warning="Training assignment is recorded on the person's competency matrix."
        onClose={() => { setAssignCourse(null); setAssignEmployeeIds([]); setAssignDriverIds([]); setAssignTrainerName(''); setAssignTrainerUserIds([]); }}
        onSubmit={submitAssignCourse}
        submitLabel="Assign"
        disableSubmit={!assignEmployeeIds.length && !assignDriverIds.length}
      >
        <Stack spacing={1.5}>
          <Autocomplete multiple options={trainingPeople.employees} value={trainingPeople.employees.filter((p) => assignTrainerUserIds.includes(p.userId))} onChange={(_e, users) => setAssignTrainerUserIds(users.map((p) => p.userId))} getOptionLabel={(p) => p.employeeNo ? `${p.name} (${p.employeeNo})` : p.name} isOptionEqualToValue={(a, b) => a.userId === b.userId} filterOptions={(opts, { inputValue }) => opts.filter((p) => `${p.name} ${p.employeeNo}`.toLowerCase().includes(inputValue.toLowerCase()))} renderInput={(params) => <TextField {...params} label="Employee trainer(s)" placeholder="Search name or employee ID" helperText="Selected employee trainers receive a notification when you assign this training." />} />
          <TextField label="External trainer(s) / provider (optional)" value={assignTrainerName} onChange={(e) => setAssignTrainerName(e.target.value)} />
          <Grid container spacing={1.5}>
            <Grid item xs={12} sm={6}><TextField fullWidth type="datetime-local" label="Completion due date (optional)" InputLabelProps={{ shrink: true }} value={assignSession.dueAt} onChange={(e) => setAssignSession((v) => ({ ...v, dueAt: e.target.value }))} helperText="Required assignments become overdue after this time." /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth type="datetime-local" label="Session date & time (optional)" InputLabelProps={{ shrink: true }} value={assignSession.sessionAt} onChange={(e) => setAssignSession((v) => ({ ...v, sessionAt: e.target.value }))} helperText="Everyone is reminded the day before." /></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth label="Session location (optional)" value={assignSession.sessionLocation} onChange={(e) => setAssignSession((v) => ({ ...v, sessionLocation: e.target.value }))} /></Grid>
          </Grid>
          <Autocomplete multiple options={trainingPeople.employees} value={trainingPeople.employees.filter((p) => assignEmployeeIds.includes(p.id))}
            onChange={(_e, people) => setAssignEmployeeIds(people.map((p) => p.id))}
            getOptionLabel={(p) => p.employeeNo ? `${p.name} (${p.employeeNo})` : p.name} isOptionEqualToValue={(a, b) => a.id === b.id}
            filterOptions={(options, { inputValue }) => options.filter((p) => `${p.name} ${p.employeeNo}`.toLowerCase().includes(inputValue.toLowerCase()))}
            renderOption={(props, p) => <li {...props} key={p.id}><Stack><Typography variant="body2" fontWeight={700}>{p.name}</Typography><Typography variant="caption" color="text.secondary">Employee ID: {p.employeeNo || '—'}</Typography></Stack></li>}
            renderInput={(params) => <TextField {...params} label="Employees" placeholder="Search name or employee ID" />}
          />
          <Autocomplete multiple options={trainingPeople.drivers} value={trainingPeople.drivers.filter((p) => assignDriverIds.includes(p.id))}
            onChange={(_e, people) => setAssignDriverIds(people.map((p) => p.id))}
            getOptionLabel={(p) => `${p.name}${p.truck ? ` · ${p.truck}` : ''}`} isOptionEqualToValue={(a, b) => a.id === b.id}
            filterOptions={(options, { inputValue }) => options.filter((p) => `${p.name} ${p.truck}`.toLowerCase().includes(inputValue.toLowerCase()))}
            renderOption={(props, p) => <li {...props} key={p.id}><Stack><Typography variant="body2" fontWeight={700}>{p.name}</Typography><Typography variant="caption" color="text.secondary">{p.truck ? `Truck ${p.truck}` : 'No truck assigned'}</Typography></Stack></li>}
            renderInput={(params) => <TextField {...params} label="Drivers" placeholder="Search driver name or truck number" />}
          />
          <Typography variant="caption" color="text.secondary">Select any mix of employees and drivers. Completion, assessment and evidence can be added from the competency matrix.</Typography>
        </Stack>
      </SheqFormDialog>
      <Dialog open={!!trainingRecord} onClose={() => setTrainingRecord(null)} fullWidth maxWidth="sm">
        <DialogTitle>Training record · {trainingRecord?.trainingName}</DialogTitle>
        <DialogContent dividers><Stack spacing={1.5} sx={{ pt: 0.5 }}>
          <TextField label="Speaker / trainer(s)" value={trainingForm.trainerName || ''} onChange={(e) => setTrainingForm((f) => ({ ...f, trainerName: e.target.value }))} />
          <TextField type="date" label="Completion due date" InputLabelProps={{ shrink: true }} value={trainingForm.dueAt || ''} onChange={(e) => setTrainingForm((f) => ({ ...f, dueAt: e.target.value }))} />
          <TextField type="date" label="Completed on" InputLabelProps={{ shrink: true }} value={trainingForm.completedAt || ''} onChange={(e) => setTrainingForm((f) => ({ ...f, completedAt: e.target.value }))} />
          <TextField type="date" label="Expiry date (optional; auto-calculated from course validity if blank)" InputLabelProps={{ shrink: true }} value={trainingForm.expiryDate || ''} onChange={(e) => setTrainingForm((f) => ({ ...f, expiryDate: e.target.value }))} />
          <TextField type="number" label="Assessment score (%)" value={trainingForm.score ?? ''} onChange={(e) => setTrainingForm((f) => ({ ...f, score: e.target.value }))} />
          <TextField label="Competency level" value={trainingForm.competencyLevel || ''} onChange={(e) => setTrainingForm((f) => ({ ...f, competencyLevel: e.target.value }))} />
          <Button component="label" variant="outlined">{trainingFile?.name || (trainingForm.evidenceKey ? 'Replace evidence file' : 'Upload certificate / evidence')}<input hidden type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xlsx,.csv" onChange={(e) => setTrainingFile(e.target.files?.[0] || null)} /></Button>
        </Stack></DialogContent>
        <DialogActions><Button onClick={() => setTrainingRecord(null)}>Cancel</Button><Button variant="contained" onClick={saveTrainingRecord}>Save record</Button></DialogActions>
      </Dialog>
      <Dialog open={adHocOpen} onClose={() => setAdHocOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Add ad hoc training</DialogTitle>
        <DialogContent dividers><Stack spacing={1.5} sx={{ pt: 0.5 }}>
          <TextField label="Training name" value={adHocForm.trainingName} onChange={(e) => setAdHocForm((f) => ({ ...f, trainingName: e.target.value }))} />
          <Autocomplete multiple options={trainingPeople.employees} value={trainingPeople.employees.filter((p) => adHocForm.trainerUserIds.includes(p.userId))} onChange={(_e, users) => setAdHocForm((f) => ({ ...f, trainerUserIds: users.map((p) => p.userId) }))} getOptionLabel={(p) => p.employeeNo ? `${p.name} (${p.employeeNo})` : p.name} isOptionEqualToValue={(a, b) => a.userId === b.userId} filterOptions={(opts, { inputValue }) => opts.filter((p) => `${p.name} ${p.employeeNo}`.toLowerCase().includes(inputValue.toLowerCase()))} renderInput={(params) => <TextField {...params} label="Employee trainer(s)" placeholder="Search name or employee ID" helperText="Selected employee trainers receive a notification when you assign this training." />} />
          <TextField label="External trainer(s) (optional)" value={adHocForm.trainerName} onChange={(e) => setAdHocForm((f) => ({ ...f, trainerName: e.target.value }))} />
          <Autocomplete multiple options={trainingPeople.employees} value={trainingPeople.employees.filter((p) => adHocForm.employeeIds.includes(p.id))} onChange={(_e, people) => setAdHocForm((f) => ({ ...f, employeeIds: people.map((p) => p.id) }))} getOptionLabel={(p) => p.employeeNo ? `${p.name} (${p.employeeNo})` : p.name} isOptionEqualToValue={(a, b) => a.id === b.id} filterOptions={(opts, { inputValue }) => opts.filter((p) => `${p.name} ${p.employeeNo}`.toLowerCase().includes(inputValue.toLowerCase()))} renderInput={(params) => <TextField {...params} label="Employees" placeholder="Search name or employee ID" />} />
          <Autocomplete multiple options={trainingPeople.drivers} value={trainingPeople.drivers.filter((p) => adHocForm.driverIds.includes(p.id))} onChange={(_e, people) => setAdHocForm((f) => ({ ...f, driverIds: people.map((p) => p.id) }))} getOptionLabel={(p) => `${p.name}${p.truck ? ` · ${p.truck}` : ''}`} isOptionEqualToValue={(a, b) => a.id === b.id} filterOptions={(opts, { inputValue }) => opts.filter((p) => `${p.name} ${p.truck}`.toLowerCase().includes(inputValue.toLowerCase()))} renderInput={(params) => <TextField {...params} label="Drivers" placeholder="Search driver name or truck number" />} />
          {!adHocForm.completedAt && (
            <Grid container spacing={1.5}>
              <Grid item xs={12} sm={6}><TextField fullWidth type="datetime-local" label="Completion due date (optional)" InputLabelProps={{ shrink: true }} value={adHocForm.dueAt} onChange={(e) => setAdHocForm((f) => ({ ...f, dueAt: e.target.value }))} helperText="Required assignments become overdue after this time." /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth type="datetime-local" label="Session date & time (optional)" InputLabelProps={{ shrink: true }} value={adHocForm.sessionAt} onChange={(e) => setAdHocForm((f) => ({ ...f, sessionAt: e.target.value }))} helperText="Everyone is reminded the day before." /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth label="Session location (optional)" value={adHocForm.sessionLocation} onChange={(e) => setAdHocForm((f) => ({ ...f, sessionLocation: e.target.value }))} /></Grid>
            </Grid>
          )}
          <Grid container spacing={1.5}><Grid item xs={6}><TextField fullWidth type="date" label="Completed on" InputLabelProps={{ shrink: true }} value={adHocForm.completedAt} onChange={(e) => setAdHocForm((f) => ({ ...f, completedAt: e.target.value, status: e.target.value ? 'COMPLETED' : 'PENDING' }))} /></Grid><Grid item xs={6}><TextField fullWidth type="date" label="Expiry date" InputLabelProps={{ shrink: true }} value={adHocForm.expiryDate} onChange={(e) => setAdHocForm((f) => ({ ...f, expiryDate: e.target.value }))} /></Grid></Grid>
          <Button component="label" variant="outlined">{adHocFile?.name || 'Upload certificate / evidence'}<input hidden type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xlsx,.csv" onChange={(e) => setAdHocFile(e.target.files?.[0] || null)} /></Button>
        </Stack></DialogContent>
        <DialogActions><Button onClick={() => setAdHocOpen(false)}>Cancel</Button><Button variant="contained" disabled={!adHocForm.trainingName.trim() || (!adHocForm.employeeIds.length && !adHocForm.driverIds.length)} onClick={saveAdHocTraining}>Assign training</Button></DialogActions>
      </Dialog>
    </Deck>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, MenuItem, Stack, Tab, Tabs, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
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
  const [matrix, setMatrix] = useState([]);
  const [summary, setSummary] = useState({});
  const [courses, setCourses] = useState([]);
  const [equipment, setEquipment] = useState([]);
  const [open, setOpen] = useState(false);
  const [issue, setIssue] = useState(null);
  const [assignCourse, setAssignCourse] = useState(null);
  const [assignEmployeeId, setAssignEmployeeId] = useState('');
  const [form, setForm] = useState({});

  const load = useCallback(async () => {
    const [a, b, c, d] = await Promise.all([
      api.get('/sheq/ppe-stock').catch(() => ({ data: { data: [] } })),
      api.get('/sheq/training-matrix').catch(() => ({ data: { data: [], summary: {} } })),
      api.get('/sheq/training-courses').catch(() => ({ data: { data: [] } })),
      api.get('/sheq/emergency-equipment').catch(() => ({ data: { data: [] } })),
    ]);
    setPpe(a.data.data || []); setMatrix(b.data.data || []); setSummary(b.data.summary || {}); setCourses(c.data.data || []); setEquipment(d.data.data || []);
  }, []);
  useEffect(() => { load(); }, [load]);

  const stats = useMemo(() => ({
    low: ppe.filter((x) => x.lowStock).length,
    expired: summary.expired || 0,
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
    try { await api.post(`/sheq/ppe-stock/${issue.id}/issue`, form, { _silent: true }); toast.success('PPE issued and stock updated'); setIssue(null); setForm({}); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not issue PPE'); }
  };
  const submitAssignCourse = async () => {
    if (!assignCourse || !assignEmployeeId.trim()) return;
    try { await api.post(`/sheq/training-courses/${assignCourse.id}/assign`, { employeeId: assignEmployeeId.trim() }, { _silent: true }); toast.success('Training assigned'); setAssignCourse(null); setAssignEmployeeId(''); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not assign'); }
  };
  const inspect = async (r) => {
    try { await api.patch(`/sheq/emergency-equipment/${r.id}/inspect`, { status: 'SERVICEABLE', nextInspectionAt: new Date(Date.now() + 30 * 864e5).toISOString() }, { _silent: true }); toast.success('Inspection recorded'); load(); }
    catch (e) { toast.error(e.response?.data?.message || 'Failed'); }
  };

  const addLabel = tab === 0 ? 'PPE Stock' : tab === 1 ? 'Course' : 'Emergency Equipment';

  const pressure = stats.low + stats.expired + stats.pending + stats.emg;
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
          <Button
            size="small"
            variant="contained"
            disableElevation
            startIcon={<AddIcon sx={{ fontSize: 16 }} />}
            onClick={() => { setForm(tab === 0 ? { ppeType: 'HELMET', quantityOnHand: 0, reorderLevel: 5 } : tab === 1 ? { name: '', category: 'SAFETY', validityMonths: 12, mandatoryForDrivers: false } : { type: 'FIRE_EXTINGUISHER', status: 'SERVICEABLE' }); setOpen(true); }}
            sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, height: 32 }}
          >
            Add {addLabel}
          </Button>
        )}
      />

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 1.5 }}>
        <Stat icon={Inventory2Icon} tone={stats.low ? 'warning' : 'info'} label="PPE low stock" value={stats.low} />
        <Stat icon={SchoolIcon} tone={stats.expired ? 'error' : 'info'} label="Training expired" value={stats.expired} />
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
        <Card sx={{ ...softCard, overflow: 'hidden' }}>
          {!ppe.length ? <EmptyState title="No PPE stock configured" /> : (
            <Box sx={{ overflowX: 'auto' }}><Table size="small">
              <TableHead><TableRow sx={headSx}><TableCell>Item</TableCell><TableCell>Type / Size</TableCell><TableCell>On Hand</TableCell><TableCell>Reorder</TableCell><TableCell>Store / Batch</TableCell><TableCell>Expiry</TableCell><TableCell>Status</TableCell><TableCell align="right">Action</TableCell></TableRow></TableHead>
              <TableBody>{ppe.map((r) => (
                <TableRow key={r.id} hover sx={rowSx}>
                  <TableCell><Typography variant="body2" fontWeight={800}>{r.itemCode}</Typography><Typography variant="caption" display="block" color="text.secondary">{r.itemName}</Typography></TableCell>
                  <TableCell>{pretty(r.ppeType)} {r.sizeCode ? `· ${r.sizeCode}` : ''}</TableCell>
                  <TableCell><b>{r.quantityOnHand}</b> {r.unitOfIssue}</TableCell>
                  <TableCell>{r.reorderLevel}</TableCell>
                  <TableCell>{r.storageLocation || '—'}<Typography variant="caption" display="block" color="text.secondary">{r.batchRef || ''}</Typography></TableCell>
                  <TableCell>{r.expiryDate ? new Date(r.expiryDate).toLocaleDateString() : '—'}</TableCell>
                  <TableCell><Chip size="small" label={r.lowStock ? 'Reorder' : 'Available'} sx={chipSx(r.lowStock ? 'warning' : 'success')} /></TableCell>
                  <TableCell align="right"><Button size="small" disabled={!r.quantityOnHand} onClick={() => { setIssue(r); setForm({ quantity: 1, employeeId: '', driverId: '', issuedFor: '' }); }} sx={btnSx}>Issue</Button></TableCell>
                </TableRow>
              ))}</TableBody>
            </Table></Box>
          )}
        </Card>
      )}

      {tab === 1 && (
        <Grid container spacing={2}>
          <Grid item xs={12} md={4}>
            <Card sx={{ ...softCard, height: '100%' }}>
              <CardContent sx={{ p: 2 }}>
                <Typography fontWeight={900}>Course Catalogue</Typography>
                <Stack spacing={1} sx={{ mt: 1.25 }}>{courses.map((c) => (
                  <Box key={c.id} sx={{ p: 1.4, borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7), bgcolor: (t) => alpha(t.palette.text.primary, 0.02), transition: '.2s ease', '&:hover': { borderColor: 'primary.main' } }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={800}>{c.courseCode} · {c.name}</Typography>
                        <Typography variant="caption" color="text.secondary">{c.validityMonths ? `${c.validityMonths} months validity` : 'No expiry'}{c.mandatoryForDrivers ? ' · Mandatory for drivers' : ''}</Typography>
                      </Box>
                      <Button size="small" onClick={() => { setAssignCourse(c); setAssignEmployeeId(''); }} sx={btnSx}>Assign</Button>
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
                  <TableHead><TableRow sx={headSx}><TableCell>Person</TableCell><TableCell>Training</TableCell><TableCell>Completed</TableCell><TableCell>Expiry</TableCell><TableCell>Score / Level</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                  <TableBody>{matrix.map((r) => (
                    <TableRow key={r.id} hover sx={rowSx}>
                      <TableCell><Typography variant="body2" fontWeight={800}>{r.personName || r.employeeId || r.driverId || '—'}</Typography><Typography variant="caption" display="block" color="text.secondary">{r.employeeNo || ''}</Typography></TableCell>
                      <TableCell>{r.trainingName}</TableCell>
                      <TableCell>{r.completedAt ? new Date(r.completedAt).toLocaleDateString() : '—'}</TableCell>
                      <TableCell>{r.expiryDate ? new Date(r.expiryDate).toLocaleDateString() : '—'}</TableCell>
                      <TableCell>{r.score != null ? `${r.score}%` : r.competencyLevel || '—'}</TableCell>
                      <TableCell><Chip size="small" label={r.currentStatus} sx={chipSx(r.currentStatus === 'EXPIRED' ? 'error' : r.currentStatus === 'EXPIRING' ? 'warning' : r.currentStatus === 'VALID' ? 'success' : 'info')} /></TableCell>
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
            <TextField label="Provider" value={form.provider || ''} onChange={(e) => setForm({ ...form, provider: e.target.value })} />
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
            <TextField label="Employee ID" value={form.employeeId || ''} onChange={(e) => setForm({ ...form, employeeId: e.target.value })} />
            <TextField label="Driver ID (use instead of employee if needed)" value={form.driverId || ''} onChange={(e) => setForm({ ...form, driverId: e.target.value })} />
            <TextField label="Issued for / reason" value={form.issuedFor || ''} onChange={(e) => setForm({ ...form, issuedFor: e.target.value })} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}><Button onClick={() => setIssue(null)} sx={btnSx}>Cancel</Button><Button variant="contained" disableElevation onClick={issuePpe} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>Issue PPE</Button></DialogActions>
      </Dialog>

      <SheqFormDialog
        open={!!assignCourse}
        title={`Assign training · ${assignCourse?.name || ''}`}
        warning="Training assignment is recorded on the person's competency matrix."
        onClose={() => { setAssignCourse(null); setAssignEmployeeId(''); }}
        onSubmit={submitAssignCourse}
        submitLabel="Assign"
        disableSubmit={!assignEmployeeId.trim()}
      >
        <TextField label="Employee ID" value={assignEmployeeId} onChange={(e) => setAssignEmployeeId(e.target.value)} placeholder="Enter employee ID" />
      </SheqFormDialog>
    </Deck>
  );
}
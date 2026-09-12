import { useEffect, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Box, Card, CardContent, Grid, Typography, Avatar, Stack, Tabs, Tab, Divider,
  Button, Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem,
  List, ListItem, ListItemText, IconButton, Tooltip, Chip, CircularProgress,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBackOutlined';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { api } from '../../api/client.js';
import { PageHeader, StatusChip } from '../../components/common/ui.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasHrPermission } from '../../utils/hrPermissions.js';

const Field = ({ label, value }) => (
  <Grid item xs={12} sm={6} md={4}>
    <Typography variant="caption" color="text.secondary">{label}</Typography>
    <Typography variant="body2">{value || '—'}</Typography>
  </Grid>
);

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString() : '—');

export default function EmployeeDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();

  const canDocsView = hasHrPermission(user, 'hr.employee.documents.view');
  const canDocsManage = hasHrPermission(user, 'hr.employee.documents.manage');
  const canBankView = hasHrPermission(user, 'hr.employee.bank.view');
  const canBankManage = hasHrPermission(user, 'hr.employee.bank.manage');
  const canDisc = hasHrPermission(user, 'hr.disciplinary.manage');

  const [emp, setEmp] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState(0);
  const [docs, setDocs] = useState([]);
  const [banks, setBanks] = useState([]);
  const [discs, setDiscs] = useState([]);
  const [dialog, setDialog] = useState(null); // 'doc' | 'bank' | 'disc'
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get(`/hr/employees/${id}`);
      setEmp(data.data);
    } catch (e) {
      toast.error('Could not load employee');
      navigate('/hr/employees');
    } finally {
      setLoading(false);
    }
  }, [id, navigate, toast]);
  useEffect(() => { load(); }, [load]);

  const loadTab = useCallback(async () => {
    if (!emp) return;
    try {
      if (tab === 1 && canDocsView) setDocs((await api.get(`/hr/employees/${id}/documents`)).data.data);
      if (tab === 2 && canBankView) setBanks((await api.get(`/hr/employees/${id}/bank-accounts`)).data.data);
      if (tab === 3 && canDisc) setDiscs((await api.get(`/hr/employees/${id}/disciplinary`)).data.data);
    } catch { /* handled globally */ }
  }, [tab, emp, id, canDocsView, canBankView, canDisc]);
  useEffect(() => { loadTab(); }, [loadTab]);

  const submit = async () => {
    setSaving(true);
    try {
      if (dialog === 'doc') { await api.post(`/hr/employees/${id}/documents`, form, { _silent: true }); toast.success('Document added'); }
      if (dialog === 'bank') { await api.post(`/hr/employees/${id}/bank-accounts`, form, { _silent: true }); toast.success('Bank account added'); }
      if (dialog === 'disc') { await api.post(`/hr/employees/${id}/disciplinary`, form, { _silent: true }); toast.success('Record added'); }
      setDialog(null); setForm({}); loadTab();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save');
    } finally { setSaving(false); }
  };

  const removeItem = async (kind, itemId) => {
    try {
      if (kind === 'doc') await api.delete(`/hr/employees/${id}/documents/${itemId}`);
      if (kind === 'bank') await api.delete(`/hr/employees/${id}/bank-accounts/${itemId}`);
      loadTab();
    } catch { /* ignore */ }
  };

  if (loading || !emp) return <Box sx={{ display: 'grid', placeItems: 'center', height: 400 }}><CircularProgress /></Box>;

  const name = [emp.firstName, emp.middleName, emp.lastName].filter(Boolean).join(' ');
  const initials = `${emp.firstName?.[0] || ''}${emp.lastName?.[0] || ''}`.toUpperCase();

  return (
    <Box>
      <PageHeader
        title={name}
        subtitle={`${emp.employeeNo}${emp.position?.title ? ` · ${emp.position.title}` : ''}`}
        action={<Button startIcon={<ArrowBackIcon />} onClick={() => navigate('/hr/employees')}>Back</Button>}
      />

      <Card sx={{ mb: 2 }}>
        <CardContent>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }}>
            <Avatar sx={{ width: 64, height: 64, fontSize: 24 }}>{initials}</Avatar>
            <Box>
              <Typography variant="h6">{name}</Typography>
              <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
                <StatusChip value={emp.status} />
                {emp.company?.name && <Chip size="small" variant="outlined" label={emp.company.name} />}
                {emp._redacted && <Chip size="small" color="warning" variant="outlined" label="Some fields hidden" />}
              </Stack>
            </Box>
          </Stack>
          <Divider sx={{ mb: 2 }} />
          <Tabs value={tab} onChange={(_e, v) => setTab(v)} sx={{ mb: 2 }}>
            <Tab label="Overview" />
            {canDocsView && <Tab label="Documents" />}
            {canBankView && <Tab label="Bank" />}
            {canDisc && <Tab label="Disciplinary" />}
          </Tabs>

          {tab === 0 && (
            <Grid container spacing={2}>
              <Field label="Employee No" value={emp.employeeNo} />
              <Field label="Work email" value={emp.companyEmail} />
              <Field label="Personal email" value={emp.personalEmail} />
              <Field label="Phone" value={emp.personalPhone} />
              <Field label="Department" value={emp.department?.name} />
              <Field label="Branch" value={emp.branch?.name} />
              <Field label="Position" value={emp.position?.title} />
              <Field label="Job grade" value={emp.jobGrade?.name} />
              <Field label="Employment type" value={emp.employmentType?.name} />
              <Field label="Reports to" value={emp.manager ? `${emp.manager.firstName} ${emp.manager.lastName}` : null} />
              <Field label="Start date" value={fmtDate(emp.employmentStartDate)} />
              <Field label="Status" value={emp.status} />
              <Field label="National ID" value={emp.nationalId} />
              <Field label="TIN" value={emp.tin} />
              <Field label="Social security" value={emp.socialSecurityNumber} />
            </Grid>
          )}

          {tab === 1 && canDocsView && (
            <Box>
              {canDocsManage && <Button size="small" startIcon={<AddIcon />} onClick={() => { setForm({ type: 'OTHER', title: '' }); setDialog('doc'); }} sx={{ mb: 1 }}>Add document</Button>}
              <List dense>
                {docs.map((d) => (
                  <ListItem key={d.id} secondaryAction={canDocsManage && <IconButton edge="end" size="small" color="error" onClick={() => removeItem('doc', d.id)}><DeleteIcon fontSize="small" /></IconButton>}>
                    <ListItemText primary={d.title} secondary={`${d.type}${d.expiresAt ? ` · expires ${fmtDate(d.expiresAt)}` : ''}`} />
                  </ListItem>
                ))}
                {!docs.length && <Typography variant="body2" color="text.secondary">No documents.</Typography>}
              </List>
            </Box>
          )}

          {tab === 2 && canBankView && (
            <Box>
              {canBankManage && <Button size="small" startIcon={<AddIcon />} onClick={() => { setForm({ bankName: '', accountName: '', accountNumber: '' }); setDialog('bank'); }} sx={{ mb: 1 }}>Add account</Button>}
              <List dense>
                {banks.map((b) => (
                  <ListItem key={b.id} secondaryAction={canBankManage && <IconButton edge="end" size="small" color="error" onClick={() => removeItem('bank', b.id)}><DeleteIcon fontSize="small" /></IconButton>}>
                    <ListItemText primary={`${b.bankName} · ${b.accountNumber}`} secondary={`${b.accountName}${b.isPrimary ? ' · primary' : ''}`} />
                  </ListItem>
                ))}
                {!banks.length && <Typography variant="body2" color="text.secondary">No bank accounts on file.</Typography>}
              </List>
            </Box>
          )}

          {tab === 3 && canDisc && (
            <Box>
              <Button size="small" startIcon={<AddIcon />} onClick={() => { setForm({ type: 'VERBAL_WARNING', title: '' }); setDialog('disc'); }} sx={{ mb: 1 }}>Add record</Button>
              <List dense>
                {discs.map((r) => (
                  <ListItem key={r.id}>
                    <ListItemText primary={`${r.title} (${r.type.replace(/_/g, ' ')})`} secondary={`${r.status}${r.incidentDate ? ` · ${fmtDate(r.incidentDate)}` : ''}`} />
                  </ListItem>
                ))}
                {!discs.length && <Typography variant="body2" color="text.secondary">No disciplinary records.</Typography>}
              </List>
            </Box>
          )}
        </CardContent>
      </Card>

      {/* Add dialogs */}
      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{dialog === 'doc' ? 'Add document' : dialog === 'bank' ? 'Add bank account' : 'Add disciplinary record'}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {dialog === 'doc' && (<>
              <TextField label="Title" size="small" value={form.title || ''} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} />
              <TextField select label="Type" size="small" value={form.type || 'OTHER'} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))}>
                {['CONTRACT', 'ID_CARD', 'PASSPORT', 'CERTIFICATE', 'CV', 'POLICY_ACK', 'MEDICAL', 'OTHER'].map((t) => <MenuItem key={t} value={t}>{t.replace(/_/g, ' ')}</MenuItem>)}
              </TextField>
              <TextField label="File URL" size="small" value={form.fileUrl || ''} onChange={(e) => setForm((f) => ({ ...f, fileUrl: e.target.value }))} helperText="Link to the stored file" />
            </>)}
            {dialog === 'bank' && (<>
              <TextField label="Bank name" size="small" value={form.bankName || ''} onChange={(e) => setForm((f) => ({ ...f, bankName: e.target.value }))} />
              <TextField label="Account name" size="small" value={form.accountName || ''} onChange={(e) => setForm((f) => ({ ...f, accountName: e.target.value }))} />
              <TextField label="Account number" size="small" value={form.accountNumber || ''} onChange={(e) => setForm((f) => ({ ...f, accountNumber: e.target.value }))} />
            </>)}
            {dialog === 'disc' && (<>
              <TextField label="Title" size="small" value={form.title || ''} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} />
              <TextField select label="Type" size="small" value={form.type || 'VERBAL_WARNING'} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))}>
                {['VERBAL_WARNING', 'WRITTEN_WARNING', 'FINAL_WARNING', 'SUSPENSION', 'DISMISSAL', 'OTHER'].map((t) => <MenuItem key={t} value={t}>{t.replace(/_/g, ' ')}</MenuItem>)}
              </TextField>
              <TextField label="Description" size="small" multiline minRows={2} value={form.description || ''} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
            </>)}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialog(null)}>Cancel</Button>
          <Button variant="contained" onClick={submit} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

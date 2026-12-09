import { useEffect, useState, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box, Card, CardContent, Grid, Typography, Avatar, Stack, Tabs, Tab, Divider, Alert,
  Button, Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem,
  List, ListItem, ListItemText, IconButton, Tooltip, Chip, CircularProgress,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBackOutlined';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import UploadFileIcon from '@mui/icons-material/UploadFileOutlined';
import KeyIcon from '@mui/icons-material/VpnKeyOutlined';
import { api } from '../../api/client.js';
import { PageHeader, StatusChip } from '../../components/common/ui.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasHrPermission } from '../../utils/hrPermissions.js';
import { LICENCE_CHIP } from './Employees.jsx';

const Field = ({ label, value }) => (
  <Grid item xs={12} sm={6} md={4}>
    <Typography variant="caption" color="text.secondary">{label}</Typography>
    <Typography variant="body2">{value || '—'}</Typography>
  </Grid>
);

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString() : '—');
const DOC_TYPES = ['CONTRACT', 'ID_CARD', 'PASSPORT', 'CERTIFICATE', 'CV', 'POLICY_ACK', 'MEDICAL', 'OTHER'];
const DISC_TYPES = ['VERBAL_WARNING', 'WRITTEN_WARNING', 'FINAL_WARNING', 'SUSPENSION', 'DISMISSAL', 'OTHER'];
const LOGIN_ROLES = ['EMPLOYEE', 'DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'SHEQ_OFFICER', 'SHEQ_MANAGER',
  'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'GCFO', 'GCEO'];
const pretty = (v) => String(v || '').replace(/_/g, ' ');
const DAY = 86_400_000;

export function expiryState(expiresAt, now = Date.now()) {
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - now;
  if (ms < 0) return { label: `Expired ${fmtDate(expiresAt)}`, color: 'error' };
  if (ms <= 30 * DAY) return { label: `Expires ${fmtDate(expiresAt)}`, color: 'warning' };
  return { label: `Valid to ${fmtDate(expiresAt)}`, color: 'default' };
}

export default function EmployeeDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const { toast } = useToast();

  const canEdit = hasHrPermission(user, 'hr.employee.edit');
  const canDocsView = hasHrPermission(user, 'hr.employee.documents.view');
  const canDocsManage = hasHrPermission(user, 'hr.employee.documents.manage');
  const canBankView = hasHrPermission(user, 'hr.employee.bank.view');
  const canBankManage = hasHrPermission(user, 'hr.employee.bank.manage');
  const canDisc = hasHrPermission(user, 'hr.disciplinary.manage');

  const [emp, setEmp] = useState(null);
  const [loading, setLoading] = useState(true);
  const [docs, setDocs] = useState([]);
  const [banks, setBanks] = useState([]);
  const [discs, setDiscs] = useState([]);
  const [dialog, setDialog] = useState(null); // 'doc' | 'bank' | 'disc' | 'login'
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [account, setAccount] = useState(null); // freshly created login, shown once

  // Tabs are addressed by key (not position), so hiding one never shifts the rest.
  const tabs = [
    { key: 'overview', label: 'Overview', show: true },
    { key: 'fleet', label: 'Fleet', show: !!emp?.fleet },
    { key: 'documents', label: 'Documents', show: canDocsView },
    { key: 'bank', label: 'Bank', show: canBankView },
    { key: 'disciplinary', label: 'Disciplinary', show: canDisc },
  ].filter((t) => t.show);
  const requested = searchParams.get('tab');
  const tab = tabs.some((t) => t.key === requested) ? requested : 'overview';
  const setTab = (key) => {
    const next = new URLSearchParams(searchParams);
    if (key === 'overview') next.delete('tab'); else next.set('tab', key);
    setSearchParams(next, { replace: true });
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get(`/hr/employees/${id}`);
      setEmp(data.data);
    } catch {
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
      if (tab === 'documents' && canDocsView) setDocs((await api.get(`/hr/employees/${id}/documents`)).data.data);
      if (tab === 'bank' && canBankView) setBanks((await api.get(`/hr/employees/${id}/bank-accounts`)).data.data);
      if (tab === 'disciplinary' && canDisc) setDiscs((await api.get(`/hr/employees/${id}/disciplinary`)).data.data);
    } catch { /* handled globally */ }
  }, [tab, emp, id, canDocsView, canBankView, canDisc]);
  useEffect(() => { loadTab(); }, [loadTab]);

  const submit = async () => {
    setSaving(true);
    try {
      if (dialog === 'doc') {
        const body = new FormData();
        body.append('file', form.file);
        body.append('title', form.title);
        body.append('type', form.type || 'OTHER');
        if (form.issuedAt) body.append('issuedAt', form.issuedAt);
        if (form.expiresAt) body.append('expiresAt', form.expiresAt);
        await api.post(`/hr/employees/${id}/documents`, body, { _silent: true });
        toast.success('Document uploaded');
      }
      if (dialog === 'bank') { await api.post(`/hr/employees/${id}/bank-accounts`, form, { _silent: true }); toast.success('Bank account added'); }
      if (dialog === 'disc') { await api.post(`/hr/employees/${id}/disciplinary`, form, { _silent: true }); toast.success('Record added'); }
      if (dialog === 'login') {
        const { data } = await api.post(`/hr/employees/${id}/provision-user`, { role: form.role, username: form.username || undefined }, { _silent: true });
        setAccount(data.data);
        await load();
      }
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
    } catch { /* handled globally */ }
  };

  // Files are private: fetch with the signed-in session, then open the bytes locally.
  const openDocument = async (doc) => {
    try {
      const res = await api.get(doc.fileUrl, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch { toast.error('Could not open the document'); }
  };

  if (loading || !emp) return <Box sx={{ display: 'grid', placeItems: 'center', height: 400 }}><CircularProgress /></Box>;

  const name = [emp.firstName, emp.middleName, emp.lastName].filter(Boolean).join(' ');
  const initials = `${emp.firstName?.[0] || ''}${emp.lastName?.[0] || ''}`.toUpperCase();
  const fleet = emp.fleet;
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const canSubmit = dialog === 'doc' ? !!(form.file && form.title) : dialog === 'login' ? !!form.role : true;

  return (
    <Box>
      <PageHeader
        title={name}
        subtitle={`${emp.employeeNo}${emp.position?.title ? ` · ${emp.position.title}` : ''}`}
        action={<Button startIcon={<ArrowBackIcon />} onClick={() => navigate('/hr/employees')}>Back</Button>}
      />

      {account && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setAccount(null)}>
          Login created: <b>{account.loginIdentifier}</b> · temporary password <b>{account.tempPassword}</b>. It is shown only once; they must change it at first sign-in.
        </Alert>
      )}

      <Card sx={{ mb: 2 }}>
        <CardContent>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }}>
            <Avatar sx={{ width: 64, height: 64, fontSize: 24 }}>{initials}</Avatar>
            <Box sx={{ flex: 1 }}>
              <Typography variant="h6">{name}</Typography>
              <Stack direction="row" spacing={1} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                <StatusChip value={emp.status} />
                {emp.company?.name && <Chip size="small" variant="outlined" label={emp.company.name} />}
                {fleet && <Chip size="small" color="info" variant="outlined" label={`${fleet.driverCode || 'Driver'}${fleet.truck ? ` · ${fleet.truck.registrationNumber}` : ''}`} />}
                {emp._redacted && <Chip size="small" color="warning" variant="outlined" label="Some fields hidden" />}
              </Stack>
            </Box>
            {canEdit && !emp.user && (
              <Button variant="outlined" startIcon={<KeyIcon />} onClick={() => { setForm({ role: emp.staffType === 'DRIVER' ? 'DRIVER' : 'EMPLOYEE', username: '' }); setDialog('login'); }}>
                Create login
              </Button>
            )}
          </Stack>
          <Divider sx={{ mb: 2 }} />
          <Tabs value={tab} onChange={(_e, v) => setTab(v)} sx={{ mb: 2 }} variant="scrollable" allowScrollButtonsMobile>
            {tabs.map((t) => <Tab key={t.key} value={t.key} label={t.label} />)}
          </Tabs>

          {tab === 'overview' && (
            <Grid container spacing={2}>
              <Field label="Employee No" value={emp.employeeNo} />
              <Field label="Staff type" value={pretty(emp.staffType)} />
              <Field label="Login" value={emp.user ? `${emp.user.username || emp.user.email} · ${pretty(emp.user.role)}${emp.user.isActive === false ? ' (disabled)' : ''}` : 'No login'} />
              <Field label="Work email" value={emp.companyEmail} />
              <Field label="Personal email" value={emp.personalEmail} />
              <Field label="Phone" value={emp.personalPhone} />
              <Field label="Department" value={emp.department?.name} />
              <Field label="Branch" value={emp.branch?.name} />
              <Field label="Position" value={emp.position?.title} />
              <Field label="Job grade" value={emp.jobGrade?.name} />
              <Field label="Employment type" value={emp.employmentType?.name} />
              <Field label="Cost centre" value={emp.costCentre?.name} />
              <Field label="Reports to" value={emp.manager ? `${emp.manager.firstName} ${emp.manager.lastName}` : null} />
              <Field label="Start date" value={fmtDate(emp.employmentStartDate)} />
              <Field label="Contract end" value={fmtDate(emp.contractEndDate)} />
              <Field label="National ID" value={emp.nationalId} />
              <Field label="TIN" value={emp.tin} />
              <Field label="Social security" value={emp.socialSecurityNumber} />
            </Grid>
          )}

          {tab === 'fleet' && fleet && (
            <Box>
              <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 2 }}>
                From Fleet and Compliance. Change truck, coordinator or licence there; HR shows it here.
              </Typography>
              <Grid container spacing={2}>
                <Field label="Driver ID" value={fleet.driverCode} />
                <Field label="Driver status" value={pretty(fleet.opStatus)} />
                <Field label="Category" value={pretty(fleet.category)} />
                <Field label="Current truck" value={fleet.truck ? `${fleet.truck.registrationNumber} (${pretty(fleet.truck.status)})` : 'No truck assigned'} />
                <Field label="Trailer" value={fleet.trailer?.registrationNumber} />
                <Field label="Transport coordinator" value={fleet.coordinator?.name} />
                <Field label="Licence number" value={fleet.licence?.number} />
                <Field label="Licence class" value={fleet.licence?.class} />
                <Grid item xs={12} sm={6} md={4}>
                  <Typography variant="caption" color="text.secondary">Licence expiry</Typography>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Typography variant="body2">{fmtDate(fleet.licence?.expiry)}</Typography>
                    {LICENCE_CHIP[fleet.licence?.status] && <Chip size="small" variant="outlined" color={LICENCE_CHIP[fleet.licence.status].color} label={LICENCE_CHIP[fleet.licence.status].label} />}
                  </Stack>
                </Grid>
              </Grid>
              <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
                <Button size="small" endIcon={<OpenInNewIcon />} onClick={() => navigate(`/fleet/drivers/${fleet.driverProfileId}`)}>Open in Fleet</Button>
                {fleet.truck && <Button size="small" endIcon={<OpenInNewIcon />} onClick={() => navigate(`/fleet/vehicles/${fleet.truck.id}`)}>Open truck</Button>}
              </Stack>
            </Box>
          )}

          {tab === 'documents' && canDocsView && (
            <Box>
              {canDocsManage && <Button size="small" startIcon={<UploadFileIcon />} onClick={() => { setForm({ type: 'CONTRACT', title: '' }); setDialog('doc'); }} sx={{ mb: 1 }}>Upload document</Button>}
              <List dense>
                {docs.map((d) => {
                  const expiry = expiryState(d.expiresAt);
                  return (
                    <ListItem key={d.id} secondaryAction={(
                      <Stack direction="row">
                        {d.fileUrl && <Tooltip title="Open"><IconButton size="small" onClick={() => openDocument(d)}><OpenInNewIcon fontSize="small" /></IconButton></Tooltip>}
                        {canDocsManage && <Tooltip title="Remove"><IconButton size="small" color="error" onClick={() => removeItem('doc', d.id)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>}
                      </Stack>
                    )}>
                      <ListItemText
                        primary={<Stack direction="row" spacing={1} alignItems="center"><span>{d.title}</span>{expiry && <Chip size="small" variant="outlined" color={expiry.color} label={expiry.label} />}</Stack>}
                        secondary={`${pretty(d.type)}${d.fileName ? ` · ${d.fileName}` : ''}${d.hasFile ? '' : ' · no file attached'}`}
                      />
                    </ListItem>
                  );
                })}
                {!docs.length && <Typography variant="body2" color="text.secondary">No documents.</Typography>}
              </List>
            </Box>
          )}

          {tab === 'bank' && canBankView && (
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

          {tab === 'disciplinary' && canDisc && (
            <Box>
              <Button size="small" startIcon={<AddIcon />} onClick={() => { setForm({ type: 'VERBAL_WARNING', title: '' }); setDialog('disc'); }} sx={{ mb: 1 }}>Add record</Button>
              <List dense>
                {discs.map((r) => (
                  <ListItem key={r.id}>
                    <ListItemText primary={`${r.title} (${pretty(r.type)})`} secondary={`${r.status}${r.incidentDate ? ` · ${fmtDate(r.incidentDate)}` : ''}`} />
                  </ListItem>
                ))}
                {!discs.length && <Typography variant="body2" color="text.secondary">No disciplinary records.</Typography>}
              </List>
            </Box>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{{ doc: 'Upload document', bank: 'Add bank account', disc: 'Add disciplinary record', login: 'Create login' }[dialog] || ''}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {dialog === 'doc' && (<>
              <Button component="label" variant="outlined" startIcon={<UploadFileIcon />}>
                {form.file ? form.file.name : 'Choose file (PDF, image or Word)'}
                <input hidden type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx" aria-label="Document file"
                  onChange={(e) => { const file = e.target.files?.[0]; if (file) setForm((f) => ({ ...f, file, title: f.title || file.name.replace(/\.[^.]+$/, '') })); }} />
              </Button>
              <TextField label="Title" size="small" required value={form.title || ''} onChange={set('title')} />
              <TextField select label="Type" size="small" value={form.type || 'OTHER'} onChange={set('type')}>
                {DOC_TYPES.map((t) => <MenuItem key={t} value={t}>{pretty(t)}</MenuItem>)}
              </TextField>
              <Stack direction="row" spacing={2}>
                <TextField label="Issued" type="date" size="small" fullWidth InputLabelProps={{ shrink: true }} value={form.issuedAt || ''} onChange={set('issuedAt')} />
                <TextField label="Expires" type="date" size="small" fullWidth InputLabelProps={{ shrink: true }} value={form.expiresAt || ''} onChange={set('expiresAt')} helperText="HR is reminded 30 days before" />
              </Stack>
            </>)}
            {dialog === 'bank' && (<>
              <TextField label="Bank name" size="small" value={form.bankName || ''} onChange={set('bankName')} />
              <TextField label="Account name" size="small" value={form.accountName || ''} onChange={set('accountName')} />
              <TextField label="Account number" size="small" value={form.accountNumber || ''} onChange={set('accountNumber')} />
            </>)}
            {dialog === 'disc' && (<>
              <TextField label="Title" size="small" value={form.title || ''} onChange={set('title')} />
              <TextField select label="Type" size="small" value={form.type || 'VERBAL_WARNING'} onChange={set('type')}>
                {DISC_TYPES.map((t) => <MenuItem key={t} value={t}>{pretty(t)}</MenuItem>)}
              </TextField>
              <TextField label="Description" size="small" multiline minRows={2} value={form.description || ''} onChange={set('description')} />
            </>)}
            {dialog === 'login' && (<>
              <TextField select label="Role" size="small" value={form.role || 'EMPLOYEE'} onChange={set('role')}>
                {LOGIN_ROLES.map((r) => <MenuItem key={r} value={r}>{pretty(r)}</MenuItem>)}
              </TextField>
              <TextField label="Username (optional)" size="small" value={form.username || ''} onChange={set('username')}
                helperText={form.role === 'DRIVER' ? 'Defaults to the truck registration.' : 'Defaults to the work email.'} />
            </>)}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialog(null)}>Cancel</Button>
          <Button variant="contained" onClick={submit} disabled={saving || !canSubmit}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

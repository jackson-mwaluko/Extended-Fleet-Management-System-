/*
 * Add / edit employee.
 *
 * Steps: Basic Information → Employment Details → Driver Details (drivers) →
 * Qualifications → Documents. A new hire needs their background on file:
 * education and a CV for everyone, academic certificates for staff, and a
 * driving licence (number, expiry and a copy) for drivers. Education, work
 * experience and certificates are saved with the employee; the documents
 * upload straight after, into the employee's private document store.
 * Editing covers the first steps; background and documents are kept on the
 * employee's profile.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import useMediaQuery from '@mui/material/useMediaQuery';
import Autocomplete from '@mui/material/Autocomplete';
import {
  Alert, Box, Button, Chip, CircularProgress, DialogContent, Divider, FormControlLabel, Grid, IconButton, InputAdornment, MenuItem, Stack, Switch, Tab, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import EditIcon from '@mui/icons-material/ManageAccountsOutlined';
import PersonIcon from '@mui/icons-material/PersonOutlineRounded';
import WorkIcon from '@mui/icons-material/WorkOutlineRounded';
import DriverIcon from '@mui/icons-material/LocalShippingOutlined';
import SchoolIcon from '@mui/icons-material/SchoolOutlined';
import DocIcon from '@mui/icons-material/DescriptionOutlined';
import MailIcon from '@mui/icons-material/MailOutlineRounded';
import PhoneIcon from '@mui/icons-material/PhoneInTalkOutlined';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import UploadIcon from '@mui/icons-material/CloudUploadOutlined';
import CheckIcon from '@mui/icons-material/CheckRounded';
import CheckCircleIcon from '@mui/icons-material/CheckCircleRounded';
import PendingIcon from '@mui/icons-material/RadioButtonUncheckedRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutlineRounded';
import AddIcon from '@mui/icons-material/AddRounded';
import BankIcon from '@mui/icons-material/AccountBalanceOutlined';
import { api } from '../../api/client.js';
import { TYPE } from '../../theme/typeScale.js';

export const STAFF_TYPES = ['STAFF', 'DRIVER', 'CONTRACTOR', 'INTERN', 'CASUAL'];
export const EMPLOYEE_STATUSES = ['DRAFT', 'ONBOARDING', 'PROBATION', 'ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'RESIGNED', 'TERMINATED', 'RETIRED', 'DECEASED'];
export const STATUS_COLOR = {
  ACTIVE: '#16a34a', PROBATION: '#0ea5e9', ON_LEAVE: '#f59e0b', ONBOARDING: '#6366f1', DRAFT: '#94a3b8',
  SUSPENDED: '#ef4444', RESIGNED: '#64748b', TERMINATED: '#64748b', RETIRED: '#64748b', DECEASED: '#64748b',
};
const ASSIGNABLE_ROLES = [
  'EMPLOYEE', 'DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'ICT_ADMIN',
  'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'TREASURY', 'GCFO', 'GCEO',
];
const EXIT_STATUSES = ['RESIGNED', 'TERMINATED', 'RETIRED', 'DECEASED'];
const FLEET_RESTRICTING = new Set(['SUSPENDED', ...EXIT_STATUSES]);
const DRIVER_CATEGORIES = ['GENERAL', 'LOCAL', 'LONG_HAUL', 'CROSS_BORDER', 'DANGEROUS_GOODS', 'HEAVY_MACHINERY', 'RESERVE'];
const MAX_FILE = 10 * 1024 * 1024;
const USERNAME_RE = /^[A-Za-z0-9._-]{3,80}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Tanzanian levels map onto the stored levels (primary and secondary are OTHER).
export const EDU_LEVELS = [
  { key: 'PRIMARY', label: 'Primary school (CPEE)', level: 'OTHER', suggest: 'Primary School Leaving Certificate' },
  { key: 'O_LEVEL', label: 'Secondary – O-Level (CSEE)', level: 'OTHER', suggest: 'Certificate of Secondary Education (CSEE)' },
  { key: 'A_LEVEL', label: 'Secondary – A-Level (ACSEE)', level: 'OTHER', suggest: 'Advanced Certificate of Secondary Education (ACSEE)' },
  { key: 'CERTIFICATE', label: 'Certificate', level: 'CERTIFICATE' },
  { key: 'DIPLOMA', label: 'Diploma', level: 'DIPLOMA' },
  { key: 'BACHELOR', label: "Bachelor's degree", level: 'BACHELOR' },
  { key: 'MASTER', label: "Master's degree", level: 'MASTER' },
  { key: 'DOCTORATE', label: 'Doctorate (PhD)', level: 'DOCTORATE' },
  { key: 'OTHER', label: 'Other', level: 'OTHER' },
];

/** What a new hire must bring. Drivers: CV + licence; staff: CV + academic certificates. */
export function hiringChecklist(staffType) {
  const driver = staffType === 'DRIVER';
  return [
    { key: 'cv', label: 'CV / résumé', type: 'CV', required: true },
    { key: 'academic', label: 'Academic certificates', type: 'CERTIFICATE', required: !driver },
    ...(driver ? [
      { key: 'licence', label: 'Driving licence (copy)', type: 'OTHER', required: true, title: 'Driving licence' },
      { key: 'medical', label: 'Medical fitness certificate', type: 'MEDICAL', required: false },
      { key: 'police', label: 'Police clearance certificate', type: 'OTHER', required: false, title: 'Police clearance certificate' },
      { key: 'training', label: 'Driver training (e.g. defensive driving)', type: 'CERTIFICATE', required: false },
    ] : []),
    { key: 'id', label: 'National ID or passport', type: 'ID_CARD', required: false },
  ];
}

export function splitName(full) {
  const parts = String(full || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return { firstName: parts[0] || '', middleName: '', lastName: '' };
  return { firstName: parts[0], middleName: parts.slice(1, -1).join(' '), lastName: parts[parts.length - 1] };
}

/** j.mnyonge from "John Alfred Mnyonge". */
export function suggestAccountName(full) {
  const { firstName, lastName } = splitName(full);
  const clean = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
  if (!firstName || !lastName) return clean(firstName);
  return `${clean(firstName).slice(0, 1)}.${clean(lastName)}`;
}

const pretty = (v) => String(v || '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const iso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const today = () => new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
let seq = 0;
const uid = () => `r${(seq += 1)}`;

const blank = {
  fullName: '', accountName: '', accountTouched: false, employeeNo: '', companyEmail: '', personalEmail: '', personalPhone: '', nationalId: '',
  companyId: '', departmentId: '', branchId: '', positionId: '', jobGradeId: '', employmentTypeId: '', managerId: '',
  employmentStartDate: today(), status: 'ACTIVE', staffType: 'STAFF', makeUser: true, userRole: 'EMPLOYEE',
  assignedVehicleId: '', assignedCoordinatorId: '', licenceNumber: '', licenceClass: '', licenceIssue: '', licenceExpiry: '', category: 'GENERAL',
  qualifications: [], experiences: [], certifications: [], files: [],
  bank: { bankName: '', branchName: '', accountName: '', accountNumber: '', swiftCode: '', currency: 'TZS' }, bankId: null, bankSaved: null, bankStatus: null,
};

/** Banks people usually pick; any other name can be typed. */
export const COMMON_BANKS = ['CRDB Bank', 'NMB Bank', 'NBC Bank', 'Stanbic Bank', 'Absa Bank', 'Exim Bank', 'Diamond Trust Bank (DTB)', 'Equity Bank', 'KCB Bank', 'Azania Bank', 'TCB Bank', 'Standard Chartered', 'I&M Bank', 'Access Bank', 'Akiba Commercial Bank', 'Amana Bank', 'Mwalimu Commercial Bank'];
const BANK_FIELDS = ['bankName', 'branchName', 'accountName', 'accountNumber', 'swiftCode', 'currency'];
const bankStarted = (b) => Boolean(b && (b.bankName.trim() || b.accountNumber.trim()));
/** The bank fields that differ from what is saved (all of them for a new account). */
export function bankChanges(form) {
  const b = form.bank;
  const out = {};
  for (const k of BANK_FIELDS) {
    const v = String(b[k] ?? '').trim();
    if (!form.bankSaved || v !== String(form.bankSaved[k] ?? '').trim()) out[k] = v;
  }
  if (!out.accountName && !form.bankSaved) out.accountName = form.fullName.trim();
  return out;
}

export function formFromEmployee(row) {
  return {
    ...blank,
    id: row.id,
    fullName: [row.firstName, row.middleName, row.lastName].filter(Boolean).join(' '),
    employeeNo: row.employeeNo || '', companyEmail: row.companyEmail || '', personalEmail: row.personalEmail || '', personalPhone: row.personalPhone || '',
    companyId: row.companyId || '', departmentId: row.departmentId || '', branchId: row.branchId || '', positionId: row.positionId || '',
    jobGradeId: row.jobGradeId || '', employmentTypeId: row.employmentTypeId || '', managerId: row.managerId || '',
    employmentStartDate: iso(row.employmentStartDate), status: row.status || 'ACTIVE', originalStatus: row.status, statusReason: '',
    staffType: row.staffType || 'STAFF', makeUser: false,
    licenceNumber: row.fleet?.licence?.number || '', licenceClass: row.fleet?.licence?.class || '', licenceExpiry: iso(row.fleet?.licence?.expiry),
  };
}

/** Problems per step; empty object when the form can be saved. */
export function validateEmployee(form, { creating, positions = [], canDocs = true, canBank = false }) {
  const errors = { basic: [], employment: [], driver: [], bank: [], background: [], documents: [] };
  const name = splitName(form.fullName);
  const driver = form.staffType === 'DRIVER';
  if (!name.firstName || !name.lastName) errors.basic.push('Enter the full name (at least first and last name).');
  if (!form.personalPhone.trim()) errors.basic.push('Enter a phone number.');
  if (!driver && !form.companyEmail.trim()) errors.basic.push('Enter a work email.');
  if (form.companyEmail.trim() && !EMAIL_RE.test(form.companyEmail.trim())) errors.basic.push('The work email is not valid.');
  if (form.personalEmail.trim() && !EMAIL_RE.test(form.personalEmail.trim())) errors.basic.push('The personal email is not valid.');
  if (creating && (form.makeUser || driver) && form.accountName && !USERNAME_RE.test(form.accountName)) errors.basic.push('Account name: 3 or more letters, numbers, dots, dashes or underscores.');
  if (creating && form.makeUser && !driver && !form.accountName) errors.basic.push('Enter an account name for the login.');
  if (!driver && !form.departmentId) errors.employment.push('Choose a department.');
  if (positions.length && !form.positionId) errors.employment.push('Choose a job title.');
  if (!form.employmentStartDate) errors.employment.push('Enter the hire date.');
  if (!form.status) errors.employment.push('Choose the employment status.');
  if (driver && creating) {
    if (!form.licenceNumber.trim()) errors.driver.push('Enter the driving licence number.');
    if (!form.licenceExpiry) errors.driver.push('Enter the licence expiry date.');
  }
  if (canBank && form.bank && (bankStarted(form.bank) || form.bankId)) {
    if (!form.bank.bankName.trim()) errors.bank.push('Enter the bank name.');
    if (!form.bank.accountNumber.trim()) errors.bank.push('Enter the account number.');
    else if (!/^[0-9A-Za-z -]{5,40}$/.test(form.bank.accountNumber.trim())) errors.bank.push('The account number should be 5 to 40 digits or letters.');
  }
  if (creating) {
    if (!form.qualifications.length) errors.background.push('Add at least one education record.');
    form.qualifications.forEach((q, i) => { if (!q.institution.trim() || !q.qualification.trim()) errors.background.push(`Education ${i + 1}: school and qualification are required.`); });
    form.experiences.forEach((x, i) => { if (!x.company.trim() || !x.jobTitle.trim()) errors.background.push(`Experience ${i + 1}: employer and job title are required.`); });
    form.certifications.forEach((c, i) => { if (!c.name.trim()) errors.background.push(`Certificate ${i + 1}: name is required.`); });
    if (canDocs) {
      for (const item of hiringChecklist(form.staffType)) {
        if (item.required && !form.files.some((f) => f.checklistKey === item.key)) errors.documents.push(`Attach: ${item.label}.`);
      }
    }
  }
  return Object.fromEntries(Object.entries(errors).filter(([, v]) => v.length));
}

export function buildEmployeePayload(form, { creating }) {
  const name = splitName(form.fullName);
  const driver = form.staffType === 'DRIVER';
  const p = {
    ...name,
    companyEmail: form.companyEmail.trim(), personalEmail: form.personalEmail.trim(), personalPhone: form.personalPhone.trim(), nationalId: form.nationalId.trim(),
    companyId: form.companyId, departmentId: form.departmentId, branchId: form.branchId, positionId: form.positionId, jobGradeId: form.jobGradeId,
    employmentTypeId: form.employmentTypeId, managerId: form.managerId, status: form.status, staffType: form.staffType,
    employmentStartDate: form.employmentStartDate ? new Date(form.employmentStartDate).toISOString() : '',
  };
  if (creating && form.employeeNo.trim()) p.employeeNo = form.employeeNo.trim();
  if (!creating && form.statusReason) p.statusReason = form.statusReason;
  Object.keys(p).forEach((k) => { if (p[k] === '' || p[k] == null) delete p[k]; });
  if (!creating) { for (const k of ['middleName']) if (!(k in p)) p[k] = null; }
  if (driver) {
    p.driverSetup = Object.fromEntries(Object.entries({
      assignedVehicleId: form.assignedVehicleId, assignedCoordinatorId: form.assignedCoordinatorId, licenceNumber: form.licenceNumber.trim(),
      licenceClass: form.licenceClass.trim(), licenceIssue: form.licenceIssue, licenceExpiry: form.licenceExpiry, category: form.category,
      username: creating ? form.accountName : '',
    }).filter(([, v]) => v));
    if (creating) p.provisionUser = { enabled: true, role: 'DRIVER', ...(form.accountName ? { username: form.accountName } : {}), ...(form.assignedVehicleId ? { assignedVehicleId: form.assignedVehicleId } : {}) };
  } else if (creating && form.makeUser) {
    p.provisionUser = { enabled: true, role: form.userRole, ...(form.accountName ? { username: form.accountName } : {}) };
  }
  if (creating) {
    const clean = (o) => Object.fromEntries(Object.entries(o).filter(([k, v]) => k !== 'id' && k !== 'levelKey' && v !== '' && v != null));
    p.qualifications = form.qualifications.map((q) => clean({ ...q, level: EDU_LEVELS.find((l) => l.key === q.levelKey)?.level || 'OTHER', startYear: q.startYear ? Number(q.startYear) : '', endYear: q.endYear ? Number(q.endYear) : '' }));
    p.experiences = form.experiences.map(clean);
    p.certifications = form.certifications.map(clean);
  }
  return p;
}

/* ── Small building blocks ──────────────────────────────────────────────── */

const fieldSx = { '& .MuiOutlinedInput-root': { borderRadius: '10px', bgcolor: 'background.paper', fontSize: TYPE.body }, '& .MuiInputLabel-root': { fontSize: TYPE.body } };
const Label = ({ children, required, hint }) => (
  <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mb: 0.75 }}>
    <Typography sx={{ fontSize: TYPE.lede, fontWeight: 600 }}>{children}{required && <Box component="span" sx={{ color: 'error.main' }}> *</Box>}</Typography>
    {hint && <Tooltip title={hint}><InfoIcon sx={{ fontSize: 16, color: 'text.secondary' }} /></Tooltip>}
  </Stack>
);
function F({ label, required, hint, xs = 12, sm = 6, children }) {
  return <Grid item xs={xs} sm={sm}><Label required={required} hint={hint}>{label}</Label>{children}</Grid>;
}
const Section = ({ children }) => (
  <Grid item xs={12}><Divider textAlign="left" sx={{ '&::before': { width: 24 }, my: 0.5 }}><Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{children}</Typography></Divider></Grid>
);

function Select({ value, onChange, options, placeholder = 'Select…', allowNone = true, ...rest }) {
  return (
    <TextField select fullWidth size="small" sx={fieldSx} value={value} onChange={(e) => onChange(e.target.value)} SelectProps={{ displayEmpty: true }} {...rest}>
      {allowNone && <MenuItem value=""><Typography color="text.secondary" component="span" sx={{ fontSize: TYPE.body }}>{placeholder}</Typography></MenuItem>}
      {options.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
    </TextField>
  );
}

function Rows({ title, items, onChange, make, render, addLabel, empty }) {
  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
        <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 800 }}>{title}</Typography>
        <Button size="small" startIcon={<AddIcon />} onClick={() => onChange([...items, { id: uid(), ...make() }])}>{addLabel}</Button>
      </Stack>
      {!items.length && <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{empty}</Typography>}
      <Stack spacing={1.25}>
        {items.map((item, i) => (
          <Box key={item.id} sx={{ p: 1.5, pr: 5, borderRadius: '12px', border: '1px solid', borderColor: 'divider', position: 'relative' }}>
            <IconButton size="small" aria-label={`Remove ${title.toLowerCase()} ${i + 1}`} onClick={() => onChange(items.filter((x) => x.id !== item.id))} sx={{ position: 'absolute', top: 6, right: 6 }}><DeleteIcon fontSize="small" /></IconButton>
            <Grid container spacing={1.25}>{render(item, (patch) => onChange(items.map((x) => (x.id === item.id ? { ...x, ...patch } : x))))}</Grid>
          </Box>
        ))}
      </Stack>
    </Box>
  );
}

const small = (props) => ({ fullWidth: true, size: 'small', sx: fieldSx, ...props });

/* ── Dialog ─────────────────────────────────────────────────────────────── */

export default function EmployeeFormDialog({ open, mode = 'create', initial, lookups, canDocs = true, canBank = false, onClose, onSaved, toast }) {
  const phone = useMediaQuery((t) => t.breakpoints.down('sm'));
  const creating = mode === 'create';
  const [form, setForm] = useState(blank);
  const [step, setStep] = useState('basic');
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef(null);
  const pendingSlot = useRef(null);

  useEffect(() => {
    if (!open) return;
    setForm(initial ? { ...blank, ...initial } : blank);
    setStep('basic'); setTried(false); setSaving(false);
  }, [open, initial]);

  // Editing: show the primary bank account already on file.
  useEffect(() => {
    if (!open || creating || !canBank || !initial?.id) return undefined;
    let live = true;
    api.get(`/hr/employees/${initial.id}/bank-accounts`).then((r) => {
      const list = r.data?.data || [];
      const acct = list.find((a) => a.isPrimary) || list[0];
      if (!live || !acct) return;
      const bank = Object.fromEntries(BANK_FIELDS.map((k) => [k, acct[k] || (k === 'currency' ? 'TZS' : '')]));
      setForm((f) => ({ ...f, bank, bankSaved: bank, bankId: acct.id, bankStatus: acct.verificationStatus || null }));
    }).catch(() => {});
    return () => { live = false; };
  }, [open, creating, canBank, initial?.id]);

  const set = (patch) => setForm((f) => ({ ...f, ...(typeof patch === 'function' ? patch(f) : patch) }));
  const driver = form.staffType === 'DRIVER';
  const steps = [
    { key: 'basic', label: 'Basic Information', icon: <PersonIcon fontSize="small" /> },
    { key: 'employment', label: 'Employment Details', icon: <WorkIcon fontSize="small" /> },
    ...(driver ? [{ key: 'driver', label: 'Driver Details', icon: <DriverIcon fontSize="small" /> }] : []),
    ...(canBank ? [{ key: 'bank', label: 'Bank Details', icon: <BankIcon fontSize="small" /> }] : []),
    ...(creating ? [{ key: 'background', label: 'Qualifications', icon: <SchoolIcon fontSize="small" /> }, { key: 'documents', label: 'Documents', icon: <DocIcon fontSize="small" /> }] : []),
  ];
  const at = Math.max(0, steps.findIndex((s) => s.key === step));
  const errors = useMemo(() => validateEmployee(form, { creating, positions: lookups.positions, canDocs, canBank }), [form, creating, lookups.positions, canDocs, canBank]);
  const checklist = hiringChecklist(form.staffType);
  const companyMatch = (x) => !form.companyId || !x.companyId || x.companyId === form.companyId;

  const onName = (fullName) => set((f) => ({ fullName, accountName: f.accountTouched || !creating ? f.accountName : suggestAccountName(fullName) }));
  const onStaffType = (staffType) => set((f) => ({ staffType, userRole: staffType === 'DRIVER' ? 'DRIVER' : (f.userRole === 'DRIVER' ? 'EMPLOYEE' : f.userRole) }));

  const addFiles = (list, slot = null) => {
    const files = [...(list || [])];
    const tooBig = files.filter((f) => f.size > MAX_FILE);
    if (tooBig.length) toast?.error?.(`${tooBig.map((f) => f.name).join(', ')}: larger than 10 MB`);
    const ok = files.filter((f) => f.size <= MAX_FILE);
    if (!ok.length) return;
    set((f) => {
      let next = f.files;
      if (slot) next = next.filter((x) => x.checklistKey !== slot.key);
      const added = ok.map((file, i) => ({
        id: uid(), file, checklistKey: slot && i === 0 ? slot.key : '',
        type: slot ? slot.type : (/cv|resume|résumé/i.test(file.name) ? 'CV' : 'OTHER'),
        title: slot ? (slot.title || slot.label) : file.name.replace(/\.[^.]+$/, ''),
        expiresAt: slot?.key === 'licence' ? f.licenceExpiry : '',
      }));
      return { files: [...next, ...added] };
    });
  };
  const pick = (slot = null) => { pendingSlot.current = slot; fileInput.current?.click(); };

  const save = async () => {
    setTried(true);
    const firstBad = steps.find((s) => errors[s.key]);
    if (firstBad) { setStep(firstBad.key); return; }
    setSaving(true);
    try {
      const payload = buildEmployeePayload(form, { creating });
      const { data } = creating
        ? await api.post('/hr/employees', payload, { _silent: true })
        : await api.patch(`/hr/employees/${form.id}`, payload, { _silent: true });
      const employee = data.data;
      let failed = [];
      if (creating && form.files.length && canDocs) {
        failed = [];
        for (const f of form.files) {
          const body = new FormData();
          body.append('file', f.file);
          body.append('title', f.title || f.file.name);
          body.append('type', f.type || 'OTHER');
          if (f.expiresAt) body.append('expiresAt', f.expiresAt);
          try { await api.post(`/hr/employees/${employee.id}/documents`, body, { _silent: true }); } catch { failed.push(f.title || f.file.name); }
        }
      }
      // Bank details: a new account, or only the fields that changed on the one on file.
      if (canBank && employee?.id && bankStarted(form.bank)) {
        const changes = bankChanges(form);
        try {
          if (form.bankId && Object.keys(changes).length) await api.patch(`/hr/employees/${employee.id}/bank-accounts/${form.bankId}`, changes, { _silent: true });
          else if (!form.bankId) await api.post(`/hr/employees/${employee.id}/bank-accounts`, { ...changes, isPrimary: true }, { _silent: true });
        } catch (e) { failed = [...failed, `bank details (${e.response?.data?.message || 'not saved'})`]; }
      }
      onSaved?.({ employee, account: data.account, fleetStatus: data.fleetStatus, failedUploads: failed });
    } catch (e) {
      toast?.error?.(e.response?.data?.message || 'Could not save the employee');
    } finally {
      setSaving(false);
    }
  };

  const showErr = (key) => (tried || key !== step) && errors[key];

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="md" fullWidth fullScreen={phone} aria-labelledby="employee-form-title"
      PaperProps={{ sx: { borderRadius: phone ? 0 : '16px', display: 'flex', flexDirection: 'column', maxHeight: phone ? '100dvh' : 'calc(100dvh - 48px)', m: phone ? 0 : 3 } }}>
      <Box sx={{ px: { xs: 2, sm: 3 }, pt: 2.5, pb: 1, flexShrink: 0 }}>
        <Stack direction="row" spacing={2} alignItems="center">
          <Box sx={{ width: 52, height: 52, borderRadius: '14px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}>
            {creating ? <PersonAddIcon /> : <EditIcon />}
          </Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography id="employee-form-title" sx={{ fontSize: TYPE.section, fontWeight: 800 }}>{creating ? 'Add Employee' : 'Edit Employee'}</Typography>
            <Typography variant="body2" color="text.secondary">{creating ? 'Create a new employee profile in the system.' : 'Update the employee’s details and placement.'}</Typography>
          </Box>
          <IconButton aria-label="Close" onClick={onClose} disabled={saving}><CloseIcon /></IconButton>
        </Stack>
        <Tabs value={steps[at].key} onChange={(_e, v) => setStep(v)} variant="scrollable" scrollButtons="auto" sx={{ mt: 1.5, borderBottom: 1, borderColor: 'divider', '& .MuiTab-root': { textTransform: 'none', fontWeight: 700, fontSize: TYPE.body, minHeight: 48 } }}>
          {steps.map((s) => (
            <Tab key={s.key} value={s.key} iconPosition="start"
              icon={showErr(s.key) && tried ? <Box component="span" aria-label="has problems" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'error.main', mr: 1 }} /> : s.icon}
              label={s.label} />
          ))}
        </Tabs>
      </Box>

      {/* Only the fields scroll; the title, steps and buttons stay in view. */}
      <DialogContent sx={{ px: { xs: 2, sm: 3 }, pt: 2, flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }}>
        {tried && errors[steps[at].key] && (
          <Alert severity="error" sx={{ mb: 2, borderRadius: '12px' }}>
            {errors[steps[at].key].map((e) => <div key={e}>{e}</div>)}
          </Alert>
        )}

        {steps[at].key === 'basic' && (
          <Grid container spacing={2}>
            <F label="Full Name" required>
              <TextField {...small({ placeholder: 'e.g. John Alfred Mnyonge', value: form.fullName, onChange: (e) => onName(e.target.value), inputProps: { 'aria-label': 'Full name' } })} />
            </F>
            {creating ? (
              <F label="Account Name" required={form.makeUser || driver} hint={driver ? 'The driver signs in with this; it becomes the truck registration once a truck is chosen.' : 'The login name for the system. A temporary password is shown after saving.'}>
                <TextField {...small({ placeholder: 'j.mnyonge', value: form.accountName, disabled: !form.makeUser && !driver, onChange: (e) => set({ accountName: e.target.value.replace(/\s+/g, ''), accountTouched: true }), inputProps: { 'aria-label': 'Account name' } })} />
                {!driver && (
                  <FormControlLabel sx={{ mt: 0.25 }} control={<Switch size="small" checked={form.makeUser} onChange={(e) => set({ makeUser: e.target.checked })} />} label={<Typography variant="caption">Give system access</Typography>} />
                )}
              </F>
            ) : (
              <F label="Employee ID"><TextField {...small({ value: form.employeeNo, disabled: true })} /></F>
            )}
            {creating && (
              <F label="Employee ID" sm={12} hint="Given automatically on save (next number in sequence). Type one only to keep an existing number.">
                <TextField {...small({ placeholder: 'Assigned automatically', value: form.employeeNo, onChange: (e) => set({ employeeNo: e.target.value.toUpperCase() }), inputProps: { 'aria-label': 'Employee ID' } })} />
              </F>
            )}
            <F label="Work Email" required={!driver}>
              <TextField {...small({ type: 'email', placeholder: 'name@company.co.tz', value: form.companyEmail, onChange: (e) => set({ companyEmail: e.target.value }), InputProps: { startAdornment: <InputAdornment position="start"><MailIcon fontSize="small" /></InputAdornment> }, inputProps: { 'aria-label': 'Work email' } })} />
            </F>
            <F label="Phone Number" required>
              <TextField {...small({ placeholder: '+255 7XX XXX XXX', value: form.personalPhone, onChange: (e) => set({ personalPhone: e.target.value }), InputProps: { startAdornment: <InputAdornment position="start"><PhoneIcon fontSize="small" /></InputAdornment> }, inputProps: { 'aria-label': 'Phone number' } })} />
            </F>
            <F label="Personal Email"><TextField {...small({ type: 'email', value: form.personalEmail, onChange: (e) => set({ personalEmail: e.target.value }), inputProps: { 'aria-label': 'Personal email' } })} /></F>
            <F label="National ID (NIDA)"><TextField {...small({ value: form.nationalId, onChange: (e) => set({ nationalId: e.target.value }), inputProps: { 'aria-label': 'National ID' } })} /></F>
            <F label="Staff Type" required>
              <Select allowNone={false} value={form.staffType} onChange={onStaffType} options={STAFF_TYPES.map((s) => ({ value: s, label: pretty(s) }))} inputProps={{ 'aria-label': 'Staff type' }} />
            </F>
            {creating && form.makeUser && !driver && (
              <F label="Login Role">
                <Select allowNone={false} value={form.userRole} onChange={(userRole) => set({ userRole })} options={ASSIGNABLE_ROLES.filter((r) => r !== 'DRIVER').map((r) => ({ value: r, label: pretty(r) }))} inputProps={{ 'aria-label': 'Login role' }} />
              </F>
            )}
          </Grid>
        )}

        {steps[at].key === 'employment' && (
          <Grid container spacing={2}>
            {lookups.companies.length > 1 && (
              <F label="Company" required sm={12}>
                <Select allowNone={false} value={form.companyId} onChange={(companyId) => set({ companyId })} options={lookups.companies.map((c) => ({ value: c.id, label: c.shortName || c.name }))} inputProps={{ 'aria-label': 'Company' }} />
              </F>
            )}
            <F label="Department" required={!driver} hint={driver ? 'Drivers are placed in Fleet Operations automatically.' : undefined}>
              <Select value={form.departmentId} onChange={(departmentId) => set({ departmentId })} options={lookups.departments.filter(companyMatch).map((d) => ({ value: d.id, label: d.name }))} inputProps={{ 'aria-label': 'Department' }} />
            </F>
            <F label="Job Title" required={lookups.positions.length > 0}>
              <Select value={form.positionId} onChange={(positionId) => set({ positionId })} options={lookups.positions.filter(companyMatch).map((p) => ({ value: p.id, label: p.title }))} inputProps={{ 'aria-label': 'Job title' }} />
            </F>
            <F label="Hire Date" required>
              <TextField {...small({ type: 'date', value: form.employmentStartDate, onChange: (e) => set({ employmentStartDate: e.target.value }), inputProps: { 'aria-label': 'Hire date' } })} />
            </F>
            <F label="Employment Status" required>
              <TextField select {...small({ value: form.status, onChange: (e) => set({ status: e.target.value }), inputProps: { 'aria-label': 'Employment status' } })}>
                {EMPLOYEE_STATUSES.filter((s) => !creating || !EXIT_STATUSES.includes(s)).map((s) => (
                  <MenuItem key={s} value={s}><Stack direction="row" spacing={1} alignItems="center"><Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: STATUS_COLOR[s] }} /><span>{pretty(s)}</span></Stack></MenuItem>
                ))}
              </TextField>
            </F>
            {!creating && driver && form.status !== form.originalStatus && (FLEET_RESTRICTING.has(form.status) || FLEET_RESTRICTING.has(form.originalStatus)) && (
              <Grid item xs={12}>
                <Alert severity={FLEET_RESTRICTING.has(form.status) ? 'warning' : 'info'} sx={{ mb: 1, borderRadius: '12px' }}>
                  {form.status === 'SUSPENDED' && 'Saving suspends this driver in Fleet, Compliance and dispatch at once. Fleet cannot lift it; set the employee back to Active to reinstate them. Their coordinator is told.'}
                  {EXIT_STATUSES.includes(form.status) && 'Saving off-boards this driver in Fleet: they can no longer be assigned, and their truck is released. Their coordinator is told.'}
                  {!FLEET_RESTRICTING.has(form.status) && 'Saving reinstates this driver in Fleet: they can be assigned to trips again.'}
                </Alert>
                <TextField {...small({ label: "Reason (shown in the driver's Fleet status history)", value: form.statusReason || '', onChange: (e) => set({ statusReason: e.target.value }) })} />
              </Grid>
            )}
            <Section>Placement</Section>
            <F label="Branch"><Select value={form.branchId} onChange={(branchId) => set({ branchId })} options={lookups.branches.filter(companyMatch).map((o) => ({ value: o.id, label: o.name }))} inputProps={{ 'aria-label': 'Branch' }} /></F>
            <F label="Employment Type"><Select value={form.employmentTypeId} onChange={(employmentTypeId) => set({ employmentTypeId })} options={lookups.employmentTypes.map((o) => ({ value: o.id, label: o.name }))} inputProps={{ 'aria-label': 'Employment type' }} /></F>
            <F label="Job Grade"><Select value={form.jobGradeId} onChange={(jobGradeId) => set({ jobGradeId })} options={lookups.jobGrades.map((o) => ({ value: o.id, label: o.name }))} inputProps={{ 'aria-label': 'Job grade' }} /></F>
            <F label="Reports To"><Select value={form.managerId} onChange={(managerId) => set({ managerId })} options={lookups.managers.filter((m) => m.id !== form.id).map((m) => ({ value: m.id, label: `${m.firstName} ${m.lastName}` }))} inputProps={{ 'aria-label': 'Reports to' }} /></F>
          </Grid>
        )}

        {steps[at].key === 'driver' && (
          <Grid container spacing={2}>
            <Section>Driving licence</Section>
            <F label="Licence Number" required={creating}><TextField {...small({ value: form.licenceNumber, onChange: (e) => set({ licenceNumber: e.target.value.toUpperCase() }), inputProps: { 'aria-label': 'Licence number' } })} /></F>
            <F label="Licence Class" hint="e.g. C, D, E"><TextField {...small({ value: form.licenceClass, onChange: (e) => set({ licenceClass: e.target.value.toUpperCase() }), inputProps: { 'aria-label': 'Licence class' } })} /></F>
            <F label="Issued On"><TextField {...small({ type: 'date', value: form.licenceIssue, onChange: (e) => set({ licenceIssue: e.target.value }), inputProps: { 'aria-label': 'Licence issued on' } })} /></F>
            <F label="Expires On" required={creating}><TextField {...small({ type: 'date', value: form.licenceExpiry, onChange: (e) => set((f) => ({ licenceExpiry: e.target.value, files: f.files.map((x) => (x.checklistKey === 'licence' ? { ...x, expiresAt: e.target.value } : x)) })), inputProps: { 'aria-label': 'Licence expires on' } })} /></F>
            <Section>Fleet setup</Section>
            <F label="Driver Category"><Select allowNone={false} value={form.category} onChange={(category) => set({ category })} options={DRIVER_CATEGORIES.map((c) => ({ value: c, label: pretty(c) }))} inputProps={{ 'aria-label': 'Driver category' }} /></F>
            <F label="Assigned Truck" hint="The truck registration becomes the driver’s account name.">
              <Select placeholder="Assign later" value={form.assignedVehicleId} inputProps={{ 'aria-label': 'Assigned truck' }}
                onChange={(id) => {
                  const v = lookups.vehicles.find((x) => x.id === id);
                  set((f) => ({ assignedVehicleId: id, accountName: v ? String(v.registrationNumber || '').replace(/\s+/g, '').toUpperCase() : f.accountName, accountTouched: f.accountTouched || !!v }));
                }}
                options={lookups.vehicles.filter(companyMatch).map((v) => ({ value: v.id, label: `${v.registrationNumber} (${pretty(v.status)})` }))} />
            </F>
            <F label="Transport Coordinator">
              <Select placeholder="Assign later" value={form.assignedCoordinatorId} onChange={(assignedCoordinatorId) => set({ assignedCoordinatorId })} inputProps={{ 'aria-label': 'Transport coordinator' }}
                options={lookups.coordinators.filter(companyMatch).map((c) => ({ value: c.id, label: `${c.firstName} ${c.lastName}` }))} />
            </F>
          </Grid>
        )}

        {steps[at].key === 'bank' && (
          <Grid container spacing={2}>
            <Grid item xs={12}>
              <Alert severity="info" icon={<BankIcon fontSize="small" />} sx={{ borderRadius: '12px', fontSize: TYPE.small }}>
                Salary is paid into this account. {form.bankId ? 'Changing the bank or account number sends it back to payroll to be checked.' : 'Optional now: you can add it later from the Bank tab.'}
              </Alert>
            </Grid>
            {form.bankId && form.bankStatus && (
              <Grid item xs={12}><Chip size="small" variant="outlined" color={form.bankStatus === 'VERIFIED' ? 'success' : form.bankStatus === 'REJECTED' ? 'error' : 'warning'} label={`Payroll check: ${pretty(form.bankStatus)}`} /></Grid>
            )}
            <F label="Bank Name" required={bankStarted(form.bank)}>
              <Autocomplete freeSolo options={COMMON_BANKS} value={form.bank.bankName} inputValue={form.bank.bankName}
                onInputChange={(_e, v) => set((f) => ({ bank: { ...f.bank, bankName: v || '' } }))}
                renderInput={(params) => <TextField {...params} {...small({ placeholder: 'e.g. CRDB Bank', inputProps: { ...params.inputProps, 'aria-label': 'Bank name' } })} />} />
            </F>
            <F label="Branch"><TextField {...small({ placeholder: 'e.g. Kariakoo', value: form.bank.branchName, onChange: (e) => set((f) => ({ bank: { ...f.bank, branchName: e.target.value } })), inputProps: { 'aria-label': 'Branch' } })} /></F>
            <F label="Account Number" required={bankStarted(form.bank)}><TextField {...small({ value: form.bank.accountNumber, onChange: (e) => set((f) => ({ bank: { ...f.bank, accountNumber: e.target.value.replace(/[^0-9A-Za-z -]/g, '') } })), inputProps: { 'aria-label': 'Account number', inputMode: 'numeric' } })} /></F>
            <F label="Account Name" hint="As the bank has it. Leave empty to use the employee’s full name."><TextField {...small({ placeholder: form.fullName || 'Name on the account', value: form.bank.accountName, onChange: (e) => set((f) => ({ bank: { ...f.bank, accountName: e.target.value } })), inputProps: { 'aria-label': 'Account name' } })} /></F>
            <F label="SWIFT / BIC" hint="Only needed for some transfers."><TextField {...small({ value: form.bank.swiftCode, onChange: (e) => set((f) => ({ bank: { ...f.bank, swiftCode: e.target.value.toUpperCase() } })), inputProps: { 'aria-label': 'SWIFT code' } })} /></F>
            <F label="Currency"><Select allowNone={false} value={form.bank.currency || 'TZS'} onChange={(currency) => set((f) => ({ bank: { ...f.bank, currency } }))} options={['TZS', 'USD', 'KES', 'UGX', 'EUR'].map((c) => ({ value: c, label: c }))} inputProps={{ 'aria-label': 'Currency' }} /></F>
          </Grid>
        )}

        {steps[at].key === 'background' && (
          <Stack spacing={3}>
            <Alert severity="info" icon={<SchoolIcon />} sx={{ borderRadius: '12px' }}>
              {driver ? 'For drivers, record their schooling and previous driving jobs, and any driver training.' : 'Record education, previous jobs and professional certificates. At least one education record is needed.'}
            </Alert>
            <Rows title="Education" addLabel="Add education" empty="No education added yet." items={form.qualifications} onChange={(qualifications) => set({ qualifications })}
              make={() => ({ levelKey: driver ? 'O_LEVEL' : 'BACHELOR', institution: '', qualification: driver ? EDU_LEVELS[1].suggest : '', fieldOfStudy: '', startYear: '', endYear: '', grade: '' })}
              render={(q, patch) => (<>
                <Grid item xs={12} sm={6}>
                  <TextField select {...small({ label: 'Level', value: q.levelKey, onChange: (e) => { const lvl = EDU_LEVELS.find((l) => l.key === e.target.value); patch({ levelKey: e.target.value, qualification: (!q.qualification || EDU_LEVELS.some((l) => l.suggest === q.qualification)) ? (lvl?.suggest || '') : q.qualification }); } })}>
                    {EDU_LEVELS.map((l) => <MenuItem key={l.key} value={l.key}>{l.label}</MenuItem>)}
                  </TextField>
                </Grid>
                <Grid item xs={12} sm={6}><TextField {...small({ label: 'School / institution', required: true, value: q.institution, onChange: (e) => patch({ institution: e.target.value }) })} /></Grid>
                <Grid item xs={12} sm={6}><TextField {...small({ label: 'Qualification', required: true, placeholder: 'e.g. BSc Logistics', value: q.qualification, onChange: (e) => patch({ qualification: e.target.value }) })} /></Grid>
                <Grid item xs={12} sm={6}><TextField {...small({ label: 'Field of study', value: q.fieldOfStudy, onChange: (e) => patch({ fieldOfStudy: e.target.value }) })} /></Grid>
                <Grid item xs={4}><TextField {...small({ label: 'From (year)', type: 'number', value: q.startYear, onChange: (e) => patch({ startYear: e.target.value }) })} /></Grid>
                <Grid item xs={4}><TextField {...small({ label: 'To (year)', type: 'number', value: q.endYear, onChange: (e) => patch({ endYear: e.target.value }) })} /></Grid>
                <Grid item xs={4}><TextField {...small({ label: 'Grade / division', value: q.grade, onChange: (e) => patch({ grade: e.target.value }) })} /></Grid>
              </>)} />
            <Rows title="Work experience" addLabel="Add experience" empty={driver ? 'No previous driving jobs added.' : 'No previous jobs added.'} items={form.experiences} onChange={(experiences) => set({ experiences })}
              make={() => ({ company: '', jobTitle: driver ? 'Truck driver' : '', startDate: '', endDate: '', description: '' })}
              render={(x, patch) => (<>
                <Grid item xs={12} sm={6}><TextField {...small({ label: 'Employer', required: true, value: x.company, onChange: (e) => patch({ company: e.target.value }) })} /></Grid>
                <Grid item xs={12} sm={6}><TextField {...small({ label: 'Job title', required: true, value: x.jobTitle, onChange: (e) => patch({ jobTitle: e.target.value }) })} /></Grid>
                <Grid item xs={6}><TextField {...small({ label: 'From', type: 'date', InputLabelProps: { shrink: true }, value: x.startDate, onChange: (e) => patch({ startDate: e.target.value }) })} /></Grid>
                <Grid item xs={6}><TextField {...small({ label: 'To', type: 'date', InputLabelProps: { shrink: true }, value: x.endDate, onChange: (e) => patch({ endDate: e.target.value }), helperText: 'Leave empty if current' })} /></Grid>
                <Grid item xs={12}><TextField {...small({ label: driver ? 'Routes, truck types, responsibilities' : 'Responsibilities', multiline: true, minRows: 2, value: x.description, onChange: (e) => patch({ description: e.target.value }) })} /></Grid>
              </>)} />
            <Rows title={driver ? 'Certificates & training' : 'Professional certificates'} addLabel="Add certificate" empty="No certificates added." items={form.certifications} onChange={(certifications) => set({ certifications })}
              make={() => ({ name: '', issuingBody: '', credentialId: '', issuedAt: '', expiresAt: '' })}
              render={(c, patch) => (<>
                <Grid item xs={12} sm={6}><TextField {...small({ label: 'Certificate', required: true, placeholder: driver ? 'e.g. Defensive driving' : 'e.g. CPA (T)', value: c.name, onChange: (e) => patch({ name: e.target.value }) })} /></Grid>
                <Grid item xs={12} sm={6}><TextField {...small({ label: 'Issued by', value: c.issuingBody, onChange: (e) => patch({ issuingBody: e.target.value }) })} /></Grid>
                <Grid item xs={12} sm={4}><TextField {...small({ label: 'Certificate no.', value: c.credentialId, onChange: (e) => patch({ credentialId: e.target.value }) })} /></Grid>
                <Grid item xs={6} sm={4}><TextField {...small({ label: 'Issued', type: 'date', InputLabelProps: { shrink: true }, value: c.issuedAt, onChange: (e) => patch({ issuedAt: e.target.value }) })} /></Grid>
                <Grid item xs={6} sm={4}><TextField {...small({ label: 'Expires', type: 'date', InputLabelProps: { shrink: true }, value: c.expiresAt, onChange: (e) => patch({ expiresAt: e.target.value }) })} /></Grid>
              </>)} />
          </Stack>
        )}

        {steps[at].key === 'documents' && (
          <Stack spacing={2}>
            {!canDocs && <Alert severity="warning" sx={{ borderRadius: '12px' }}>You cannot upload employee documents. Save the employee, then ask HR to add the documents on the profile.</Alert>}
            {canDocs && (<>
              <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 800 }}>Hiring checklist <Typography component="span" variant="caption" color="text.secondary">· {driver ? 'driver' : 'staff'}</Typography></Typography>
              <Stack spacing={1}>
                {checklist.map((item) => {
                  const file = form.files.find((f) => f.checklistKey === item.key);
                  return (
                    <Stack key={item.key} direction="row" spacing={1.5} alignItems="center" sx={{ p: 1.25, borderRadius: '12px', border: '1px solid', borderColor: file ? (t) => alpha(t.palette.success.main, 0.35) : 'divider', bgcolor: file ? (t) => alpha(t.palette.success.main, 0.04) : 'transparent' }}>
                      {file ? <CheckCircleIcon color="success" /> : <PendingIcon sx={{ color: item.required ? 'error.light' : 'text.disabled' }} />}
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography sx={{ fontSize: TYPE.body, fontWeight: 600 }}>{item.label}{item.required && <Box component="span" sx={{ color: 'error.main' }}> *</Box>}</Typography>
                        <Typography variant="caption" color="text.secondary" noWrap display="block">{file ? file.file.name : (item.required ? 'Required' : 'Recommended')}</Typography>
                      </Box>
                      {file && <IconButton size="small" aria-label={`Remove ${item.label}`} onClick={() => set((f) => ({ files: f.files.filter((x) => x.id !== file.id) }))}><DeleteIcon fontSize="small" /></IconButton>}
                      <Button size="small" variant={file ? 'text' : 'outlined'} onClick={() => pick(item)} aria-label={`${file ? 'Replace' : 'Upload'} ${item.label}`}>{file ? 'Replace' : 'Upload'}</Button>
                    </Stack>
                  );
                })}
              </Stack>
              <Box role="button" tabIndex={0} aria-label="Upload other documents"
                onClick={() => pick(null)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') pick(null); }}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)}
                onDrop={(e) => { e.preventDefault(); setDragOver(false); addFiles(e.dataTransfer.files); }}
                sx={{ p: 3, textAlign: 'center', cursor: 'pointer', borderRadius: '14px', border: '2px dashed', borderColor: dragOver ? 'primary.main' : 'divider', bgcolor: dragOver ? (t) => alpha(t.palette.primary.main, 0.05) : 'transparent', transition: '150ms' }}>
                <UploadIcon color="primary" sx={{ fontSize: 34 }} />
                <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 800 }}>Upload Documents</Typography>
                <Typography variant="body2" color="text.secondary">Drag &amp; drop other files here, or click to browse</Typography>
                <Typography variant="caption" color="text.secondary">Supported files: PDF, JPG, PNG, Word (max 10 MB per file)</Typography>
              </Box>
              {form.files.filter((f) => !f.checklistKey).map((f) => (
                <Stack key={f.id} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                  <TextField {...small({ label: 'Title', value: f.title, onChange: (e) => set((s) => ({ files: s.files.map((x) => (x.id === f.id ? { ...x, title: e.target.value } : x)) })) })} />
                  <TextField select {...small({ label: 'Type', value: f.type, sx: { ...fieldSx, minWidth: 160 }, onChange: (e) => set((s) => ({ files: s.files.map((x) => (x.id === f.id ? { ...x, type: e.target.value } : x)) })) })}>
                    {['CV', 'CERTIFICATE', 'ID_CARD', 'PASSPORT', 'MEDICAL', 'CONTRACT', 'OTHER'].map((t) => <MenuItem key={t} value={t}>{pretty(t)}</MenuItem>)}
                  </TextField>
                  <IconButton aria-label={`Remove ${f.title}`} onClick={() => set((s) => ({ files: s.files.filter((x) => x.id !== f.id) }))}><DeleteIcon fontSize="small" /></IconButton>
                </Stack>
              ))}
            </>)}
            <input ref={fileInput} hidden type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx" aria-label="Choose files"
              onChange={(e) => { addFiles(e.target.files, pendingSlot.current); e.target.value = ''; }} />
          </Stack>
        )}
      </DialogContent>

      <DialogActions sx={{ px: { xs: 2, sm: 3 }, py: 2, gap: 1, flexShrink: 0, flexWrap: 'wrap' }}>
        {creating && tried && Object.keys(errors).length > 0 && (
          <Chip size="small" color="error" variant="outlined" label={`${Object.values(errors).flat().length} item(s) to complete`} sx={{ mr: 'auto' }} />
        )}
        <Button variant="outlined" onClick={at > 0 ? () => setStep(steps[at - 1].key) : onClose} disabled={saving} sx={{ borderRadius: '10px', px: 3, height: 40, textTransform: 'none', fontWeight: 800, fontSize: TYPE.body }}>{at > 0 ? 'Back' : 'Cancel'}</Button>
        {at < steps.length - 1 && <Button variant="outlined" onClick={() => setStep(steps[at + 1].key)} disabled={saving} sx={{ borderRadius: '10px', px: 3, height: 40, textTransform: 'none', fontWeight: 800, fontSize: TYPE.body }}>Next</Button>}
        {(!creating || at === steps.length - 1) && (
          <Button variant="contained" disableElevation onClick={save} disabled={saving} startIcon={saving ? <CircularProgress size={16} color="inherit" /> : <CheckIcon />} sx={{ borderRadius: '10px', px: 3, height: 40, textTransform: 'none', fontWeight: 800, fontSize: TYPE.body }}>
            {saving ? 'Saving…' : 'Save Employee'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

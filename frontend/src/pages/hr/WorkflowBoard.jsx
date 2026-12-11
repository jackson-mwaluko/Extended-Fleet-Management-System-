/*
 * The board Onboarding and Offboarding share: figures, status tabs, filters,
 * a table with each person's checklist progress, a three-step "Start" panel
 * and a details panel to tick the checklist off.
 * `kind` is the API segment ('onboarding' | 'offboarding'); `config` carries the words and the extra fields.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Autocomplete, Box, Button, ButtonBase, Card, Checkbox, CircularProgress, Divider, Drawer, IconButton, InputAdornment, LinearProgress,
  Menu, MenuItem, Pagination, Stack, Step, StepLabel, Stepper, Tab, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/AddRounded';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/CloseRounded';
import ViewIcon from '@mui/icons-material/VisibilityOutlined';
import MoreIcon from '@mui/icons-material/MoreVertRounded';
import ProgressIcon from '@mui/icons-material/AutorenewRounded';
import DoneIcon from '@mui/icons-material/TaskAltRounded';
import LateIcon from '@mui/icons-material/ErrorOutlineRounded';
import MonthIcon from '@mui/icons-material/CalendarMonthOutlined';
import SkipIcon from '@mui/icons-material/SkipNextRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutlineRounded';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import AttachIcon from '@mui/icons-material/AttachFileRounded';
import LockIcon from '@mui/icons-material/LockOutlined';
import { api } from '../../api/client.js';
import StepDocumentDialog from '../../components/hr/StepDocumentDialog.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';

/* ── Look ───────────────────────────────────────────────────────────────── */

const card = {
  borderRadius: '18px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), backgroundImage: 'none',
  boxShadow: (t) => (t.palette.mode === 'light' ? '0 1px 2px rgba(16,24,40,.04), 0 8px 24px rgba(16,24,40,.05)' : 'none'),
};
const btn = { borderRadius: '12px', textTransform: 'none', fontWeight: 800, boxShadow: 'none', height: 44, px: 2.25 };
const field = { '& .MuiOutlinedInput-root': { borderRadius: '12px' } };
const AVATAR_COLOURS = ['#4f46e5', '#16a34a', '#db2777', '#d97706', '#0d9488', '#7c3aed', '#2563eb', '#dc2626'];
const PAGE_SIZE = 10;
const NOTES_MAX = 500;

export const STATUS = {
  NOT_STARTED: { label: 'Not Started', color: '#64748b' },
  IN_PROGRESS: { label: 'In Progress', color: '#2563eb' },
  COMPLETED: { label: 'Completed', color: '#16a34a' },
  CANCELLED: { label: 'Cancelled', color: '#9ca3af' },
};
const TASK_DONE = (t) => t.status === 'COMPLETED' || t.status === 'SKIPPED';
const PERIODS = [
  { key: 'all', label: 'All time' },
  { key: 'month', label: 'This month' },
  { key: '30', label: 'Last 30 days' },
  { key: '90', label: 'Last 90 days' },
  { key: 'year', label: 'This year' },
];
const TABS = [
  { key: 'all', label: 'All' },
  { key: 'IN_PROGRESS', label: 'In Progress' },
  { key: 'COMPLETED', label: 'Completed' },
  { key: 'overdue', label: 'Overdue' },
];

/* ── Helpers ────────────────────────────────────────────────────────────── */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDate(v) {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
export const fullName = (e) => (e ? `${e.firstName || ''} ${e.lastName || ''}`.trim() || 'Employee' : 'Employee');
const initials = (e) => fullName(e).split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
const colourFor = (id = '') => AVATAR_COLOURS[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % AVATAR_COLOURS.length];

/** Done and total tasks, and the share done. */
export function progressOf(wf) {
  const total = wf?.tasks?.length || 0;
  const done = wf?.tasks?.filter(TASK_DONE).length || 0;
  return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
}

/** Is the day inside the chosen period? */
export function inPeriod(value, period, now = new Date()) {
  if (period === 'all') return true;
  if (!value) return false;
  const d = new Date(value);
  if (period === 'month') return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  if (period === 'year') return d.getFullYear() === now.getFullYear();
  const days = Number(period);
  return now.getTime() - d.getTime() <= days * 86400000 && d.getTime() <= now.getTime() + days * 86400000;
}

const toIso = (day) => (day ? new Date(day).toISOString() : undefined);

/* ── Small pieces ───────────────────────────────────────────────────────── */

function Pill({ label, color }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6, px: 1.1, py: 0.35, borderRadius: 999, fontSize: TYPE.small, fontWeight: 800, whiteSpace: 'nowrap', color, bgcolor: alpha(color, 0.12) }}>
      <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: color }} />{label}
    </Box>
  );
}

function Initials({ employee, size = 38 }) {
  const c = colourFor(employee?.id);
  return (
    <Box aria-hidden sx={{ width: size, height: size, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', fontSize: TYPE.small, fontWeight: 850, color: c, bgcolor: alpha(c, 0.14) }}>
      {initials(employee)}
    </Box>
  );
}

function Ring({ value, color, size = 54 }) {
  return (
    <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <CircularProgress variant="determinate" value={100} size={size} thickness={5} sx={{ position: 'absolute', color: alpha(color, 0.15) }} />
      <CircularProgress variant="determinate" value={value} size={size} thickness={5} sx={{ position: 'absolute', color, '& circle': { strokeLinecap: 'round' } }} />
      <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
        <Typography sx={{ fontSize: TYPE.tiny, fontWeight: 850 }}>{value}%</Typography>
      </Box>
    </Box>
  );
}

function Figure({ icon: Icon, color, value, label, hint, ring }) {
  return (
    <Card sx={{ ...card, p: 2, display: 'flex', alignItems: 'center', gap: 1.5, minWidth: 0 }}>
      <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, 0.12) }}><Icon /></Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography sx={{ fontSize: TYPE.small, fontWeight: 750, color: 'text.secondary' }} noWrap>{label}</Typography>
        <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, lineHeight: 1.1, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
        {hint && <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }} noWrap>{hint}</Typography>}
      </Box>
      {ring != null && <Ring value={ring} color={color} />}
    </Card>
  );
}

function ProgressCell({ wf }) {
  const { done, total, pct } = progressOf(wf);
  const color = pct === 100 ? '#16a34a' : '#2563eb';
  return (
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 170 }}>
      <Typography sx={{ fontSize: TYPE.small, fontWeight: 750, color: 'text.secondary', minWidth: 36 }}>{done}/{total}</Typography>
      <LinearProgress variant="determinate" value={pct} aria-label={`${pct}% complete`}
        sx={{ flex: 1, height: 7, borderRadius: 4, bgcolor: alpha(color, 0.14), '& .MuiLinearProgress-bar': { borderRadius: 4, bgcolor: color } }} />
      <Typography sx={{ fontSize: TYPE.small, fontWeight: 800, minWidth: 36, textAlign: 'right' }}>{pct}%</Typography>
    </Stack>
  );
}

/** Search the people HR may start a workflow for. */
function EmployeePicker({ value, onChange, status }) {
  const [input, setInput] = useState('');
  const [options, setOptions] = useState([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      api.get('/hr/employees', { params: { search: input || undefined, status, limit: 30 } })
        .then((r) => live && setOptions(r.data?.data || []))
        .catch(() => live && setOptions([]))
        .finally(() => live && setLoading(false));
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [input, status]);
  return (
    <Autocomplete
      options={options} value={value} loading={loading} filterOptions={(x) => x}
      onChange={(_e, v) => onChange(v)} onInputChange={(_e, v) => setInput(v)}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      getOptionLabel={(e) => `${fullName(e)}${e.employeeNo ? ` · ${e.employeeNo}` : ''}`}
      renderInput={(p) => <TextField {...p} label="Employee *" placeholder="Search by name or number" sx={field} />}
    />
  );
}

/* ── Start panel ────────────────────────────────────────────────────────── */

const STEPS = ['Details', 'Checklist', 'Confirm'];

function StartPanel({ open, onClose, kind, config, onStarted, preset = null }) {
  const { toast } = useToast();
  const [step, setStep] = useState(0);
  const [form, setForm] = useState({});
  const [employee, setEmployee] = useState(null);
  const [template, setTemplate] = useState([]);
  const [picked, setPicked] = useState([]);
  const [custom, setCustom] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStep(0); setEmployee(preset); setCustom(''); setForm(config.blankForm());
    api.get(`/hr/${kind}/template`).then((r) => {
      const list = r.data?.data || [];
      setTemplate(list);
      setPicked(list.map((t) => ({ ...t, on: true })));
    }).catch(() => { setTemplate([]); setPicked([]); });
  }, [open, kind, config, preset]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const isDriver = employee?.staffType === 'DRIVER';
  // Driver-only steps (licence, passport) show, locked on, only for drivers.
  const visible = picked.map((t, i) => ({ ...t, i })).filter((t) => !t.driverOnly || isDriver);
  const chosen = visible.filter((t) => t.on || t.driverOnly);
  const detailsOk = Boolean(employee && config.detailsComplete(form));

  const addCustom = () => {
    const title = custom.trim();
    if (!title) return;
    setPicked((list) => [...list, { title, on: true, custom: true }]);
    setCustom('');
  };

  const start = async () => {
    setSaving(true);
    try {
      const tasks = chosen.map((t) => (t.key ? { key: t.key, title: t.title } : { title: t.title }));
      await api.post(`/hr/${kind}`, { employeeId: employee.id, ...config.payload(form), notes: form.notes?.trim() || undefined, tasks }, { _silent: true });
      toast.success(`${config.noun} started for ${fullName(employee)}`);
      onStarted();
    } catch (e) {
      toast.error(e.response?.data?.message || `Could not start the ${config.noun.toLowerCase()}`);
    } finally { setSaving(false); }
  };

  return (
    <Drawer anchor="right" open={open} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 480 }, borderTopLeftRadius: { sm: 20 }, borderBottomLeftRadius: { sm: 20 } } }}>
      <Stack sx={{ height: '100%' }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 3, pt: 2.5, pb: 1.5 }}>
          <Typography component="h2" sx={{ fontSize: TYPE.section, fontWeight: 900 }}>Start {config.noun}</Typography>
          <IconButton onClick={onClose} aria-label="Close"><CloseIcon /></IconButton>
        </Stack>
        <Stepper activeStep={step} alternativeLabel sx={{ px: 2, pb: 2 }}>
          {STEPS.map((s) => <Step key={s}><StepLabel>{s}</StepLabel></Step>)}
        </Stepper>
        <Divider />
        <Box sx={{ flex: 1, overflow: 'auto', px: 3, py: 2.5 }}>
          {step === 0 && (
            <Stack spacing={2.25}>
              <EmployeePicker value={employee} onChange={setEmployee} status={config.employeeStatus} />
              {config.renderDetails(form, set, field)}
              <TextField
                label="Notes (Optional)" multiline minRows={4} value={form.notes || ''} sx={field}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value.slice(0, NOTES_MAX) }))}
                helperText={<Box component="span" sx={{ display: 'block', textAlign: 'right' }}>{(form.notes || '').length}/{NOTES_MAX}</Box>}
              />
            </Stack>
          )}
          {step === 1 && (
            <Stack spacing={1.5}>
              <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary' }}>
                Untick what does not apply to this person, or add your own steps. {chosen.length} of {visible.length} selected.
              </Typography>
              <Box>
                {visible.map(({ i, ...t }) => (
                  <Stack key={`${t.key || 'c'}-${i}`} direction="row" alignItems="center" sx={{ py: 0.25, borderBottom: '1px solid', borderColor: 'divider' }}>
                    <Checkbox checked={t.on || t.driverOnly} disabled={t.driverOnly} inputProps={{ 'aria-label': t.title }}
                      onChange={() => setPicked((list) => list.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))} />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontSize: TYPE.body, color: t.on || t.driverOnly ? 'text.primary' : 'text.disabled' }}>{t.title}</Typography>
                      {(t.document || t.driverOnly) && (
                        <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }}>
                          {[t.document && `Needs ${t.document.title.toLowerCase()} upload`, t.driverOnly && 'Required for drivers'].filter(Boolean).join(' · ')}
                        </Typography>
                      )}
                    </Box>
                    {t.driverOnly && <LockIcon fontSize="small" sx={{ color: 'text.disabled', mr: 1 }} />}
                    {t.custom && (
                      <IconButton size="small" aria-label={`Remove ${t.title}`} onClick={() => setPicked((list) => list.filter((_x, j) => j !== i))}><DeleteIcon fontSize="small" /></IconButton>
                    )}
                  </Stack>
                ))}
              </Box>
              <Stack direction="row" spacing={1}>
                <TextField size="small" fullWidth label="Add a step" value={custom} sx={field} inputProps={{ maxLength: 200 }}
                  onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCustom(); } }} />
                <Button onClick={addCustom} disabled={!custom.trim()} sx={{ ...btn, height: 40 }} variant="outlined">Add</Button>
              </Stack>
              {!template.length && <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>The standard checklist could not be loaded; the default steps will be used if you add none.</Typography>}
            </Stack>
          )}
          {step === 2 && (
            <Stack spacing={1.5}>
              <Stack direction="row" spacing={1.5} alignItems="center">
                <Initials employee={employee} size={46} />
                <Box>
                  <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 850 }}>{fullName(employee)}</Typography>
                  <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>{employee?.employeeNo}</Typography>
                </Box>
              </Stack>
              <Divider />
              {config.summary(form).map(([k, v]) => (
                <Stack key={k} direction="row" justifyContent="space-between" spacing={2}>
                  <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary' }}>{k}</Typography>
                  <Typography sx={{ fontSize: TYPE.body, fontWeight: 750, textAlign: 'right' }}>{v}</Typography>
                </Stack>
              ))}
              <Stack direction="row" justifyContent="space-between">
                <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary' }}>Checklist</Typography>
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 750 }}>{chosen.length || template.length} steps</Typography>
              </Stack>
              {form.notes?.trim() && (
                <Box sx={{ p: 1.5, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.04) }}>
                  <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary', whiteSpace: 'pre-wrap' }}>{form.notes.trim()}</Typography>
                </Box>
              )}
            </Stack>
          )}
        </Box>
        <Divider />
        <Stack direction="row" spacing={1.5} justifyContent="flex-end" sx={{ px: 3, py: 2 }}>
          {step === 0
            ? <Button onClick={onClose} sx={btn} variant="outlined" color="inherit">Cancel</Button>
            : <Button onClick={() => setStep((s) => s - 1)} sx={btn} variant="outlined" color="inherit">Back</Button>}
          {step < 2
            ? <Button variant="contained" sx={btn} disabled={step === 0 ? !detailsOk : !chosen.length} onClick={() => setStep((s) => s + 1)}>Next</Button>
            : <Button variant="contained" sx={btn} disabled={saving} onClick={start}>{saving ? 'Starting…' : `Start ${config.noun}`}</Button>}
        </Stack>
      </Stack>
    </Drawer>
  );
}

/* ── Details panel ──────────────────────────────────────────────────────── */

/** Open a stored document: private HR files come through the API, fleet scans by their link. */
export async function openDocument(doc) {
  if (!doc?.fileUrl) return;
  if (/^https?:\/\//i.test(doc.fileUrl)) { window.open(doc.fileUrl, '_blank', 'noopener'); return; }
  const tab = window.open('', '_blank');
  try {
    const { data } = await api.get(doc.fileUrl.replace(/^\/api/, ''), { responseType: 'blob' });
    const url = URL.createObjectURL(data);
    if (tab) tab.location.href = url; else window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) {
    if (tab) tab.close();
    throw e;
  }
}

function DetailsPanel({ wf, kind, config, onClose, onChanged, onCancel }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(null);
  const [uploading, setUploading] = useState(null);
  if (!wf) return null;
  const isDriver = wf.employee?.staffType === 'DRIVER';
  const view = (doc) => openDocument(doc).catch(() => toast.error('Could not open the document'));
  const { done, total, pct } = progressOf(wf);
  const open = wf.status !== 'COMPLETED' && wf.status !== 'CANCELLED';

  const setTask = async (task, status) => {
    setBusy(task.id);
    try {
      const { data } = await api.patch(`/hr/${kind}/${wf.id}/tasks/${task.id}`, { status }, { _silent: true });
      onChanged(data.data);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not update the step'); } finally { setBusy(null); }
  };

  return (
    <Drawer anchor="right" open={Boolean(wf)} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 500 }, borderTopLeftRadius: { sm: 20 }, borderBottomLeftRadius: { sm: 20 } } }}>
      <Stack sx={{ height: '100%' }}>
        <Stack direction="row" alignItems="flex-start" justifyContent="space-between" sx={{ px: 3, pt: 2.5, pb: 2 }}>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
            <Initials employee={wf.employee} size={48} />
            <Box sx={{ minWidth: 0 }}>
              <Typography component="h2" sx={{ fontSize: TYPE.section, fontWeight: 900 }} noWrap>{fullName(wf.employee)}</Typography>
              <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }} noWrap>
                {[wf.employee?.position?.title, wf.employee?.department?.name, wf.employee?.employeeNo].filter(Boolean).join(' · ')}
              </Typography>
            </Box>
          </Stack>
          <IconButton onClick={onClose} aria-label="Close"><CloseIcon /></IconButton>
        </Stack>
        <Box sx={{ px: 3, pb: 2 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
            <Pill {...(STATUS[wf.status] || STATUS.NOT_STARTED)} />
            {wf.overdue && <Pill label="Overdue" color="#dc2626" />}
          </Stack>
          <Stack direction="row" spacing={3} sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
            {config.facts(wf).map(([k, v]) => (
              <Box key={k}>
                <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary', fontWeight: 700 }}>{k}</Typography>
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 750 }}>{v}</Typography>
              </Box>
            ))}
          </Stack>
          <ProgressCell wf={wf} />
          <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary', mt: 0.5 }}>{done} of {total} steps done</Typography>
        </Box>
        <Divider />
        <Box sx={{ flex: 1, overflow: 'auto', px: 2, py: 1 }}>
          {wf.tasks?.map((t) => {
            const skipped = t.status === 'SKIPPED';
            const doneTask = t.status === 'COMPLETED';
            const need = t.requirement;
            const waitingForFile = Boolean(need && !t.document && !doneTask);
            const box = (
              <Checkbox checked={doneTask} disabled={!open || busy === t.id || skipped || waitingForFile} inputProps={{ 'aria-label': t.title }}
                onChange={() => setTask(t, doneTask ? 'PENDING' : 'COMPLETED')} />
            );
            return (
              <Stack key={t.id} direction="row" alignItems="center" spacing={0.5} sx={{ py: 0.5, borderBottom: '1px solid', borderColor: 'divider' }}>
                {waitingForFile && open ? <Tooltip title={`Upload the ${need.title.toLowerCase()} to tick this off`}><span>{box}</span></Tooltip> : box}
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: TYPE.body, textDecoration: doneTask || skipped ? 'line-through' : 'none', color: doneTask || skipped ? 'text.secondary' : 'text.primary' }}>{t.title}</Typography>
                  {(skipped || t.completedAt) && (
                    <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }}>{skipped ? 'Skipped' : `Done ${fmtDate(t.completedAt)}`}</Typography>
                  )}
                  {t.document && (
                    <ButtonBase onClick={() => view(t.document)} aria-label={`Open ${t.document.title}`}
                      sx={{ mt: 0.5, maxWidth: '100%', display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.35, borderRadius: '8px', fontSize: TYPE.tiny, fontWeight: 750, color: 'primary.main', bgcolor: (th) => alpha(th.palette.primary.main, 0.08) }}>
                      <AttachIcon sx={{ fontSize: 14 }} />
                      <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {[t.document.fileName, t.document.description, t.document.expiresAt && `expires ${fmtDate(t.document.expiresAt)}`].filter(Boolean).join(' · ')}
                      </Box>
                    </ButtonBase>
                  )}
                  {waitingForFile && (
                    <Typography sx={{ fontSize: TYPE.tiny, color: need.required ? 'error.main' : 'text.secondary' }}>
                      Needs {need.title.toLowerCase()}{need.required ? ' (required)' : ''}
                    </Typography>
                  )}
                </Box>
                {open && need && !skipped && (
                  <Tooltip title={t.document ? 'Upload a newer copy' : `Upload ${need.title.toLowerCase()}`}>
                    <IconButton size="small" color={t.document ? 'default' : 'primary'} aria-label={`Upload ${need.title}`} onClick={() => setUploading(t)}>
                      <UploadIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                )}
                {open && !doneTask && t.canSkip !== false && (
                  <Tooltip title={skipped ? 'Bring back' : 'Skip — does not apply'}>
                    <span>
                      <IconButton size="small" disabled={busy === t.id} aria-label={skipped ? `Bring back ${t.title}` : `Skip ${t.title}`}
                        onClick={() => setTask(t, skipped ? 'PENDING' : 'SKIPPED')}>
                        <SkipIcon fontSize="small" sx={{ transform: skipped ? 'scaleX(-1)' : 'none' }} />
                      </IconButton>
                    </span>
                  </Tooltip>
                )}
              </Stack>
            );
          })}
          {wf.notes && (
            <Box sx={{ m: 1, mt: 2, p: 1.5, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.text.primary, 0.04) }}>
              <Typography sx={{ fontSize: TYPE.tiny, fontWeight: 800, color: 'text.secondary' }}>Notes</Typography>
              <Typography sx={{ fontSize: TYPE.small, whiteSpace: 'pre-wrap' }}>{wf.notes}</Typography>
            </Box>
          )}
        </Box>
        <StepDocumentDialog
          open={Boolean(uploading)} task={uploading} isDriver={isDriver} onClose={() => setUploading(null)}
          uploadUrl={uploading ? `/hr/${kind}/${wf.id}/tasks/${uploading.id}/document` : ''}
          onUploaded={(next, fleetSynced) => {
            toast.success(fleetSynced ? `${uploading.requirement.title} saved — the fleet profile and Compliance have it too` : `${uploading.requirement.title} saved`);
            setUploading(null);
            onChanged(next);
          }}
        />
        {open && (
          <>
            <Divider />
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 3, py: 2 }}>
              <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>{pct}% complete</Typography>
              <Button color="error" sx={btn} onClick={() => onCancel(wf)}>Cancel {config.noun.toLowerCase()}</Button>
            </Stack>
          </>
        )}
      </Stack>
    </Drawer>
  );
}

/* ── Page ───────────────────────────────────────────────────────────────── */

export default function WorkflowBoard({ kind, config }) {
  const { toast } = useToast();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('all');
  const [search, setSearch] = useState('');
  const [dept, setDept] = useState('');
  const [status, setStatus] = useState('');
  const [period, setPeriod] = useState('all');
  const [page, setPage] = useState(1);
  const [startOpen, setStartOpen] = useState(false);
  const [preset, setPreset] = useState(null);
  const [searchParams, setSearchParams] = useSearchParams();
  // ?start=<employeeId> (from an employee's profile) opens the start panel for them.
  useEffect(() => {
    const employeeId = searchParams.get('start');
    if (!employeeId) return;
    const next = new URLSearchParams(searchParams); next.delete('start'); setSearchParams(next, { replace: true });
    api.get(`/hr/employees/${employeeId}`, { _silent: true }).then((r) => { setPreset(r.data?.data || null); setStartOpen(true); }).catch(() => setStartOpen(true));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [active, setActive] = useState(null);
  const [menu, setMenu] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { setItems((await api.get(`/hr/${kind}`)).data?.data || []); }
    catch { setItems([]); toast.error(`Could not load ${kind}`); }
    finally { setLoading(false); }
  }, [kind, toast]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPage(1); }, [tab, search, dept, status, period]);

  const openWorkflow = async (wf) => {
    setActive(wf);
    try { setActive((await api.get(`/hr/${kind}/${wf.id}`)).data.data); } catch { /* keep the row we have */ }
  };
  const changed = (wf) => {
    setActive(wf);
    setItems((list) => list.map((w) => (w.id === wf.id ? wf : w)));
  };
  const cancel = async (wf) => {
    if (!window.confirm(`Cancel the ${config.noun.toLowerCase()} for ${fullName(wf.employee)}?`)) return;
    try {
      await api.post(`/hr/${kind}/${wf.id}/cancel`, {}, { _silent: true });
      toast.success(`${config.noun} cancelled`);
      setActive(null); load();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not cancel'); }
  };

  const now = new Date();
  const live = items.filter((w) => w.status !== 'CANCELLED');
  const counts = {
    all: items.length,
    IN_PROGRESS: items.filter((w) => w.status === 'IN_PROGRESS').length,
    COMPLETED: items.filter((w) => w.status === 'COMPLETED').length,
    overdue: items.filter((w) => w.overdue).length,
  };
  const thisMonth = items.filter((w) => inPeriod(config.dateOf(w) || w.createdAt, 'month', now)).length;
  const inProgressShare = live.length ? Math.round((counts.IN_PROGRESS / live.length) * 100) : 0;

  const departments = useMemo(
    () => [...new Set(items.map((w) => w.employee?.department?.name).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [items],
  );

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((w) => {
      if (tab === 'overdue' ? !w.overdue : tab !== 'all' && w.status !== tab) return false;
      if (status && w.status !== status) return false;
      if (dept && w.employee?.department?.name !== dept) return false;
      if (!inPeriod(config.dateOf(w) || w.createdAt, period)) return false;
      if (!q) return true;
      const hay = [fullName(w.employee), w.employee?.employeeNo, w.employee?.position?.title, ...(w.tasks || []).map((t) => t.title)].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [items, tab, status, dept, period, search, config]);

  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const HeroIcon = config.icon;

  return (
    <Box>
      {/* Hero */}
      <Card sx={{ ...card, p: { xs: 2.5, md: 3 }, mb: 2.5, position: 'relative', overflow: 'hidden', background: (t) => `linear-gradient(120deg, ${alpha(t.palette.primary.main, 0.1)}, ${alpha(t.palette.primary.main, 0.02)} 60%)` }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} justifyContent="space-between">
          <Stack direction="row" spacing={2} alignItems="center">
            <Box sx={{ width: 64, height: 64, flexShrink: 0, borderRadius: '16px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.background.paper, 0.85), boxShadow: '0 4px 14px rgba(79,70,229,.15)' }}>
              <HeroIcon sx={{ fontSize: 34 }} />
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.025em', lineHeight: 1.15 }}>{config.title}</Typography>
              <Typography color="text.secondary" sx={{ fontSize: TYPE.lede }}>{config.lede}</Typography>
            </Box>
          </Stack>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setPreset(null); setStartOpen(true); }} sx={{ ...btn, alignSelf: { xs: 'flex-start', md: 'center' } }}>Start {config.noun}</Button>
        </Stack>
      </Card>

      {/* Figures */}
      <Box sx={{ display: 'grid', gap: 2, mb: 2.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(4, 1fr)' } }}>
        <Figure icon={ProgressIcon} color="#2563eb" label="In Progress" value={counts.IN_PROGRESS} hint={`of ${live.length} active`} ring={inProgressShare} />
        <Figure icon={DoneIcon} color="#16a34a" label="Completed" value={counts.COMPLETED} hint="Checklist finished" />
        <Figure icon={LateIcon} color="#dc2626" label="Overdue" value={counts.overdue} hint={config.overdueHint} />
        <Figure icon={MonthIcon} color="#7c3aed" label="This Month" value={thisMonth} hint={config.monthHint} />
      </Box>

      <Card sx={{ ...card }}>
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" allowScrollButtonsMobile sx={{ px: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
          {TABS.map((t) => (
            <Tab key={t.key} value={t.key} sx={{ textTransform: 'none', fontWeight: 800, fontSize: TYPE.body }}
              label={(
                <Stack direction="row" spacing={1} alignItems="center">
                  <span>{t.key === 'all' ? `All ${config.plural}` : t.label}</span>
                  <Box component="span" sx={{ px: 0.9, borderRadius: 999, fontSize: TYPE.tiny, fontWeight: 850, bgcolor: (th) => alpha(th.palette.text.primary, 0.07) }}>{counts[t.key]}</Box>
                </Stack>
              )} />
          ))}
        </Tabs>

        {/* Filters */}
        <Box sx={{ p: 2, display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: '2fr 1fr 1fr 1fr' } }}>
          <TextField size="small" placeholder="Search employee, job title or checklist…" value={search} onChange={(e) => setSearch(e.target.value)} sx={field}
            inputProps={{ 'aria-label': 'Search' }} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
          <TextField select size="small" label="Department" value={dept} onChange={(e) => setDept(e.target.value)} sx={field}>
            <MenuItem value="">All departments</MenuItem>
            {departments.map((d) => <MenuItem key={d} value={d}>{d}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={field}>
            <MenuItem value="">All statuses</MenuItem>
            {Object.entries(STATUS).map(([k, v]) => <MenuItem key={k} value={k}>{v.label}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Period" value={period} onChange={(e) => setPeriod(e.target.value)} sx={field}>
            {PERIODS.map((p) => <MenuItem key={p.key} value={p.key}>{p.label}</MenuItem>)}
          </TextField>
        </Box>

        {/* Table */}
        <TableContainer>
          <Table sx={{ minWidth: 820, '& th': { fontSize: TYPE.small, fontWeight: 800, color: 'text.secondary', whiteSpace: 'nowrap' }, '& td': { fontSize: TYPE.body } }}>
            <TableHead>
              <TableRow>
                <TableCell>Employee</TableCell>
                <TableCell>Job Title</TableCell>
                <TableCell>{config.dateLabel}</TableCell>
                <TableCell>Progress</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loading && (
                <TableRow><TableCell colSpan={6} align="center" sx={{ py: 6 }}><CircularProgress size={28} /></TableCell></TableRow>
              )}
              {!loading && !shown.length && (
                <TableRow>
                  <TableCell colSpan={6} align="center" sx={{ py: 6 }}>
                    <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 800 }}>{items.length ? 'Nothing matches these filters' : `No ${config.plural.toLowerCase()} yet`}</Typography>
                    <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>{items.length ? 'Try another tab or clear a filter.' : `Start ${config.article} ${config.noun.toLowerCase()} to create its checklist.`}</Typography>
                  </TableCell>
                </TableRow>
              )}
              {!loading && shown.map((wf) => {
                const st = STATUS[wf.status] || STATUS.NOT_STARTED;
                return (
                  <TableRow key={wf.id} hover sx={{ cursor: 'pointer' }} onClick={() => openWorkflow(wf)}>
                    <TableCell>
                      <Stack direction="row" spacing={1.25} alignItems="center">
                        <Initials employee={wf.employee} />
                        <Box sx={{ minWidth: 0 }}>
                          <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }} noWrap>{fullName(wf.employee)}</Typography>
                          <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }} noWrap>{[wf.employee?.employeeNo, wf.employee?.department?.name].filter(Boolean).join(' · ')}</Typography>
                        </Box>
                      </Stack>
                    </TableCell>
                    <TableCell>{wf.employee?.position?.title || '—'}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(config.dateOf(wf))}</TableCell>
                    <TableCell><ProgressCell wf={wf} /></TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.75} alignItems="center">
                        <Pill {...st} />
                        {wf.overdue && <Pill label="Overdue" color="#dc2626" />}
                      </Stack>
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                      <Tooltip title="View checklist"><IconButton size="small" aria-label={`View ${fullName(wf.employee)}`} onClick={() => openWorkflow(wf)}><ViewIcon fontSize="small" /></IconButton></Tooltip>
                      <IconButton size="small" aria-label={`More for ${fullName(wf.employee)}`} onClick={(e) => setMenu({ anchor: e.currentTarget, wf })}><MoreIcon fontSize="small" /></IconButton>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1.75, borderTop: '1px solid', borderColor: 'divider' }}>
          <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>
            {rows.length ? `Showing ${(page - 1) * PAGE_SIZE + 1} – ${Math.min(page * PAGE_SIZE, rows.length)} of ${rows.length} records` : 'No records'}
          </Typography>
          {pages > 1 && <Pagination count={pages} page={page} onChange={(_e, p) => setPage(p)} shape="rounded" color="primary" size="small" />}
        </Stack>
      </Card>

      <Menu anchorEl={menu?.anchor} open={Boolean(menu)} onClose={() => setMenu(null)}>
        <MenuItem onClick={() => { const { wf } = menu; setMenu(null); openWorkflow(wf); }}>View checklist</MenuItem>
        {menu && menu.wf.status !== 'COMPLETED' && menu.wf.status !== 'CANCELLED' && (
          <MenuItem sx={{ color: 'error.main' }} onClick={() => { const { wf } = menu; setMenu(null); cancel(wf); }}>Cancel {config.noun.toLowerCase()}</MenuItem>
        )}
      </Menu>

      <StartPanel open={startOpen} preset={preset} onClose={() => setStartOpen(false)} kind={kind} config={config} onStarted={() => { setStartOpen(false); load(); }} />
      <DetailsPanel wf={active} kind={kind} config={config} onClose={() => setActive(null)} onChanged={changed} onCancel={cancel} />
    </Box>
  );
}

export { toIso };

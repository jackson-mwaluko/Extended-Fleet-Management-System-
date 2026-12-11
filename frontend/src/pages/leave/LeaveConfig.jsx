/*
 * Leave Configuration: leave types, policies, work calendars, holidays and
 * delegations. Each tab is a card with its count, a search, a "New …" button
 * and a table whose rows have a menu (edit, activate / deactivate, remove).
 * Leave types get their own dialog with an icon picker, a colour, the paid
 * switch and a description; the icon is kept per company (/leave/type-icons).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, ButtonBase, Card, Dialog, DialogActions, DialogContent, IconButton, InputAdornment, LinearProgress, ListItemIcon, ListItemText, Menu, MenuItem,
  Stack, Switch, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import CalendarIcon from '@mui/icons-material/EventNoteOutlined';
import MedicalIcon from '@mui/icons-material/MedicalServicesOutlined';
import MotherIcon from '@mui/icons-material/PregnantWomanOutlined';
import FamilyIcon from '@mui/icons-material/FamilyRestroomOutlined';
import HeartIcon from '@mui/icons-material/FavoriteBorderOutlined';
import PlaneIcon from '@mui/icons-material/FlightTakeoffOutlined';
import StudyIcon from '@mui/icons-material/SchoolOutlined';
import HomeIcon from '@mui/icons-material/HomeOutlined';
import BeachIcon from '@mui/icons-material/BeachAccessOutlined';
import StarIcon from '@mui/icons-material/StarBorderOutlined';
import MoreHIcon from '@mui/icons-material/MoreHorizRounded';
import MoreVIcon from '@mui/icons-material/MoreVertRounded';
import YesIcon from '@mui/icons-material/CheckCircleOutline';
import NoIcon from '@mui/icons-material/CancelOutlined';
import CheckIcon from '@mui/icons-material/CheckRounded';
import CloseIcon from '@mui/icons-material/CloseRounded';
import SearchIcon from '@mui/icons-material/SearchRounded';
import AddIcon from '@mui/icons-material/AddRounded';
import EditIcon from '@mui/icons-material/EditOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import ToggleIcon from '@mui/icons-material/ToggleOnOutlined';
import PolicyIcon from '@mui/icons-material/PolicyOutlined';
import WorkCalIcon from '@mui/icons-material/DateRangeOutlined';
import HolidayIcon from '@mui/icons-material/UmbrellaOutlined';
import DelegateIcon from '@mui/icons-material/SupervisorAccountOutlined';
import TypeIcon from '@mui/icons-material/CategoryOutlined';
import HeroIcon from '@mui/icons-material/EventAvailableOutlined';
import LeafIcon from '@mui/icons-material/SpaOutlined';
import PrevIcon from '@mui/icons-material/ChevronLeftRounded';
import NextIcon from '@mui/icons-material/ChevronRightRounded';
import RefreshIcon from '@mui/icons-material/AutorenewRounded';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';

/* ── Look ───────────────────────────────────────────────────────────────── */

const card = {
  borderRadius: '18px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), backgroundImage: 'none',
  boxShadow: (t) => (t.palette.mode === 'light' ? '0 1px 2px rgba(16,24,40,.04), 0 8px 24px rgba(16,24,40,.05)' : 'none'),
};
const btn = { borderRadius: '12px', textTransform: 'none', fontWeight: 800, boxShadow: 'none', height: 44, px: 2.25 };
const field = { '& .MuiOutlinedInput-root': { borderRadius: '12px' } };

export const ICONS = {
  calendar: ['Calendar', CalendarIcon], medical: ['Medical', MedicalIcon], mother: ['Maternity', MotherIcon], family: ['Family', FamilyIcon], heart: ['Compassion', HeartIcon],
  plane: ['Travel', PlaneIcon], study: ['Study', StudyIcon], home: ['Home', HomeIcon], beach: ['Holiday', BeachIcon], star: ['Special', StarIcon],
};
const FIRST_ICONS = ['calendar', 'medical', 'plane', 'family', 'heart'];

export const COLOURS = [
  ['Purple', '#7c3aed'], ['Indigo', '#4f46e5'], ['Blue', '#2563eb'], ['Teal', '#0d9488'], ['Green', '#16a34a'],
  ['Amber', '#d97706'], ['Orange', '#ea580c'], ['Red', '#dc2626'], ['Pink', '#db2777'], ['Slate', '#475569'],
];

/** An icon for a type with none saved, from its name. */
export function guessIcon(name = '') {
  const n = name.toLowerCase();
  if (/sick|medical|hospital|health/.test(n)) return 'medical';
  if (/matern|pregnan/.test(n)) return 'mother';
  if (/patern|family|child|parent/.test(n)) return 'family';
  if (/bereave|compassion|funeral|death/.test(n)) return 'heart';
  if (/unpaid|travel|trip/.test(n)) return 'plane';
  if (/study|exam|school|training/.test(n)) return 'study';
  if (/home|remote/.test(n)) return 'home';
  if (/holiday|vacation/.test(n)) return 'beach';
  return 'calendar';
}

/* ── Days per year ─────────────────────────────────────────────────────── */

export const EARN_OPTIONS = [
  ['MONTHLY', 'Every month worked, from the start date'],
  ['ANNUAL', 'Full amount each year, from day one'],
];
const round2 = (n) => Math.round(n * 100) / 100;

/** "28 days" / "2.33 a month from start date" for a leave type's rule. */
export function ruleText(rule) {
  if (!rule || !(Number(rule.perYear) > 0)) return { days: '—', earned: 'Not set' };
  const perYear = Number(rule.perYear);
  const days = `${round2(perYear)} ${perYear === 1 ? 'day' : 'days'}`;
  const who = rule.genderEligibility === 'FEMALE' ? ' · women' : rule.genderEligibility === 'MALE' ? ' · men' : '';
  if (rule.frequency === 'MONTHLY') return { days, earned: `${round2(perYear / 12)} a month from start date${who}` };
  return { days, earned: `Full amount each year${who}` };
}

/**
 * Tanzania's legal minimums (Employment and Labour Relations Act, 2004), offered
 * as a starting point when a type's name matches. HR decides what applies.
 */
export function legalSuggestion(name = '') {
  const n = name.toLowerCase();
  if (/annual|vacation/.test(n)) return { entitledDays: 28, accrualFrequency: 'MONTHLY', genderEligibility: '', note: '28 days a year, earned monthly (2.33 a month).' };
  if (/sick|medical/.test(n)) return { entitledDays: 126, accrualFrequency: 'ANNUAL', genderEligibility: '', note: '126 days in each 36-month cycle: 63 on full pay, 63 on half pay.' };
  if (/matern/.test(n)) return { entitledDays: 84, accrualFrequency: 'ANNUAL', genderEligibility: 'FEMALE', note: '84 days (100 for more than one child).' };
  if (/patern/.test(n)) return { entitledDays: 3, accrualFrequency: 'ANNUAL', genderEligibility: 'MALE', note: '3 days, within 7 days of the birth.' };
  if (/compassion|bereave|funeral/.test(n)) return { entitledDays: 4, accrualFrequency: 'ANNUAL', genderEligibility: '', note: '4 days a year.' };
  return null;
}

/** "Compassionate Leave" → "CL". */
export const suggestCode = (name = '') => name.trim().split(/\s+/).filter(Boolean).map((w) => w[0]).join('').toUpperCase().slice(0, 6);

function TypeBadge({ icon, color, size = 40 }) {
  const Icon = (ICONS[icon] || ICONS.calendar)[1];
  const c = color || '#7c3aed';
  return <Box sx={{ width: size, height: size, flexShrink: 0, borderRadius: '12px', display: 'grid', placeItems: 'center', color: c, bgcolor: alpha(c, 0.13) }}><Icon sx={{ fontSize: size * 0.55 }} /></Box>;
}

function Status({ active }) {
  return (
    <Box component="span" sx={{ px: 1.25, py: 0.4, borderRadius: '8px', fontSize: TYPE.lede, fontWeight: 800, color: active ? 'success.dark' : 'text.secondary', bgcolor: (t) => alpha(active ? t.palette.success.main : t.palette.text.primary, active ? 0.13 : 0.07) }}>
      {active ? 'Active' : 'Inactive'}
    </Box>
  );
}

function YesNo({ value }) {
  return (
    <Stack direction="row" spacing={0.75} alignItems="center">
      {value ? <YesIcon sx={{ color: 'success.main', fontSize: 20 }} /> : <NoIcon sx={{ color: 'error.main', fontSize: 20 }} />}
      <Typography variant="body2" fontWeight={650}>{value ? 'Yes' : 'No'}</Typography>
    </Stack>
  );
}

const Pill = ({ children, tone = 'primary' }) => (
  <Box component="span" sx={{ display: 'inline-block', px: 1, py: 0.25, mr: 0.5, mb: 0.25, borderRadius: '8px', fontSize: TYPE.small, fontWeight: 750, color: `${tone}.dark`, bgcolor: (t) => alpha(t.palette[tone].main, 0.12) }}>{children}</Box>
);

/* ── What each tab holds ───────────────────────────────────────────────── */

const WEEKDAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']];
const day = (v) => (v ? new Date(v).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const cap = (s) => (s ? String(s).charAt(0) + String(s).slice(1).toLowerCase() : '—');
function f(name, label, type = 'text', opts = {}) { return { name, label, type, ...opts }; }

const RESOURCES = [
  {
    key: 'types', endpoint: '/leave/types', label: 'Leave Types', one: 'Leave Type', noun: 'leave types', icon: TypeIcon,
    subtitle: 'Leave categories configured for your organisation.',
    search: (r) => `${r.name} ${r.code || ''} ${r.description || ''}`,
  },
  {
    key: 'policies', endpoint: '/leave/policies', label: 'Policies', one: 'Policy', noun: 'policies', icon: PolicyIcon,
    subtitle: 'Entitlement, notice, carry-forward and approval rules for each leave type.',
    search: (r) => `${r.name} ${r.leaveType?.name || ''}`,
    columns: [
      ['Policy', (r, x) => <Stack direction="row" spacing={1.5} alignItems="center"><TypeBadge icon={x.iconOf(r.leaveTypeId, r.leaveType?.name)} color={x.colorOf(r.leaveTypeId)} size={36} /><Box><Typography fontWeight={750}>{r.name}</Typography><Typography variant="caption" color="text.secondary">{r.leaveType?.name || '—'}</Typography></Box></Stack>],
      ['Entitled', (r) => (r.entitledDays != null ? `${r.entitledDays} days / year` : '—')],
      ['Earned', (r) => ruleText({ perYear: r.entitledDays, frequency: r.accrualFrequency, genderEligibility: r.genderEligibility }).earned],
      ['Approvals', (r) => <>{r.requiresManagerApproval && <Pill>Manager</Pill>}{r.requiresHrApproval && <Pill tone="secondary">HR</Pill>}{r.requiresFinalApproval && <Pill tone="warning">Final</Pill>}{!r.requiresManagerApproval && !r.requiresHrApproval && !r.requiresFinalApproval && '—'}</>],
    ],
    sections: [
      ['Policy', [f('name', 'Policy name', 'text', { required: true }), f('leaveTypeId', 'Leave type', 'select', { required: true, source: 'leaveTypes' })]],
      ['Entitlement', [f('entitledDays', 'Entitled days per year', 'number'), f('accrualFrequency', 'How the days are earned', 'select', { options: [['MONTHLY', 'Every month worked, from the start date'], ['ANNUAL', 'Full amount each year, from day one']] }), f('carryForwardLimit', 'Carry-forward limit (days)', 'number'), f('carryForwardExpiryMonths', 'Carry-forward expires after (months)', 'number')]],
      ['Request rules', [f('minNoticeDays', 'Minimum notice (days)', 'number'), f('maxConsecutiveDays', 'Maximum consecutive days', 'number'), f('minRequestDays', 'Minimum request (days)', 'number'), f('genderEligibility', 'Only for', 'select', { options: [['', 'Everyone'], ['MALE', 'Men'], ['FEMALE', 'Women']] }), f('approvalSlaHours', 'Approval deadline (hours)', 'number')]],
      ['Options', [f('allowHalfDay', 'Allow half days', 'switch'), f('requiresDocument', 'Needs a supporting document', 'switch'), f('probationRestricted', 'Not during probation', 'switch'), f('includeWeekends', 'Count weekends', 'switch'), f('includePublicHolidays', 'Count public holidays', 'switch'), f('allowNegativeBalance', 'Allow a negative balance', 'switch'), f('encashable', 'Can be paid out', 'switch')]],
      ['Approvals', [f('requiresManagerApproval', 'Manager approves', 'switch'), f('requiresHrApproval', 'HR approves', 'switch'), f('requiresFinalApproval', 'Final approval', 'switch')]],
    ],
    defaults: { allowHalfDay: true, requiresManagerApproval: true, accrualFrequency: 'ANNUAL' },
  },
  {
    key: 'work-calendars', endpoint: '/leave/work-calendars', label: 'Work Calendars', one: 'Work Calendar', noun: 'calendars', icon: WorkCalIcon,
    subtitle: 'Which days count as working days when leave is calculated.',
    search: (r) => r.name,
    columns: [
      ['Calendar', (r) => <Typography fontWeight={750}>{r.name}</Typography>],
      ['Working days', (r) => <Stack direction="row" spacing={0.5}>{WEEKDAYS.map(([n, l]) => <Box key={n} sx={{ width: 34, py: 0.4, textAlign: 'center', borderRadius: '8px', fontSize: TYPE.small, fontWeight: 800, color: (r.workingDays || []).includes(n) ? 'primary.contrastText' : 'text.disabled', bgcolor: (t) => ((r.workingDays || []).includes(n) ? t.palette.primary.main : alpha(t.palette.text.primary, 0.05)) }}>{l}</Box>)}</Stack>],
      ['Default', (r) => <YesNo value={r.isDefault} />],
    ],
    sections: [['Calendar', [f('name', 'Calendar name', 'text', { required: true }), f('workingDays', 'Working days', 'weekdays'), f('isDefault', 'Default calendar', 'switch')]]],
    defaults: { workingDays: [1, 2, 3, 4, 5] },
  },
  {
    key: 'holidays', endpoint: '/leave/holidays', label: 'Holidays', one: 'Holiday', noun: 'holidays', icon: HolidayIcon,
    subtitle: 'Public and company holidays that are not counted as leave.',
    search: (r) => `${r.name} ${r.type || ''}`,
    columns: [
      ['Holiday', (r) => <Typography fontWeight={750}>{r.name}</Typography>],
      ['Date', (r) => day(r.date)],
      ['Type', (r) => <Pill tone={r.type === 'PUBLIC' ? 'primary' : r.type === 'COMPANY' ? 'success' : 'warning'}>{cap(r.type)}</Pill>],
      ['Repeats yearly', (r) => <YesNo value={r.isRecurring} />],
    ],
    sections: [['Holiday', [f('name', 'Holiday name', 'text', { required: true }), f('date', 'Date', 'date', { required: true }), f('type', 'Type', 'select', { options: [['PUBLIC', 'Public'], ['COMPANY', 'Company'], ['REGIONAL', 'Regional']] }), f('isRecurring', 'Repeats every year', 'switch')]]],
    defaults: { type: 'PUBLIC' },
  },
  {
    key: 'delegations', endpoint: '/leave/delegations', label: 'Delegations', one: 'Delegation', noun: 'delegations', icon: DelegateIcon,
    subtitle: 'Who approves leave on your behalf while you are away.',
    search: (r, x) => `${x.userName(r.delegateId)} ${r.reason || ''}`,
    columns: [
      ['Delegate', (r, x) => <Typography fontWeight={750}>{x.userName(r.delegateId)}</Typography>],
      ['From', (r) => day(r.startDate)],
      ['To', (r) => day(r.endDate)],
      ['Reason', (r) => r.reason || '—'],
    ],
    sections: [['Delegation', [f('delegateId', 'Delegate to', 'select', { required: true, source: 'users' }), f('startDate', 'From', 'date', { required: true }), f('endDate', 'To', 'date', { required: true }), f('reason', 'Reason')]]],
    noEdit: true,
    noStatus: true,
  },
];

/* ── Dialogs ────────────────────────────────────────────────────────────── */

function DialogHead({ icon: Icon, title, subtitle, onClose }) {
  return (
    <Stack direction="row" spacing={2} alignItems="flex-start" sx={{ p: 3, pb: 2 }}>
      <Box sx={{ width: 56, height: 56, flexShrink: 0, borderRadius: '16px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><Icon sx={{ fontSize: 30 }} /></Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography id="config-dialog-title" sx={{ fontWeight: 850, fontSize: TYPE.section }}>{title}</Typography>
        <Typography variant="body2" color="text.secondary">{subtitle}</Typography>
      </Box>
      <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
    </Stack>
  );
}

function DialogFoot({ onClose, onSave, saving, label }) {
  return (
    <DialogActions sx={{ px: 3, py: 2, borderTop: '1px solid', borderColor: 'divider' }}>
      <Button variant="outlined" onClick={onClose} sx={{ ...btn, color: 'text.primary', borderColor: 'divider' }}>Cancel</Button>
      <Button variant="contained" onClick={onSave} disabled={saving} startIcon={<CheckIcon />} sx={btn}>{saving ? 'Saving…' : label}</Button>
    </DialogActions>
  );
}

/** Create or edit a leave type: name, code, icon, colour, paid, description. */
function LeaveTypeDialog({ initial, rule, onClose, onSaved }) {
  const { toast } = useToast();
  const editing = Boolean(initial?.id);
  const [form, setForm] = useState({
    name: initial?.name || '', code: initial?.code || '', description: initial?.description || '',
    colorHex: initial?.colorHex || COLOURS[0][1], isPaid: initial?.isPaid ?? true, icon: initial?.icon || 'calendar',
  });
  const [days, setDays] = useState({
    entitledDays: rule?.perYear != null ? String(rule.perYear) : '',
    accrualFrequency: rule?.frequency === 'MONTHLY' ? 'MONTHLY' : rule ? 'ANNUAL' : 'MONTHLY',
    genderEligibility: rule?.genderEligibility || '',
  });
  const [codeTouched, setCodeTouched] = useState(editing);
  const [allIcons, setAllIcons] = useState(!FIRST_ICONS.includes(form.icon));
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((s) => ({ ...s, [k]: v }));
  const custom = !COLOURS.some(([, hex]) => hex.toLowerCase() === String(form.colorHex).toLowerCase());
  const icons = allIcons ? Object.keys(ICONS) : FIRST_ICONS;

  const save = async () => {
    if (!form.name.trim() || !form.code.trim()) { toast.error('Give the leave type a name and a code'); return; }
    setSaving(true);
    try {
      const perYear = days.entitledDays === '' ? null : Number(days.entitledDays);
      if (perYear != null && (!Number.isFinite(perYear) || perYear < 0 || perYear > 366)) { toast.error('Days per year must be between 0 and 366'); setSaving(false); return; }
      const body = { name: form.name.trim(), code: form.code.trim().toUpperCase(), colorHex: form.colorHex, isPaid: form.isPaid, description: form.description.trim() || null };
      const r = editing ? await api.patch(`/leave/types/${initial.id}`, body, { _silent: true }) : await api.post('/leave/types', body, { _silent: true });
      const id = editing ? initial.id : r.data?.data?.id;
      if (id) await api.put('/leave/type-icons', { leaveTypeId: id, icon: form.icon }, { _silent: true }).catch(() => {});
      if (id && days.entitledDays !== '') {
        await api.put(`/leave/types/${id}/entitlement`, { entitledDays: Number(days.entitledDays), accrualFrequency: days.accrualFrequency, genderEligibility: days.genderEligibility || null }, { _silent: true });
      }
      toast.success(editing ? 'Leave type saved' : 'Leave type created');
      onSaved();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save the leave type');
    } finally { setSaving(false); }
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="config-dialog-title" PaperProps={{ sx: { borderRadius: '22px' } }}>
      <DialogHead icon={HeroIcon} title={editing ? 'Edit Leave Type' : 'Create New Leave Type'} subtitle={editing ? 'Change how this leave category works.' : 'Add a new leave category to your organisation.'} onClose={onClose} />
      <DialogContent sx={{ px: 3, pt: '10px !important' }}>
        <Stack spacing={2.5}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label="Leave name" required fullWidth value={form.name} sx={field}
              onChange={(e) => { const name = e.target.value; setForm((s) => ({ ...s, name, ...(codeTouched ? {} : { code: suggestCode(name) }) })); }} />
            <TextField label="Code" required value={form.code} sx={{ ...field, width: { sm: 160 } }} inputProps={{ maxLength: 40 }}
              onChange={(e) => { setCodeTouched(true); set('code', e.target.value.toUpperCase()); }} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
            <Box sx={{ flex: 1 }}>
              <Typography variant="body2" fontWeight={700} sx={{ mb: 1 }}>Leave icon</Typography>
              <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }} role="radiogroup" aria-label="Leave icon">
                {icons.map((key) => {
                  const [label, Icon] = ICONS[key];
                  const on = form.icon === key;
                  return (
                    <Tooltip key={key} title={label}>
                      <ButtonBase role="radio" aria-checked={on} aria-label={label} onClick={() => set('icon', key)} sx={{ position: 'relative', width: 46, height: 46, borderRadius: '12px', border: '1.5px solid', borderColor: on ? form.colorHex : 'divider', color: on ? form.colorHex : 'text.secondary', bgcolor: on ? alpha(form.colorHex, 0.1) : 'background.paper' }}>
                        <Icon />
                        {on && <Box sx={{ position: 'absolute', top: -6, right: -6, width: 18, height: 18, borderRadius: '50%', bgcolor: form.colorHex, color: '#fff', display: 'grid', placeItems: 'center' }}><CheckIcon sx={{ fontSize: 13 }} /></Box>}
                      </ButtonBase>
                    </Tooltip>
                  );
                })}
                {!allIcons && (
                  <Tooltip title="More icons"><ButtonBase aria-label="More icons" onClick={() => setAllIcons(true)} sx={{ width: 46, height: 46, borderRadius: '12px', border: '1.5px solid', borderColor: 'divider', color: 'text.secondary' }}><MoreHIcon /></ButtonBase></Tooltip>
                )}
              </Stack>
            </Box>
            <TextField select label="Colour" value={custom ? 'custom' : form.colorHex} onChange={(e) => e.target.value !== 'custom' && set('colorHex', e.target.value)} sx={{ ...field, width: { xs: '100%', sm: 190 }, mt: { sm: 3.5 } }}
              SelectProps={{ renderValue: (v) => <Stack direction="row" spacing={1} alignItems="center"><Box sx={{ width: 18, height: 18, borderRadius: '5px', bgcolor: form.colorHex }} /><span>{v === 'custom' ? 'Custom' : COLOURS.find(([, h]) => h === v)?.[0]}</span></Stack> }}
            >
              {COLOURS.map(([label, hex]) => <MenuItem key={hex} value={hex}><Box sx={{ width: 18, height: 18, borderRadius: '5px', bgcolor: hex, mr: 1.25 }} />{label}</MenuItem>)}
              {custom && <MenuItem value="custom"><Box sx={{ width: 18, height: 18, borderRadius: '5px', bgcolor: form.colorHex, mr: 1.25 }} />Custom</MenuItem>}
            </TextField>
          </Stack>
          <Stack direction="row" spacing={1.5} alignItems="flex-start">
            <Switch checked={form.isPaid} onChange={(e) => set('isPaid', e.target.checked)} inputProps={{ 'aria-label': 'Paid leave' }} />
            <Box sx={{ pt: 0.75 }}>
              <Typography fontWeight={750}>Paid leave</Typography>
              <Typography variant="body2" color="text.secondary">Switch on when this leave is paid.</Typography>
            </Box>
          </Stack>
          <DaysSection name={form.name} days={days} setDays={setDays} />
          <TextField label="Description (optional)" multiline minRows={3} value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="e.g. Leave granted for bereavement or family emergencies." inputProps={{ maxLength: 500 }} sx={field} />
        </Stack>
      </DialogContent>
      <DialogFoot onClose={onClose} onSave={save} saving={saving} label="Save Leave Type" />
    </Dialog>
  );
}

/** Days per year, how they are earned and who can take the leave. */
function DaysSection({ name, days, setDays }) {
  const perYear = Number(days.entitledDays);
  const hint = legalSuggestion(name);
  const set = (k, v) => setDays((d) => ({ ...d, [k]: v }));
  const valid = days.entitledDays === '' || (Number.isFinite(perYear) && perYear >= 0 && perYear <= 366);
  return (
    <Box sx={{ p: 2, borderRadius: '14px', border: '1px solid', borderColor: 'divider', bgcolor: (t) => alpha(t.palette.primary.main, 0.025) }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }}>
        <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 850 }}>Days</Typography>
        {hint && (
          <Button size="small" onClick={() => setDays({ entitledDays: String(hint.entitledDays), accrualFrequency: hint.accrualFrequency, genderEligibility: hint.genderEligibility })} sx={{ textTransform: 'none', fontWeight: 750, fontSize: TYPE.small }}>
            Use the legal minimum
          </Button>
        )}
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField label="Days per year" type="number" value={days.entitledDays} onChange={(e) => set('entitledDays', e.target.value)} sx={{ ...field, width: { sm: 150 } }}
          inputProps={{ min: 0, max: 366, step: 0.5 }} error={!valid} />
        <TextField select fullWidth label="How the days are earned" value={days.accrualFrequency} onChange={(e) => set('accrualFrequency', e.target.value)} sx={field}>
          {EARN_OPTIONS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
        </TextField>
      </Stack>
      <TextField select fullWidth label="Who can take it" value={days.genderEligibility} onChange={(e) => set('genderEligibility', e.target.value)} sx={{ ...field, mt: 2 }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
        <MenuItem value="">Everyone</MenuItem>
        <MenuItem value="FEMALE">Women only</MenuItem>
        <MenuItem value="MALE">Men only</MenuItem>
      </TextField>
      <Stack direction="row" spacing={0.75} alignItems="flex-start" sx={{ mt: 1.5, color: 'text.secondary' }}>
        <InfoIcon sx={{ fontSize: 17, mt: '2px' }} />
        <Typography sx={{ fontSize: TYPE.small }}>
          {days.entitledDays === '' ? 'Leave empty if this leave has no yearly allowance (it is only granted by HR).'
            : days.accrualFrequency === 'MONTHLY'
              ? `${round2(perYear / 12)} days for each full month worked, counted from the employee's start date. ${round2(perYear)} days after 12 months.`
              : `The full ${round2(perYear)} days each year, available from the employee's start date. No share for joining mid-year.`}
          {hint && <><br />Law: {hint.note}</>}
        </Typography>
      </Stack>
    </Box>
  );
}

/** Create or edit any other setting, its fields grouped in sections. */
function ResourceDialog({ resource, initial, sources, onClose, onSaved }) {
  const { toast } = useToast();
  const editing = Boolean(initial?.id);
  const fields = resource.sections.flatMap(([, list]) => list);
  const [form, setForm] = useState(() => {
    const out = { ...(resource.defaults || {}) };
    if (editing) fields.forEach((fl) => { out[fl.name] = fl.type === 'date' && initial[fl.name] ? String(initial[fl.name]).slice(0, 10) : initial[fl.name] ?? (fl.type === 'switch' ? false : ''); });
    return out;
  });
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((s) => ({ ...s, [k]: v }));

  const save = async () => {
    const missing = fields.find((fl) => fl.required && (form[fl.name] === '' || form[fl.name] == null));
    if (missing) { toast.error(`${missing.label} is required`); return; }
    const body = {};
    for (const fl of fields) {
      let v = form[fl.name];
      if (fl.type === 'switch') { body[fl.name] = Boolean(v); continue; }
      if (v === '' || v == null) {
        // Clearing an optional number or choice on edit stores "none".
        if (editing && !fl.required && ['number', 'select'].includes(fl.type) && fl.name !== 'accrualFrequency' && fl.name !== 'type') body[fl.name] = null;
        continue;
      }
      if (fl.type === 'number') v = Number(v);
      if (fl.type === 'date') v = new Date(v).toISOString();
      body[fl.name] = v;
    }
    setSaving(true);
    try {
      if (editing) await api.patch(`${resource.endpoint}/${initial.id}`, body, { _silent: true });
      else await api.post(resource.endpoint, body, { _silent: true });
      toast.success(editing ? `${resource.one} saved` : `${resource.one} created`);
      onSaved();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save');
    } finally { setSaving(false); }
  };

  const input = (fl) => {
    if (fl.type === 'switch') {
      return <Stack key={fl.name} direction="row" alignItems="center" justifyContent="space-between" sx={{ py: 0.25 }}><Typography variant="body2" fontWeight={650}>{fl.label}</Typography><Switch checked={Boolean(form[fl.name])} onChange={(e) => set(fl.name, e.target.checked)} inputProps={{ 'aria-label': fl.label }} /></Stack>;
    }
    if (fl.type === 'weekdays') {
      const chosen = form[fl.name] || [];
      return (
        <Box key={fl.name}>
          <Typography variant="body2" fontWeight={700} sx={{ mb: 1 }}>{fl.label}</Typography>
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
            {WEEKDAYS.map(([n, l]) => {
              const on = chosen.includes(n);
              return <ButtonBase key={n} aria-pressed={on} onClick={() => set(fl.name, on ? chosen.filter((x) => x !== n) : [...chosen, n].sort())} sx={{ width: 52, height: 40, borderRadius: '10px', fontWeight: 800, border: '1.5px solid', borderColor: on ? 'primary.main' : 'divider', color: on ? 'primary.contrastText' : 'text.secondary', bgcolor: on ? 'primary.main' : 'background.paper' }}>{l}</ButtonBase>;
            })}
          </Stack>
        </Box>
      );
    }
    if (fl.type === 'select') {
      const options = fl.source ? (sources[fl.source] || []).map((o) => [o.id, o.name]) : fl.options;
      return (
        <TextField key={fl.name} select fullWidth label={fl.label} required={fl.required} value={form[fl.name] ?? ''} onChange={(e) => set(fl.name, e.target.value)} sx={field}>
          {options.map(([v, l]) => <MenuItem key={v || 'none'} value={v}>{l}</MenuItem>)}
        </TextField>
      );
    }
    return <TextField key={fl.name} fullWidth label={fl.label} required={fl.required} type={fl.type} InputLabelProps={fl.type === 'date' ? { shrink: true } : undefined} value={form[fl.name] ?? ''} onChange={(e) => set(fl.name, e.target.value)} sx={field} />;
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="config-dialog-title" PaperProps={{ sx: { borderRadius: '22px' } }}>
      <DialogHead icon={resource.icon} title={editing ? `Edit ${resource.one}` : `New ${resource.one}`} subtitle={resource.subtitle} onClose={onClose} />
      <DialogContent sx={{ px: 3, pt: '10px !important' }}>
        <Stack spacing={2.5}>
          {resource.sections.map(([title, list]) => (
            <Box key={title}>
              {resource.sections.length > 1 && <Typography variant="overline" color="text.secondary" fontWeight={800}>{title}</Typography>}
              <Box sx={{ display: 'grid', gap: list.every((fl) => fl.type === 'switch') ? 0 : 2, gridTemplateColumns: { xs: '1fr', sm: list.some((fl) => fl.type === 'switch' || fl.type === 'weekdays') ? '1fr' : 'repeat(2, 1fr)' }, ...(list.every((fl) => fl.type === 'switch') ? { px: 1.5, py: 0.5, borderRadius: '12px', border: '1px solid', borderColor: 'divider' } : {}) }}>
                {list.map(input)}
              </Box>
            </Box>
          ))}
        </Stack>
      </DialogContent>
      <DialogFoot onClose={onClose} onSave={save} saving={saving} label={`Save ${resource.one}`} />
    </Dialog>
  );
}

/* ── One tab ────────────────────────────────────────────────────────────── */

const PAGE = 8;

function ResourceCard({ resource, sources, icons, onIconsChanged, onTypesChanged }) {
  const { toast } = useToast();
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState(null);
  const [menu, setMenu] = useState(null);
  const [rules, setRules] = useState({});
  const [recalculating, setRecalculating] = useState(false);
  const isTypes = resource.key === 'types';

  const load = useCallback(async () => {
    try { setRows((await api.get(resource.endpoint)).data.data || []); } catch { setRows([]); }
    if (isTypes) api.get('/leave/entitlement-rules', { _silent: true }).then((r) => setRules(r.data.data || {})).catch(() => setRules({}));
  }, [resource.endpoint, isTypes]);

  const recalculate = async () => {
    setRecalculating(true);
    try {
      const r = (await api.post('/leave/accruals/run', {}, { _silent: true })).data.data;
      const missing = r.noStartDate ? ` ${r.noStartDate} without a start date were skipped.` : '';
      toast.success(`Balances checked for ${r.employees} employees; ${r.updated} updated.${missing}`);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not recalculate balances'); }
    finally { setRecalculating(false); }
  };
  useEffect(() => { setRows(null); setQ(''); setPage(0); load(); }, [load]);

  const typeById = useMemo(() => new Map((sources.leaveTypesFull || []).map((t) => [t.id, t])), [sources.leaveTypesFull]);
  const x = {
    iconOf: (id, name) => icons[id] || guessIcon(name || typeById.get(id)?.name),
    colorOf: (id) => typeById.get(id)?.colorHex,
    userName: (id) => (sources.users || []).find((u) => u.id === id)?.name || 'Someone',
  };
  const shown = (rows || []).filter((r) => !q || resource.search(r, x).toLowerCase().includes(q.toLowerCase()));
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const slice = shown.slice(page * PAGE, page * PAGE + PAGE);
  const saved = () => { setEditing(null); load(); if (resource.key === 'types') { onIconsChanged(); onTypesChanged(); } };

  const toggle = async (row) => {
    try { await api.patch(`${resource.endpoint}/${row.id}`, { isActive: !row.isActive }, { _silent: true }); toast.success(row.isActive ? 'Deactivated' : 'Activated'); load(); if (resource.key === 'types') onTypesChanged(); } catch (e) { toast.error(e.response?.data?.message || 'Could not change'); }
  };
  const remove = async (row) => {
    try { await api.delete(`${resource.endpoint}/${row.id}`); toast.success('Removed'); load(); if (resource.key === 'types') onTypesChanged(); } catch (e) { toast.error(e.response?.data?.message || 'Could not remove'); }
  };

  const typeColumns = [
    ['Type', (r) => <Stack direction="row" spacing={1.5} alignItems="center"><TypeBadge icon={x.iconOf(r.id, r.name)} color={r.colorHex} /><Box sx={{ minWidth: 0 }}><Typography fontWeight={750}>{r.name}</Typography>{r.description && <Typography variant="caption" color="text.secondary" display="block" noWrap sx={{ maxWidth: 320 }} title={r.description}>{r.description}</Typography>}</Box></Stack>],
    ['Code', (r) => <Typography fontWeight={700}>{r.code || '—'}</Typography>],
    ['Days / Year', (r) => <Typography sx={{ fontSize: TYPE.body, fontWeight: 800, whiteSpace: 'nowrap', color: rules[r.id]?.perYear > 0 ? 'text.primary' : 'text.secondary' }}>{ruleText(rules[r.id]).days}</Typography>],
    ['How It Is Earned', (r) => <Typography sx={{ fontSize: TYPE.small, color: rules[r.id]?.perYear > 0 ? 'text.primary' : 'warning.dark', fontWeight: rules[r.id]?.perYear > 0 ? 500 : 750 }}>{ruleText(rules[r.id]).earned}</Typography>],
    ['Paid', (r) => <YesNo value={r.isPaid} />],
  ];
  const columns = [...(resource.key === 'types' ? typeColumns : resource.columns), ...(resource.noStatus ? [] : [['Status', (r) => <Status active={r.isActive !== false} />]])];
  const Icon = resource.icon;

  return (
    <Card sx={{ ...card, p: { xs: 2, md: 2.5 } }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="h2" sx={{ fontWeight: 850, fontSize: TYPE.section }}>{`${resource.label}${rows ? ` (${rows.length})` : ''}`}</Typography>
          <Typography variant="body2" color="text.secondary">{resource.subtitle}</Typography>
        </Box>
        <TextField size="small" placeholder={`Search ${resource.noun}…`} value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} inputProps={{ 'aria-label': `Search ${resource.noun}` }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} sx={{ ...field, width: { xs: '100%', md: 240 }, '& .MuiOutlinedInput-root': { borderRadius: '12px', height: 44 } }} />
        {isTypes && (
          <Tooltip title="Work out everyone's earned days again from their start date">
            <span><Button variant="outlined" startIcon={<RefreshIcon sx={recalculating ? { animation: 'spin 1s linear infinite', '@keyframes spin': { to: { transform: 'rotate(360deg)' } } } : undefined} />} onClick={recalculate} disabled={recalculating} sx={btn}>{recalculating ? 'Recalculating…' : 'Recalculate balances'}</Button></span>
          </Tooltip>
        )}
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing({})} sx={btn}>{`New ${resource.one}`}</Button>
      </Stack>

      {!rows ? <LinearProgress sx={{ borderRadius: 1 }} /> : !shown.length ? (
        <Stack alignItems="center" spacing={1} sx={{ py: 6, color: 'text.secondary' }}>
          <Icon sx={{ fontSize: 44, opacity: 0.5 }} />
          <Typography fontWeight={700}>{q ? `No ${resource.noun} match "${q}".` : `No ${resource.noun} yet.`}</Typography>
        </Stack>
      ) : (
        <Box sx={{ overflowX: 'auto' }}>
          <Table>
            <TableHead>
              <TableRow sx={{ '& th': { bgcolor: (t) => alpha(t.palette.primary.main, 0.04), fontWeight: 800, color: 'text.secondary', borderBottom: 0, py: 1.25 }, '& th:first-of-type': { borderRadius: '12px 0 0 12px' }, '& th:last-of-type': { borderRadius: '0 12px 12px 0' } }}>
                {columns.map(([h]) => <TableCell key={h}>{h}</TableCell>)}
                <TableCell width={56} />
              </TableRow>
            </TableHead>
            <TableBody>
              {slice.map((r) => (
                <TableRow key={r.id} hover
                  {...(!resource.noEdit ? { onClick: () => setEditing(r), title: 'Click to edit' } : {})}
                  sx={{ '& td': { py: 1.5 }, ...(!resource.noEdit ? { cursor: 'pointer' } : {}) }}>
                  {columns.map(([h, render]) => <TableCell key={h}>{render(r, x)}</TableCell>)}
                  <TableCell align="right"><IconButton aria-label={`Actions for ${r.name || x.userName(r.delegateId)}`} onClick={(e) => { e.stopPropagation(); setMenu({ el: e.currentTarget, row: r }); }}><MoreVIcon /></IconButton></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}

      {rows && shown.length > 0 && (
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mt: 2 }}>
          <Typography variant="body2" color="text.secondary">{`Showing ${page * PAGE + 1} – ${Math.min(shown.length, (page + 1) * PAGE)} of ${shown.length} ${resource.noun}`}</Typography>
          <Stack direction="row" spacing={0.5} alignItems="center">
            <IconButton aria-label="Previous page" disabled={page === 0} onClick={() => setPage((p) => p - 1)}><PrevIcon /></IconButton>
            {Array.from({ length: pages }, (_, i) => (
              <ButtonBase key={i} onClick={() => setPage(i)} aria-current={i === page ? 'page' : undefined} sx={{ minWidth: 36, height: 36, borderRadius: '10px', fontWeight: 800, color: i === page ? 'primary.contrastText' : 'text.secondary', bgcolor: i === page ? 'primary.main' : 'transparent' }}>{i + 1}</ButtonBase>
            ))}
            <IconButton aria-label="Next page" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}><NextIcon /></IconButton>
          </Stack>
        </Stack>
      )}

      <Menu anchorEl={menu?.el} open={Boolean(menu)} onClose={() => setMenu(null)}>
        {!resource.noEdit && <MenuItem onClick={() => { setEditing(menu.row); setMenu(null); }}><ListItemIcon><EditIcon fontSize="small" /></ListItemIcon><ListItemText>Edit</ListItemText></MenuItem>}
        {!resource.noStatus && <MenuItem onClick={() => { toggle(menu.row); setMenu(null); }}><ListItemIcon><ToggleIcon fontSize="small" /></ListItemIcon><ListItemText>{menu?.row?.isActive === false ? 'Activate' : 'Deactivate'}</ListItemText></MenuItem>}
        <MenuItem onClick={() => { remove(menu.row); setMenu(null); }} sx={{ color: 'error.main' }}><ListItemIcon><DeleteIcon fontSize="small" color="error" /></ListItemIcon><ListItemText>Remove</ListItemText></MenuItem>
      </Menu>

      {editing && resource.key === 'types' && <LeaveTypeDialog initial={editing.id ? { ...editing, icon: x.iconOf(editing.id, editing.name) } : null} rule={editing.id ? rules[editing.id] : null} onClose={() => setEditing(null)} onSaved={saved} />}
      {editing && resource.key !== 'types' && <ResourceDialog resource={resource} initial={editing} sources={sources} onClose={() => setEditing(null)} onSaved={saved} />}
    </Card>
  );
}

/* ── Page ───────────────────────────────────────────────────────────────── */

function Hero() {
  return (
    <Box sx={{
      ...card, position: 'relative', overflow: 'hidden', mb: 2, px: { xs: 2, md: 3 }, py: { xs: 2, md: 2.5 }, minHeight: { md: 112 },
      background: (t) => (t.palette.mode === 'light'
        ? `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.05)} 0%, ${alpha('#ddd6fe', 0.45)} 60%, ${alpha('#c4b5fd', 0.5)} 100%)`
        : `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.14)}, ${alpha('#4c1d95', 0.35)})`),
    }}
    >
      <Box component="svg" viewBox="0 0 600 120" preserveAspectRatio="none" aria-hidden sx={{ position: 'absolute', right: 0, bottom: 0, width: { xs: '100%', md: '60%' }, height: '100%', pointerEvents: 'none' }}>
        <path d="M0 120 C 120 110, 200 40, 330 50 S 520 20, 600 0 L 600 120 Z" fill={alpha('#7c3aed', 0.08)} />
        <path d="M120 120 C 240 112, 320 70, 430 76 S 560 60, 600 46 L 600 120 Z" fill={alpha('#a855f7', 0.1)} />
      </Box>
      {/* Calendar with a tick between two leaves. */}
      <Box aria-hidden sx={{ position: 'absolute', right: { md: 40, lg: 64 }, top: '50%', transform: 'translateY(-50%)', display: { xs: 'none', md: 'block' }, width: 150, height: 96 }}>
        <LeafIcon sx={{ position: 'absolute', left: 0, bottom: 0, fontSize: 52, color: '#22c55e', transform: 'rotate(-25deg)', opacity: 0.85 }} />
        <LeafIcon sx={{ position: 'absolute', right: 0, bottom: 0, fontSize: 52, color: '#16a34a', transform: 'rotate(25deg)', opacity: 0.85 }} />
        <Box sx={{ position: 'absolute', left: 32, top: 0, width: 86, height: 86, borderRadius: '18px', display: 'grid', placeItems: 'center', bgcolor: 'background.paper', color: 'primary.main', boxShadow: '0 10px 24px rgba(79,70,229,.22)' }}>
          <HeroIcon sx={{ fontSize: 52 }} />
        </Box>
        <Box sx={{ position: 'absolute', left: 96, top: 58, width: 30, height: 30, borderRadius: '50%', bgcolor: 'primary.main', color: '#fff', display: 'grid', placeItems: 'center', border: '3px solid #fff' }}><CheckIcon sx={{ fontSize: 18 }} /></Box>
      </Box>
      <Stack direction="row" spacing={2} alignItems="center" sx={{ position: 'relative', maxWidth: { md: '70%' } }}>
        <Box sx={{ width: 64, height: 64, flexShrink: 0, borderRadius: '16px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.background.paper, 0.85), boxShadow: '0 4px 14px rgba(79,70,229,.15)' }}>
          <HeroIcon sx={{ fontSize: 34 }} />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.025em', lineHeight: 1.15 }}>Leave Configuration</Typography>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.lede }}>Manage leave types, policies, work calendars, holidays and delegations.</Typography>
        </Box>
      </Stack>
    </Box>
  );
}

export default function LeaveConfig() {
  const [tab, setTab] = useState(RESOURCES[0].key);
  const [sources, setSources] = useState({ leaveTypes: [], leaveTypesFull: [], users: [] });
  const [icons, setIcons] = useState({});

  const loadTypes = useCallback(async () => {
    try {
      const types = (await api.get('/leave/types')).data.data || [];
      setSources((s) => ({ ...s, leaveTypes: types.map((t) => ({ id: t.id, name: t.name })), leaveTypesFull: types }));
    } catch { /* the tab shows its own error */ }
  }, []);
  const loadIcons = useCallback(async () => {
    try { setIcons((await api.get('/leave/type-icons')).data.data || {}); } catch { setIcons({}); }
  }, []);
  useEffect(() => {
    loadTypes();
    loadIcons();
    api.get('/users').then((r) => setSources((s) => ({ ...s, users: (r.data.data || []).map((u) => ({ id: u.id, name: u.name || u.fullName || u.email })) }))).catch(() => {});
  }, [loadTypes, loadIcons]);

  const resource = RESOURCES.find((r) => r.key === tab);
  return (
    <Box>
      <Hero />
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile sx={{ mb: 2, borderBottom: '1px solid', borderColor: 'divider', '& .MuiTab-root': { textTransform: 'none', fontWeight: 750, minHeight: 52, gap: 0.75, fontSize: TYPE.body }, '& .MuiTabs-indicator': { height: 3, borderRadius: '3px 3px 0 0' } }}>
        {RESOURCES.map((r) => { const Icon = r.key === 'types' ? CalendarIcon : r.icon; return <Tab key={r.key} value={r.key} iconPosition="start" icon={<Icon fontSize="small" />} label={r.label} />; })}
      </Tabs>
      <ResourceCard key={resource.key} resource={resource} sources={sources} icons={icons} onIconsChanged={loadIcons} onTypesChanged={loadTypes} />
    </Box>
  );
}

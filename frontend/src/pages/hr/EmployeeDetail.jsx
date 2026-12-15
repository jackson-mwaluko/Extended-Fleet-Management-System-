/*
 * Employee profile: one place for HR to see and act on an employee — details,
 * photo, salary and payroll setup, leave, documents, bank, background and
 * disciplinary records, login, status, onboarding and offboarding.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, ButtonBase, Chip, DialogContent, Divider, IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Skeleton, Stack, Tab, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog } from '../../components/common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBackRounded';
import AddIcon from '@mui/icons-material/AddRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutlineRounded';
import OpenInNewIcon from '@mui/icons-material/OpenInNewRounded';
import UploadIcon from '@mui/icons-material/FileUploadOutlined';
import KeyIcon from '@mui/icons-material/VpnKeyOutlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import MoreIcon from '@mui/icons-material/MoreHorizRounded';
import CameraIcon from '@mui/icons-material/PhotoCameraOutlined';
import OverviewIcon from '@mui/icons-material/GridViewRounded';
import FleetIcon from '@mui/icons-material/LocalShippingOutlined';
import BackgroundIcon from '@mui/icons-material/WorkspacePremiumOutlined';
import DocsIcon from '@mui/icons-material/DescriptionOutlined';
import BankIcon from '@mui/icons-material/AccountBalanceOutlined';
import PayIcon from '@mui/icons-material/PaymentsOutlined';
import LeaveIcon from '@mui/icons-material/EventAvailableOutlined';
import DiscIcon from '@mui/icons-material/GppMaybeOutlined';
import StatusIcon from '@mui/icons-material/SwapHorizRounded';
import OnboardIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import OffboardIcon from '@mui/icons-material/PersonRemoveOutlined';
import TaxIcon from '@mui/icons-material/ReceiptLongOutlined';
import PreviewIcon from '@mui/icons-material/CalculateOutlined';
import WorkIcon from '@mui/icons-material/BusinessCenterOutlined';
import ContactIcon from '@mui/icons-material/ContactMailOutlined';
import IdIcon from '@mui/icons-material/BadgeOutlined';
import LoginIcon from '@mui/icons-material/LockPersonOutlined';
import AttachIcon from '@mui/icons-material/AttachFileRounded';
import PassportIcon from '@mui/icons-material/CardTravelOutlined';
import StepDocumentDialog, { fileProblem } from '../../components/hr/StepDocumentDialog.jsx';
import { api } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useConfirm } from '../../context/ConfirmContext.jsx';
import { hasHrPermission } from '../../utils/hrPermissions.js';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';
import { LICENCE_CHIP } from './Employees.jsx';
import EmployeeFormDialog, { EDU_LEVELS, EMPLOYEE_STATUSES, STATUS_COLOR, formFromEmployee } from '../../components/hr/EmployeeFormDialog.jsx';
import { StructureDialog, ProfileDialog, PreviewDialog } from '../payroll/SalaryStructures.jsx';
import { TYPE } from '../../theme/typeScale.js';
import {
  FIGURE, IconTile, fit, hrButtonSx, hrCard, hrFieldSx,
} from '../../components/hr/hrUi.jsx';
import { PurchasesForRecord } from '../procurement/RequestParts.jsx';

/* ── Look ───────────────────────────────────────────────────────────────── */

const card = { ...hrCard, bgcolor: 'background.paper' };
const btn = hrButtonSx;
const fieldSx = { ...hrFieldSx, '& .MuiInputBase-input': { fontSize: TYPE.body } };
const labelProps = { sx: { fontSize: TYPE.body } };

// Education, work experience and certificates.
const BACKGROUND = [
  { key: 'qualifications', title: 'Education', add: 'Add education', dialog: 'qualification' },
  { key: 'experiences', title: 'Work experience', add: 'Add experience', dialog: 'experience' },
  { key: 'certifications', title: 'Certificates & training', add: 'Add certificate', dialog: 'certification' },
];
const LEVEL_LABEL = { CERTIFICATE: 'Certificate', DIPLOMA: 'Diploma', BACHELOR: "Bachelor's degree", MASTER: "Master's degree", DOCTORATE: 'Doctorate', OTHER: '' };
const yearSpan = (a, b) => (a || b ? `${a || '…'} – ${b || 'now'}` : '');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (d) => { if (!d) return '—'; const x = new Date(d); return `${String(x.getDate()).padStart(2, '0')} ${MONTHS[x.getMonth()]} ${x.getFullYear()}`; };
const money = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const DOC_TYPES = ['CONTRACT', 'ID_CARD', 'PASSPORT', 'CERTIFICATE', 'CV', 'POLICY_ACK', 'MEDICAL', 'OTHER'];
const DISC_TYPES = ['VERBAL_WARNING', 'WRITTEN_WARNING', 'FINAL_WARNING', 'SUSPENSION', 'DISMISSAL', 'OTHER'];
const LOGIN_ROLES = ['EMPLOYEE', 'DRIVER', 'TRANSPORT_COORDINATOR', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER', 'SHEQ_OFFICER', 'SHEQ_MANAGER',
  'DEPARTMENT_MANAGER', 'ICT_TECHNICIAN', 'HR_MANAGER', 'FINANCE_MANAGER', 'FINANCE_OFFICER', 'FINANCE_ASSISTANT', 'GENERAL_MANAGER', 'GCFO', 'GCEO'];
const pretty = (v) => String(v || '').replace(/_/g, ' ');
const title = (v) => pretty(v).toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const DAY = 86_400_000;

export function expiryState(expiresAt, now = Date.now()) {
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - now;
  if (ms < 0) return { label: `Expired ${fmtDate(expiresAt)}`, color: 'error' };
  if (ms <= 30 * DAY) return { label: `Expires ${fmtDate(expiresAt)}`, color: 'warning' };
  return { label: `Valid to ${fmtDate(expiresAt)}`, color: 'default' };
}

/** The photo to show: HR's photo of the employee, else the one on their own login. */
export const photoOf = (emp) => emp?.profilePhotoUrl || emp?.user?.avatarUrl || null;

/* ── Small pieces ───────────────────────────────────────────────────────── */

function Pill({ color = '#64748b', icon: Icon, children, outlined }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6, px: 1.1, py: 0.35, borderRadius: '7px', fontSize: TYPE.small, fontWeight: 800, whiteSpace: 'nowrap', color, bgcolor: outlined ? 'transparent' : alpha(color, 0.12), border: outlined ? '1px solid' : 0, borderColor: alpha(color, 0.35) }}>
      {Icon && <Icon sx={{ fontSize: 16 }} />}{children}
    </Box>
  );
}

function Panel({ icon, title: heading, action, children, sx }) {
  return (
    <Box sx={{ ...card, p: { xs: 2, md: 2.25 }, ...sx }}>
      {(heading || action) && (
        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2, pb: 1.75, rowGap: 1.25, borderBottom: 1, borderColor: 'divider' }}>
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
            {icon && <IconTile icon={icon} size={32} />}
            <Typography component="h2" sx={{ fontSize: TYPE.section, fontWeight: 850 }}>{heading}</Typography>
          </Stack>
          {action}
        </Stack>
      )}
      {children}
    </Box>
  );
}

function Field({ label, value }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary', fontWeight: 600 }}>{label}</Typography>
      <Typography sx={{ fontSize: TYPE.body, fontWeight: 650, wordBreak: 'break-word' }}>{value || '—'}</Typography>
    </Box>
  );
}

function FieldGroup({ icon: Icon, heading, children }) {
  return (
    <Box sx={{ ...card, p: 2.25 }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 2 }}>
        <IconTile icon={Icon} size={32} />
        <Typography component="h2" sx={{ fontSize: TYPE.section, fontWeight: 850 }}>{heading}</Typography>
      </Stack>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))' }}>{children}</Box>
    </Box>
  );
}

/** A document with an upload cloud between two leaves. */
function EmptyArt({ icon: Icon = DocsIcon }) {
  const leaf = (side) => ({ position: 'absolute', bottom: 0, [side]: 6, width: 50, height: 84, borderRadius: '50% 50% 50% 50% / 70% 70% 30% 30%', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), transform: `rotate(${side === 'left' ? -32 : 32}deg)`, transformOrigin: 'bottom center' });
  return (
    <Box aria-hidden sx={{ position: 'relative', width: 200, height: 140, mx: 'auto' }}>
      <Box sx={leaf('left')} />
      <Box sx={leaf('right')} />
      <Box sx={{ position: 'absolute', left: '50%', bottom: 6, transform: 'translateX(-50%)', width: 100, height: 124, borderRadius: '14px', border: '4px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.45), bgcolor: 'background.paper', p: '22px 14px 0' }}>
        {[70, 90, 60, 80].map((w, i) => <Box key={i} sx={{ height: 6, width: `${w}%`, borderRadius: 3, mb: 1.25, bgcolor: (t) => alpha(t.palette.primary.main, 0.25) }} />)}
      </Box>
      <Box sx={{ position: 'absolute', right: 34, bottom: 0, width: 54, height: 54, borderRadius: '50%', display: 'grid', placeItems: 'center', color: '#fff', bgcolor: 'primary.main', border: '4px solid', borderColor: 'background.paper' }}><Icon /></Box>
    </Box>
  );
}

function Empty({ icon, heading, text, action }) {
  return (
    <Box sx={{ textAlign: 'center', py: 4 }}>
      <EmptyArt icon={icon} />
      <Typography sx={{ fontSize: TYPE.section, fontWeight: 850, mt: 2 }}>{heading}</Typography>
      {text && <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary', mt: 0.75, maxWidth: 520, mx: 'auto' }}>{text}</Typography>}
      {action && <Box sx={{ mt: 2.5 }}>{action}</Box>}
    </Box>
  );
}

// Optional certificate scan picked in the add-education / add-certificate dialogs.
function ProofField({ file, onChange }) {
  const input = useRef(null);
  const problem = file ? fileProblem(file) : null;
  return (
    <Box>
      <input ref={input} type="file" hidden accept="application/pdf,image/jpeg,image/png,image/webp" data-testid="proof-file"
        onChange={(e) => { onChange(e.target.files?.[0] || null); e.target.value = ''; }} />
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.5, borderRadius: '12px', border: '1.5px dashed', borderColor: (t) => alpha(t.palette.primary.main, file ? 0.55 : 0.28), bgcolor: (t) => alpha(t.palette.primary.main, 0.03) }}>
        <AttachIcon color="primary" />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }} noWrap>{file ? file.name : 'Certificate scan (optional)'}</Typography>
          <Typography sx={{ fontSize: TYPE.tiny, color: problem ? 'error.main' : 'text.secondary' }}>{problem || 'PDF or photo, up to 10 MB'}</Typography>
        </Box>
        {file && <Button size="small" color="inherit" onClick={() => onChange(null)} sx={{ textTransform: 'none', fontWeight: 700 }}>Remove</Button>}
        <Button size="small" variant="outlined" onClick={() => input.current?.click()} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px' }}>{file ? 'Change' : 'Attach'}</Button>
      </Stack>
    </Box>
  );
}

function Row({ icon: Icon, primary, secondary, extra, actions }) {
  return (
    <Stack direction="row" spacing={1.75} alignItems="center" sx={{ px: 2, py: 1.5, borderRadius: '12px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.02) } }}>
      {Icon && <IconTile icon={Icon} size={38} />}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 800 }}>{primary}</Typography>
          {extra}
        </Stack>
        {secondary && <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>{secondary}</Typography>}
      </Box>
      {actions && <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0 }}>{actions}</Stack>}
    </Stack>
  );
}

function PageShimmer() {
  return (
    <Box aria-label="Loading employee">
      <Skeleton animation="wave" width={160} height={30} sx={{ mb: 1.5 }} />
      <Skeleton animation="wave" variant="rounded" height={150} sx={{ borderRadius: '16px', mb: 2.5 }} />
      <Skeleton animation="wave" width="60%" height={48} sx={{ mb: 2 }} />
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} animation="wave" variant="rounded" height={170} sx={{ borderRadius: '16px' }} />)}
      </Box>
    </Box>
  );
}

/* ── Hero ───────────────────────────────────────────────────────────────── */

function Hero({ emp, canEdit, onPhoto, onRemovePhoto, uploading, children }) {
  const fileRef = useRef(null);
  const [photoMenu, setPhotoMenu] = useState(null);
  const name = [emp.firstName, emp.middleName, emp.lastName].filter(Boolean).join(' ');
  const initials = `${emp.firstName?.[0] || ''}${emp.lastName?.[0] || ''}`.toUpperCase();
  const statusColor = STATUS_COLOR[emp.status] || '#64748b';
  const photo = photoOf(emp);
  return (
    <Box sx={{ ...card, position: 'relative', overflow: 'hidden', mb: 2.5, px: { xs: 2, md: 3 }, py: { xs: 2.25, md: 2.75 } }}>
      <Box component="svg" viewBox="0 0 600 120" preserveAspectRatio="none" aria-hidden sx={{ position: 'absolute', right: 0, bottom: 0, width: { xs: '100%', md: '62%' }, height: '100%', pointerEvents: 'none' }}>
        <path d="M0 120 C 120 110, 200 40, 330 60 S 520 30, 600 10 L 600 120 Z" fill={alpha('#7c3aed', 0.07)} />
        <path d="M100 120 C 240 112, 320 70, 440 84 S 560 50, 600 40 L 600 120 Z" fill={alpha('#8b5cf6', 0.12)} />
      </Box>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2.5} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ position: 'relative' }}>
        <Stack direction="row" spacing={2.5} alignItems="center" sx={{ minWidth: 0 }}>
          <Box sx={{ position: 'relative', flexShrink: 0 }}>
            <Avatar src={photo || undefined} alt={name} sx={{ width: 96, height: 96, fontSize: 32, fontWeight: 850, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12), border: '4px solid', borderColor: 'background.paper', boxShadow: '0 6px 18px rgba(79,70,229,.18)' }}>{initials}</Avatar>
            {canEdit && (
              <>
                <Tooltip title={photo ? 'Change photo' : 'Add photo'}>
                  <ButtonBase aria-label="Change photo" disabled={uploading} onClick={(e) => (emp.profilePhotoUrl ? setPhotoMenu(e.currentTarget) : fileRef.current?.click())}
                    sx={{ position: 'absolute', right: -2, bottom: 2, width: 34, height: 34, borderRadius: '50%', color: '#fff', bgcolor: 'primary.main', border: '3px solid', borderColor: 'background.paper', '&:hover': { bgcolor: 'primary.dark' } }}>
                    <CameraIcon sx={{ fontSize: 17 }} />
                  </ButtonBase>
                </Tooltip>
                <input ref={fileRef} hidden type="file" accept=".png,.jpg,.jpeg,.webp" aria-label="Photo file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onPhoto(f); }} />
                <Menu anchorEl={photoMenu} open={!!photoMenu} onClose={() => setPhotoMenu(null)}>
                  <MenuItem onClick={() => { setPhotoMenu(null); fileRef.current?.click(); }}><ListItemIcon><UploadIcon fontSize="small" /></ListItemIcon>Upload a new photo</MenuItem>
                  <MenuItem onClick={() => { setPhotoMenu(null); onRemovePhoto(); }} sx={{ color: 'error.main' }}><ListItemIcon><DeleteIcon fontSize="small" color="error" /></ListItemIcon>Remove HR photo</MenuItem>
                </Menu>
              </>
            )}
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.15 }}>{name}</Typography>
            <Typography sx={{ fontSize: TYPE.lede, color: 'text.secondary', mt: 0.25 }}>
              {[emp.position?.title, emp.department?.name].filter(Boolean).join(' · ') || title(emp.staffType)}
            </Typography>
            <Stack direction="row" spacing={1} sx={{ mt: 1.25 }} flexWrap="wrap" useFlexGap>
              <Pill color="#475569">{emp.employeeNo}</Pill>
              <Pill color={statusColor}><Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: statusColor }} />{title(emp.status)}</Pill>
              {emp.company?.name && <Pill color="#475569" outlined>{emp.company.name}</Pill>}
              {emp.fleet && <Pill color="#0284c7" icon={FleetIcon}>{`${emp.fleet.driverCode || 'Driver'}${emp.fleet.truck ? ` · ${emp.fleet.truck.registrationNumber}` : ''}`}</Pill>}
              {emp._redacted && <Pill color="#d97706">Some fields hidden</Pill>}
            </Stack>
          </Box>
        </Stack>
        <Stack direction="row" spacing={1.25} useFlexGap flexWrap="wrap" sx={{ flexShrink: 0, rowGap: 1 }}>{children}</Stack>
      </Stack>
    </Box>
  );
}

/* ── Pay ────────────────────────────────────────────────────────────────── */

function PayTab({ emp, payroll, onSet, onProfile, onPreview, reloadKey }) {
  const [list, setList] = useState(null);
  useEffect(() => {
    setList(null);
    api.get('/payroll/salary-structures', { params: { employeeId: emp.id }, _silent: true }).then((r) => setList(r.data?.data || [])).catch(() => setList([]));
  }, [emp.id, reloadKey]);
  const current = list?.find((s) => s.isActive) || null;
  const fixed = (current?.components || []).filter((c) => c.calcBasis === 'FIXED').reduce((s, c) => s + Number(c.amount || 0), 0);
  const pctBasic = (current?.components || []).filter((c) => c.calcBasis === 'PERCENT_BASIC').reduce((s, c) => s + (Number(current.basicSalary) * Number(c.percentage || 0)) / 100, 0);
  const manage = payroll.can('payroll.salary.manage');
  if (!list) return <Skeleton animation="wave" variant="rounded" height={220} sx={{ borderRadius: '16px' }} />;
  return (
    <Stack spacing={2.5}>
      <Panel icon={PayIcon} title="Salary" action={(
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ rowGap: 1 }}>
          {current && <Button variant="outlined" startIcon={<PreviewIcon />} onClick={onPreview} sx={{ ...btn, height: 38 }}>Preview pay</Button>}
          {payroll.can('payroll.configure') && <Button variant="outlined" startIcon={<TaxIcon />} onClick={onProfile} sx={{ ...btn, height: 38 }}>Tax & statutory</Button>}
          {manage && current && <Button variant="contained" startIcon={<EditIcon />} onClick={() => onSet(current)} sx={{ ...btn, height: 38 }}>Change salary</Button>}
        </Stack>
      )}
      >
        {current ? (
          <>
            <Box sx={fit(200)}>
              {[['Basic salary (monthly)', `${current.currency || 'TZS'} ${money(current.basicSalary)}`], ['Allowances', `${current.currency || 'TZS'} ${money(fixed + pctBasic)}`], ['In force since', fmtDate(current.effectiveFrom)]].map(([l, v], i) => (
                <Box key={l} sx={{ p: 2, borderRadius: '14px', bgcolor: (t) => alpha(i === 0 ? t.palette.primary.main : t.palette.text.primary, i === 0 ? 0.06 : 0.03) }}>
                  <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary', fontWeight: 650 }}>{l}</Typography>
                  <Typography sx={{ fontSize: TYPE.section + 2, fontWeight: 900, fontVariantNumeric: 'tabular-nums', wordBreak: 'break-word' }}>{v}</Typography>
                </Box>
              ))}
            </Box>
            {(current.components || []).length > 0 && (
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {current.components.map((c) => <Chip key={c.id} label={`${c.name}: ${c.calcBasis === 'FIXED' ? money(c.amount) : `${Number(c.percentage)}% of ${c.calcBasis === 'PERCENT_BASIC' ? 'basic' : 'gross'}`}${c.isTaxable ? '' : ' · not taxed'}`} sx={{ fontWeight: 650 }} />)}
              </Stack>
            )}
          </>
        ) : (
          <Empty icon={PayIcon} heading="No salary set" text="Payroll leaves out anyone without a salary structure. Set the basic pay and allowances here."
            action={manage && <Button variant="contained" startIcon={<AddIcon />} onClick={() => onSet(null)} sx={btn}>Set salary</Button>} />
        )}
      </Panel>
      {list.length > 1 && (
        <Panel icon={PayIcon} title="Salary history">
          <Stack spacing={1}>
            {list.filter((s) => !s.isActive).map((s) => (
              <Row key={s.id} icon={PayIcon} primary={`${s.currency || 'TZS'} ${money(s.basicSalary)}`} secondary={`${fmtDate(s.effectiveFrom)} – ${s.effectiveTo ? fmtDate(s.effectiveTo) : 'now'}${(s.components || []).length ? ` · ${s.components.length} allowance${s.components.length === 1 ? '' : 's'}` : ''}`} />
            ))}
          </Stack>
        </Panel>
      )}
    </Stack>
  );
}

/* ── Leave ──────────────────────────────────────────────────────────────── */

function LeaveTab({ emp }) {
  const [list, setList] = useState(null);
  useEffect(() => {
    api.get('/leave/balances', { params: { employeeId: emp.id }, _silent: true }).then((r) => setList(r.data?.data || [])).catch(() => setList([]));
  }, [emp.id]);
  if (!list) return <Skeleton animation="wave" variant="rounded" height={180} sx={{ borderRadius: '16px' }} />;
  return (
    <Panel icon={LeaveIcon} title={`Leave balances ${new Date().getFullYear()}`}>
      {list.length ? (
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
          {list.map((b) => {
            const color = b.leaveType?.colorHex || '#4f46e5';
            const total = ['openingBalance', 'accrued', 'adjustments', 'carriedForward'].reduce((s, k) => s + Number(b[k] || 0), 0);
            return (
              <Box key={b.id} sx={{ p: 2, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), borderLeft: `4px solid ${color}`, background: `linear-gradient(135deg, ${alpha(color, 0.08)}, ${alpha(color, 0.01)} 80%)` }}>
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>{b.leaveType?.name || 'Leave'}</Typography>
                <Typography sx={{ fontSize: FIGURE, fontWeight: 900, fontVariantNumeric: 'tabular-nums' }}>{Number(b.available || 0)} <Box component="span" sx={{ fontSize: TYPE.body, fontWeight: 700 }}>days</Box></Typography>
                <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>of {total} · {Number(b.takenDays || 0)} taken</Typography>
              </Box>
            );
          })}
        </Box>
      ) : <Empty icon={LeaveIcon} heading="No leave balances yet" text="Balances appear once the employee has a start date and the leave types have days set." />}
    </Panel>
  );
}

/* ── Page ───────────────────────────────────────────────────────────────── */

const DIALOG_TITLES = { doc: 'Upload document', bank: 'Add bank account', disc: 'Add disciplinary record', login: 'Create login', qualification: 'Add education', experience: 'Add work experience', certification: 'Add certificate', status: 'Change status' };

export default function EmployeeDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const { toast } = useToast();
  const confirmBox = useConfirm();
  const payroll = usePayrollPermissions();

  const canEdit = hasHrPermission(user, 'hr.employee.edit');
  const canDelete = hasHrPermission(user, 'hr.employee.delete');
  const canDocsView = hasHrPermission(user, 'hr.employee.documents.view');
  const canDocsManage = hasHrPermission(user, 'hr.employee.documents.manage');
  const canBankView = hasHrPermission(user, 'hr.employee.bank.view');
  const canBankManage = hasHrPermission(user, 'hr.employee.bank.manage');
  const canDisc = hasHrPermission(user, 'hr.disciplinary.manage');
  const canOnboard = hasHrPermission(user, 'hr.onboarding.manage');
  const canOffboard = hasHrPermission(user, 'hr.offboarding.manage');
  const canLeave = user?.role === 'SUPER_ADMIN' || (Array.isArray(user?.hrPermissions) && ['leave.hr.manage', 'leave.team.view'].some((k) => user.hrPermissions.includes(k)));
  const canPay = payroll.can('payroll.salary.view');

  const [emp, setEmp] = useState(null);
  const [loading, setLoading] = useState(true);
  const [docs, setDocs] = useState([]);
  const [banks, setBanks] = useState([]);
  const [discs, setDiscs] = useState([]);
  const [background, setBackground] = useState({ qualifications: [], experiences: [], certifications: [] });
  const [idPapers, setIdPapers] = useState([]);
  const [paperUpload, setPaperUpload] = useState(null); // the licence/passport row being uploaded
  const [proofFor, setProofFor] = useState(null); // { kind, id } waiting for a certificate file
  const proofInput = useRef(null);
  const [dialog, setDialog] = useState(null);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [account, setAccount] = useState(null); // freshly created login, shown once
  const [menu, setMenu] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [editing, setEditing] = useState(null); // { initial, lookups }
  const [salary, setSalary] = useState(null); // { current } while the salary dialog is open
  const [taxOpen, setTaxOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [payKey, setPayKey] = useState(0);

  // Tabs are addressed by key (not position), so hiding one never shifts the rest.
  const tabs = [
    { key: 'overview', label: 'Overview', icon: OverviewIcon, show: true },
    { key: 'fleet', label: 'Fleet', icon: FleetIcon, show: !!emp?.fleet },
    { key: 'pay', label: 'Pay', icon: PayIcon, show: canPay },
    { key: 'leave', label: 'Leave', icon: LeaveIcon, show: canLeave },
    { key: 'background', label: 'Qualifications', icon: BackgroundIcon, show: true },
    { key: 'documents', label: 'Documents', icon: DocsIcon, show: canDocsView },
    { key: 'bank', label: 'Bank', icon: BankIcon, show: canBankView },
    { key: 'disciplinary', label: 'Disciplinary', icon: DiscIcon, show: canDisc },
  ].filter((t) => t.show);
  const requested = searchParams.get('tab');
  const tab = tabs.some((t) => t.key === requested) ? requested : 'overview';
  const setTab = (key) => {
    const next = new URLSearchParams(searchParams);
    if (key === 'overview') next.delete('tab'); else next.set('tab', key);
    setSearchParams(next, { replace: true });
  };

  const load = useCallback(async () => {
    try {
      const { data } = await api.get(`/hr/employees/${id}`);
      setEmp(data.data);
    } catch {
      toast.error('Could not load employee');
      navigate('/hr/employees');
    } finally { setLoading(false); }
  }, [id, navigate, toast]);
  useEffect(() => { setLoading(true); load(); }, [load]);

  const loadTab = useCallback(async () => {
    if (!emp) return;
    try {
      if (tab === 'documents' && canDocsView) setDocs((await api.get(`/hr/employees/${id}/documents`)).data.data);
      if (tab === 'bank' && canBankView) setBanks((await api.get(`/hr/employees/${id}/bank-accounts`)).data.data);
      if (tab === 'disciplinary' && canDisc) setDiscs((await api.get(`/hr/employees/${id}/disciplinary`)).data.data);
      if (tab === 'background') {
        const [qualifications, experiences, certifications] = await Promise.all(BACKGROUND.map((b) => api.get(`/hr/employees/${id}/${b.key}`).then((r) => r.data.data || []).catch(() => [])));
        setBackground({ qualifications, experiences, certifications });
        if (canDocsView) setIdPapers((await api.get(`/hr/employees/${id}/id-papers`).catch(() => ({ data: { data: [] } }))).data.data || []);
      }
    } catch { /* handled globally */ }
  }, [tab, emp, id, canDocsView, canBankView, canDisc]);
  useEffect(() => { loadTab(); }, [loadTab]);

  const openDialog = (kind, initial = {}) => { setForm(initial); setDialog(kind); setMenu(null); };
  const openers = {
    doc: () => openDialog('doc', { type: 'CONTRACT', title: '' }),
    bank: () => openDialog('bank', { bankName: '', accountName: '', accountNumber: '' }),
    disc: () => openDialog('disc', { type: 'VERBAL_WARNING', title: '' }),
    login: () => openDialog('login', { role: emp?.staffType === 'DRIVER' ? 'DRIVER' : 'EMPLOYEE', username: '' }),
    status: () => openDialog('status', { status: emp?.status, statusReason: '' }),
  };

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
      if (dialog === 'qualification') {
        const lvl = EDU_LEVELS.find((l) => l.key === form.levelKey);
        const { levelKey, ...rest } = form; // eslint-disable-line no-unused-vars
        const { file, ...fields } = rest;
        const { data } = await api.post(`/hr/employees/${id}/qualifications`, { ...fields, level: lvl?.level || 'OTHER', startYear: form.startYear || null, endYear: form.endYear || null }, { _silent: true });
        if (await attachProof('qualifications', data?.data?.id, file)) toast.success('Education added');
      }
      if (dialog === 'experience') { await api.post(`/hr/employees/${id}/experiences`, form, { _silent: true }); toast.success('Experience added'); }
      if (dialog === 'certification') {
        const { file, ...fields } = form;
        const { data } = await api.post(`/hr/employees/${id}/certifications`, fields, { _silent: true });
        if (await attachProof('certifications', data?.data?.id, file)) toast.success('Certificate added');
      }
      if (dialog === 'login') {
        const { data } = await api.post(`/hr/employees/${id}/provision-user`, { role: form.role, username: form.username || undefined }, { _silent: true });
        setAccount(data.data);
        await load();
      }
      if (dialog === 'status') {
        await api.patch(`/hr/employees/${id}`, { status: form.status, ...(form.statusReason ? { statusReason: form.statusReason } : {}) }, { _silent: true });
        toast.success(`Status changed to ${title(form.status)}`);
        await load();
      }
      setDialog(null); setForm({}); loadTab();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save');
    } finally { setSaving(false); }
  };

  // Upload a certificate scan for an education or certificate record. False when the record saved but the file did not.
  const attachProof = async (kind, itemId, file) => {
    if (!file || !itemId) return true;
    try {
      const body = new FormData(); body.append('file', file);
      await api.post(`/hr/employees/${id}/${kind}/${itemId}/document`, body, { _silent: true });
      return true;
    } catch (e) {
      toast.error(`Saved, but the certificate did not upload: ${e.response?.data?.message || 'try again'}`);
      return false;
    }
  };
  const pickProof = (kind, itemId) => { setProofFor({ kind, id: itemId }); proofInput.current?.click(); };
  const onProofPicked = async (file) => {
    const target = proofFor; setProofFor(null);
    if (!file || !target) return;
    const problem = fileProblem(file);
    if (problem) { toast.error(problem); return; }
    if (await attachProof(target.kind, target.id, file)) { toast.success('Certificate attached'); loadTab(); }
  };

  const removeItem = async (kind, itemId) => {
    try {
      if (kind === 'doc') await api.delete(`/hr/employees/${id}/documents/${itemId}`);
      if (kind === 'bank') await api.delete(`/hr/employees/${id}/bank-accounts/${itemId}`);
      if (BACKGROUND.some((b) => b.key === kind)) await api.delete(`/hr/employees/${id}/${kind}/${itemId}`);
      loadTab();
    } catch { /* handled globally */ }
  };

  // Files are private: fetch with the signed-in session, then open the bytes locally.
  const openDocument = async (doc) => {
    // A driver's licence or passport lives in the fleet file store, at an address of its own.
    if (/^https?:\/\//i.test(doc.fileUrl || '')) { window.open(doc.fileUrl, '_blank', 'noopener'); return; }
    try {
      const res = await api.get(doc.fileUrl, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch { toast.error('Could not open the document'); }
  };

  const uploadPhoto = async (file) => {
    if (file.size > 5 * 1024 * 1024) { toast.error('The photo must be 5 MB or smaller'); return; }
    setUploading(true);
    try {
      const body = new FormData(); body.append('photo', file);
      const { data } = await api.post(`/hr/employees/${id}/photo`, body, { _silent: true });
      setEmp((e) => ({ ...e, profilePhotoUrl: data.data?.profilePhotoUrl || null }));
      toast.success('Photo updated');
    } catch (e) { toast.error(e.response?.data?.message || 'Could not upload the photo'); } finally { setUploading(false); }
  };
  const removePhoto = async () => {
    try {
      await api.delete(`/hr/employees/${id}/photo`, { _silent: true });
      setEmp((e) => ({ ...e, profilePhotoUrl: null }));
      toast.success('Photo removed');
    } catch (e) { toast.error(e.response?.data?.message || 'Could not remove the photo'); }
  };

  const openEdit = async () => {
    setMenu(null);
    const safe = async (url, config) => { try { const { data } = await (config ? api.get(url, config) : api.get(url)); return data.data || []; } catch { return []; } };
    const [companies, departments, branches, positions, jobGrades, employmentTypes, managers, fleetSetup] = await Promise.all([
      safe('/companies', { params: { view: 'switcher' } }), safe('/departments'), safe('/hr/branches'), safe('/hr/positions'),
      safe('/hr/job-grades'), safe('/hr/employment-types'), safe('/hr/employees/lookups/managers'), safe('/hr/employees/lookups/fleet-setup'),
    ]);
    const fleet = Array.isArray(fleetSetup) ? {} : fleetSetup;
    setEditing({ initial: formFromEmployee(emp), lookups: { companies, departments, branches, positions, jobGrades, employmentTypes, managers, vehicles: fleet.vehicles || [], coordinators: fleet.coordinators || [] } });
  };
  const onEdited = ({ account: acct, fleetStatus, failedUploads = [] }) => {
    if (failedUploads.length) toast.error(`Saved, but not: ${failedUploads.join(', ')}`);
    toast.success(fleetStatus === 'restricted' ? 'Employee updated. Fleet now shows the driver as restricted.' : fleetStatus === 'reinstated' ? 'Employee updated. The driver is available in Fleet again.' : 'Employee updated');
    if (acct) setAccount(acct);
    setEditing(null); load();
  };

  const removeEmployee = async () => {
    setMenu(null);
    if (!(await confirmBox({ title: `Delete ${emp.firstName} ${emp.lastName}?`, message: 'Their record is archived and hidden from HR lists.', confirmLabel: 'Delete', tone: 'danger' }))) return;
    try { await api.delete(`/hr/employees/${id}`, { _silent: true }); toast.success('Employee deleted'); navigate('/hr/employees'); } catch (e) { toast.error(e.response?.data?.message || 'Could not delete'); }
  };

  const openSalary = async (current) => {
    setMenu(null);
    if (current !== undefined) { setSalary({ current }); return; }
    const list = await api.get('/payroll/salary-structures', { params: { employeeId: id }, _silent: true }).then((r) => r.data?.data || []).catch(() => []);
    setSalary({ current: list.find((s) => s.isActive) || null });
  };

  const actions = useMemo(() => {
    if (!emp) return [];
    const go = (fn) => () => { setMenu(null); fn(); };
    return [
      [
        canEdit && { label: 'Edit details', icon: EditIcon, run: openEdit },
        canEdit && { label: 'Change status', icon: StatusIcon, run: openers.status },
        canEdit && !emp.user && { label: 'Create login', icon: KeyIcon, run: openers.login },
      ],
      [
        payroll.can('payroll.salary.manage') && { label: 'Set or change salary', icon: PayIcon, run: () => openSalary() },
        payroll.can('payroll.configure') && { label: 'Tax & statutory', icon: TaxIcon, run: go(() => setTaxOpen(true)) },
        canPay && { label: 'Preview pay', icon: PreviewIcon, run: go(() => setPreviewOpen(true)) },
      ],
      [
        canDocsManage && { label: 'Upload document', icon: UploadIcon, run: openers.doc },
        canBankManage && { label: 'Add bank account', icon: BankIcon, run: openers.bank },
        canDisc && { label: 'Add disciplinary record', icon: DiscIcon, run: openers.disc },
      ],
      [
        canOnboard && { label: 'Start onboarding', icon: OnboardIcon, run: go(() => navigate(`/hr/onboarding?start=${emp.id}`)) },
        canOffboard && { label: 'Start offboarding', icon: OffboardIcon, run: go(() => navigate(`/hr/offboarding?start=${emp.id}`)) },
        emp.fleet && { label: 'Open in Fleet', icon: FleetIcon, run: go(() => navigate(`/fleet/drivers/${emp.fleet.driverProfileId}`)) },
      ],
      [canDelete && { label: 'Delete employee', icon: DeleteIcon, run: removeEmployee, danger: true }],
    ].map((g) => g.filter(Boolean)).filter((g) => g.length);
  }, [emp, canEdit, canDelete, canDocsManage, canBankManage, canDisc, canOnboard, canOffboard, canPay, payroll]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading || !emp) return <PageShimmer />;

  const fleet = emp.fleet;
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const canSubmit = dialog === 'doc' ? !!(form.file && form.title) : dialog === 'login' ? !!form.role
    : dialog === 'qualification' ? !!(form.institution && form.qualification) && !(form.file && fileProblem(form.file)) : dialog === 'experience' ? !!(form.company && form.jobTitle)
      : dialog === 'certification' ? !!form.name && !(form.file && fileProblem(form.file)) : dialog === 'status' ? !!form.status && form.status !== emp.status : true;
  const describe = (kind, r) => ({
    qualifications: { primary: `${r.qualification}${r.fieldOfStudy ? ` · ${r.fieldOfStudy}` : ''}`, secondary: [r.institution, LEVEL_LABEL[r.level], yearSpan(r.startYear, r.endYear), r.grade && `Grade ${r.grade}`].filter(Boolean).join(' · ') },
    experiences: { primary: `${r.jobTitle} · ${r.company}`, secondary: [r.startDate || r.endDate ? `${fmtDate(r.startDate)} – ${r.endDate ? fmtDate(r.endDate) : 'now'}` : '', r.description].filter(Boolean).join(' · ') },
    certifications: { primary: r.name, secondary: [r.issuingBody, r.credentialId && `No. ${r.credentialId}`, r.issuedAt && `Issued ${fmtDate(r.issuedAt)}`].filter(Boolean).join(' · ') },
  }[kind]);
  const pickEmployee = { id: emp.id, employeeNo: emp.employeeNo, firstName: emp.firstName, lastName: emp.lastName };
  const tf = (props) => ({ fullWidth: true, InputLabelProps: { ...labelProps, ...(props?.type === 'date' ? { shrink: true } : {}) }, sx: fieldSx, ...props });

  return (
    <Box>
      <Button startIcon={<ArrowBackIcon />} onClick={() => navigate('/hr/employees')} sx={{ textTransform: 'none', fontWeight: 800, fontSize: TYPE.body, mb: 1.5, px: 1 }}>Back to Employees</Button>

      {account && (
        <Alert severity="success" sx={{ mb: 2, borderRadius: '14px' }} onClose={() => setAccount(null)}>
          Login created: <b>{account.loginIdentifier}</b> · temporary password <b>{account.tempPassword}</b>. It is shown only once; they must change it at first sign-in.
        </Alert>
      )}

      <Hero emp={emp} canEdit={canEdit} onPhoto={uploadPhoto} onRemovePhoto={removePhoto} uploading={uploading}>
        {canEdit && !emp.user && <Button variant="outlined" startIcon={<KeyIcon />} onClick={openers.login} sx={{ ...btn, bgcolor: 'background.paper' }}>Create login</Button>}
        {canEdit && <Button variant="contained" startIcon={<EditIcon />} onClick={openEdit} sx={btn}>Edit</Button>}
        {actions.length > 0 && <Button variant="outlined" endIcon={<MoreIcon />} onClick={(e) => setMenu(e.currentTarget)} aria-label="More actions" sx={{ ...btn, bgcolor: 'background.paper' }}>Actions</Button>}
      </Hero>

      <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)} PaperProps={{ sx: { borderRadius: '14px', minWidth: 240 } }}>
        {actions.flatMap((group, gi) => [
          gi > 0 && <Divider key={`d${gi}`} />,
          ...group.map((a) => (
            <MenuItem key={a.label} onClick={a.run} sx={{ fontSize: TYPE.body, py: 1, ...(a.danger ? { color: 'error.main' } : {}) }}>
              <ListItemIcon><a.icon fontSize="small" color={a.danger ? 'error' : undefined} /></ListItemIcon>
              <ListItemText primaryTypographyProps={{ fontSize: TYPE.body, fontWeight: 650 }}>{a.label}</ListItemText>
            </MenuItem>
          )),
        ]).filter(Boolean)}
      </Menu>

      <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" allowScrollButtonsMobile
        sx={{ mb: 2.5, borderBottom: 1, borderColor: 'divider', '& .MuiTab-root': { minHeight: 56, textTransform: 'none', fontWeight: 750, fontSize: TYPE.cardTitle, px: 2.25 }, '& .MuiTabs-indicator': { height: 3, borderRadius: '3px 3px 0 0' } }}>
        {tabs.map((t) => <Tab key={t.key} value={t.key} label={t.label} icon={<t.icon sx={{ fontSize: 21 }} />} iconPosition="start" />)}
      </Tabs>

      {tab === 'overview' && (
        <Box sx={{ ...fit(380), mb: 0 }}>
          <FieldGroup icon={WorkIcon} heading="Employment">
            <Field label="Staff type" value={title(emp.staffType)} />
            <Field label="Department" value={emp.department?.name} />
            <Field label="Position" value={emp.position?.title} />
            <Field label="Branch" value={emp.branch?.name} />
            <Field label="Job grade" value={emp.jobGrade?.name} />
            <Field label="Employment type" value={emp.employmentType?.name} />
            <Field label="Cost centre" value={emp.costCentre?.name} />
            <Field label="Reports to" value={emp.manager ? `${emp.manager.firstName} ${emp.manager.lastName}` : null} />
            <Field label="Start date" value={fmtDate(emp.employmentStartDate)} />
            <Field label="Contract end" value={fmtDate(emp.contractEndDate)} />
          </FieldGroup>
          <FieldGroup icon={ContactIcon} heading="Contact">
            <Field label="Work email" value={emp.companyEmail} />
            <Field label="Personal email" value={emp.personalEmail} />
            <Field label="Phone" value={emp.personalPhone} />
          </FieldGroup>
          <FieldGroup icon={IdIcon} heading="Identity & statutory">
            <Field label="Employee No" value={emp.employeeNo} />
            <Field label="National ID" value={emp.nationalId} />
            <Field label="TIN" value={emp.tin} />
            <Field label="Social security" value={emp.socialSecurityNumber} />
          </FieldGroup>
          <FieldGroup icon={LoginIcon} heading="Login access">
            <Field label="Login" value={emp.user ? `${emp.user.username || emp.user.email} · ${title(emp.user.role)}${emp.user.isActive === false ? ' (disabled)' : ''}` : 'No login'} />
            <Field label="Password" value={emp.user ? (emp.user.mustChangePassword ? 'Must change at next sign-in' : 'Set by the employee') : '—'} />
          </FieldGroup>
        </Box>
      )}

      {/* Equipment and kit bought for this employee (onboarding, uniforms, tools). */}
      {tab === 'overview' && (
        <Box sx={{ mt: 2 }}>
          <Panel icon={WorkIcon} title="Purchases">
            <PurchasesForRecord source={{ type: 'EMPLOYEE', id: emp.id, label: `Employee ${emp.firstName} ${emp.lastName} (${emp.employeeNo})`, department: 'HR' }} title="Bought for this employee" />
          </Panel>
        </Box>
      )}

      {tab === 'fleet' && fleet && (
        <Panel icon={FleetIcon} title="Fleet" action={(
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ rowGap: 1 }}>
            <Button endIcon={<OpenInNewIcon />} onClick={() => navigate(`/fleet/drivers/${fleet.driverProfileId}`)} sx={{ ...btn, height: 38 }}>Open in Fleet</Button>
            {fleet.truck && <Button endIcon={<OpenInNewIcon />} onClick={() => navigate(`/fleet/vehicles/${fleet.truck.id}`)} sx={{ ...btn, height: 38 }}>Open truck</Button>}
          </Stack>
        )}
        >
          <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary', mb: 2 }}>From Fleet and Compliance. Change truck, coordinator or licence there; HR shows it here.</Typography>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))' }}>
            <Field label="Driver ID" value={fleet.driverCode} />
            <Field label="Driver status" value={pretty(fleet.opStatus)} />
            <Field label="Category" value={pretty(fleet.category)} />
            <Field label="Current truck" value={fleet.truck ? `${fleet.truck.registrationNumber} (${pretty(fleet.truck.status)})` : 'No truck assigned'} />
            <Field label="Trailer" value={fleet.trailer?.registrationNumber} />
            <Field label="Transport coordinator" value={fleet.coordinator?.name} />
            <Field label="Licence number" value={fleet.licence?.number} />
            <Field label="Licence class" value={fleet.licence?.class} />
            <Box>
              <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary', fontWeight: 600 }}>Licence expiry</Typography>
              <Stack direction="row" spacing={1} alignItems="center">
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 650 }}>{fmtDate(fleet.licence?.expiry)}</Typography>
                {LICENCE_CHIP[fleet.licence?.status] && <Chip size="small" variant="outlined" color={LICENCE_CHIP[fleet.licence.status].color} label={LICENCE_CHIP[fleet.licence.status].label} />}
              </Stack>
            </Box>
          </Box>
        </Panel>
      )}

      {tab === 'pay' && canPay && (
        <PayTab emp={emp} payroll={payroll} reloadKey={payKey} onSet={(current) => openSalary(current)} onProfile={() => setTaxOpen(true)} onPreview={() => setPreviewOpen(true)} />
      )}

      {tab === 'leave' && canLeave && <LeaveTab emp={emp} />}

      {tab === 'background' && (
        <Stack spacing={2.5}>
          <input ref={proofInput} type="file" hidden accept="application/pdf,image/jpeg,image/png,image/webp" data-testid="row-proof-file"
            onChange={(e) => { onProofPicked(e.target.files?.[0] || null); e.target.value = ''; }} />
          {canDocsView && (
            <Panel icon={PassportIcon} title="Driving licence & passport">
              <Stack spacing={1}>
                {idPapers.map((p) => {
                  const d = p.document;
                  const expiry = d ? expiryState(d.expiresAt) : null;
                  const required = p.requirement?.required;
                  return (
                    <Row key={p.key} icon={PassportIcon} primary={p.title}
                      secondary={d ? [d.description, d.expiresAt && `Expires ${fmtDate(d.expiresAt)}`, d.fileName].filter(Boolean).join(' · ') : (required ? 'Required for drivers. Not uploaded yet.' : 'Optional. Not uploaded yet.')}
                      extra={<>
                        {d ? <Chip size="small" color="success" variant="outlined" label="On file" /> : required && <Chip size="small" color="warning" variant="outlined" label="Missing" />}
                        {expiry && <Chip size="small" variant="outlined" color={expiry.color} label={expiry.label} />}
                      </>}
                      actions={<>
                        {d?.fileUrl && <Tooltip title="Open"><IconButton size="small" aria-label={`Open ${p.title}`} onClick={() => openDocument(d)}><OpenInNewIcon fontSize="small" /></IconButton></Tooltip>}
                        {canDocsManage && <Button size="small" startIcon={<UploadIcon />} onClick={() => setPaperUpload({ id: p.key, requirement: p.requirement })} sx={{ ...btn, height: 34 }}>{d ? 'Replace' : 'Upload'}</Button>}
                      </>} />
                  );
                })}
                {!idPapers.length && <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary' }}>Loading…</Typography>}
              </Stack>
            </Panel>
          )}
          {BACKGROUND.map((b) => (
            <Panel key={b.key} icon={BackgroundIcon} title={b.title} action={canEdit && <Button startIcon={<AddIcon />} onClick={() => openDialog(b.dialog, b.key === 'qualifications' ? { levelKey: 'BACHELOR' } : {})} sx={{ ...btn, height: 36 }}>{b.add}</Button>}>
              <Stack spacing={1}>
                {background[b.key].map((r) => {
                  const d = describe(b.key, r);
                  const expiry = b.key === 'certifications' ? expiryState(r.expiresAt) : null;
                  return (
                    <Row key={r.id} icon={BackgroundIcon} primary={d.primary} secondary={d.secondary || null}
                      extra={<>
                        {expiry && <Chip size="small" variant="outlined" color={expiry.color} label={expiry.label} />}
                        {r.document && <Chip size="small" icon={<AttachIcon />} variant="outlined" color="primary" label="Certificate attached" />}
                      </>}
                      actions={<>
                        {r.document?.fileUrl && canDocsView && <Tooltip title="Open certificate"><IconButton size="small" aria-label={`Open certificate for ${d.primary}`} onClick={() => openDocument(r.document)}><OpenInNewIcon fontSize="small" /></IconButton></Tooltip>}
                        {canEdit && b.key !== 'experiences' && <Tooltip title={r.document ? 'Replace certificate' : 'Attach certificate'}><IconButton size="small" aria-label={`Attach certificate for ${d.primary}`} onClick={() => pickProof(b.key, r.id)}><AttachIcon fontSize="small" /></IconButton></Tooltip>}
                        {canEdit && <Tooltip title="Remove"><IconButton size="small" color="error" aria-label={`Remove ${d.primary}`} onClick={() => removeItem(b.key, r.id)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>}
                      </>} />
                  );
                })}
                {!background[b.key].length && <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary' }}>Nothing recorded yet.</Typography>}
              </Stack>
            </Panel>
          ))}
        </Stack>
      )}

      {tab === 'documents' && canDocsView && (
        <Panel icon={DocsIcon} title="Documents" action={canDocsManage && docs.length > 0 && <Button variant="contained" startIcon={<AddIcon />} onClick={openers.doc} sx={btn}>Upload document</Button>}>
          {docs.length ? (
            <Stack spacing={1}>
              {docs.map((d) => {
                const expiry = expiryState(d.expiresAt);
                return (
                  <Row key={d.id} icon={DocsIcon} primary={d.title} secondary={`${title(d.type)}${d.fileName ? ` · ${d.fileName}` : ''}${d.hasFile ? '' : ' · no file attached'}`}
                    extra={expiry && <Chip size="small" variant="outlined" color={expiry.color} label={expiry.label} />}
                    actions={<>
                      {d.fileUrl && <Tooltip title="Open"><IconButton size="small" aria-label={`Open ${d.title}`} onClick={() => openDocument(d)}><OpenInNewIcon fontSize="small" /></IconButton></Tooltip>}
                      {canDocsManage && <Tooltip title="Remove"><IconButton size="small" color="error" aria-label={`Remove ${d.title}`} onClick={() => removeItem('doc', d.id)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>}
                    </>} />
                );
              })}
            </Stack>
          ) : (
            <Empty icon={UploadIcon} heading="No documents yet" text="Upload and manage employee documents such as IDs, certificates, contracts and other relevant files."
              action={canDocsManage && <Button variant="outlined" startIcon={<UploadIcon />} onClick={openers.doc} sx={btn}>Upload document</Button>} />
          )}
        </Panel>
      )}

      {tab === 'bank' && canBankView && (
        <Panel icon={BankIcon} title="Bank accounts" action={canBankManage && banks.length > 0 && <Button variant="contained" startIcon={<AddIcon />} onClick={openers.bank} sx={btn}>Add account</Button>}>
          {banks.length ? (
            <Stack spacing={1}>
              {banks.map((b) => (
                <Row key={b.id} icon={BankIcon} primary={`${b.bankName} · ${b.accountNumber}`} secondary={b.accountName}
                  extra={b.isPrimary && <Chip size="small" color="primary" label="Primary" />}
                  actions={canBankManage && <IconButton size="small" color="error" aria-label={`Remove ${b.bankName}`} onClick={() => removeItem('bank', b.id)}><DeleteIcon fontSize="small" /></IconButton>} />
              ))}
            </Stack>
          ) : (
            <Empty icon={BankIcon} heading="No bank accounts on file" text="Salaries are paid to the primary account."
              action={canBankManage && <Button variant="outlined" startIcon={<AddIcon />} onClick={openers.bank} sx={btn}>Add account</Button>} />
          )}
        </Panel>
      )}

      {tab === 'disciplinary' && canDisc && (
        <Panel icon={DiscIcon} title="Disciplinary records" action={discs.length > 0 && <Button variant="contained" startIcon={<AddIcon />} onClick={openers.disc} sx={btn}>Add record</Button>}>
          {discs.length ? (
            <Stack spacing={1}>
              {discs.map((r) => <Row key={r.id} icon={DiscIcon} primary={r.title} extra={<Chip size="small" label={title(r.type)} />} secondary={`${title(r.status)}${r.incidentDate ? ` · ${fmtDate(r.incidentDate)}` : ''}`} />)}
            </Stack>
          ) : (
            <Empty icon={DiscIcon} heading="No disciplinary records" text="Warnings, suspensions and other actions are kept here."
              action={<Button variant="outlined" startIcon={<AddIcon />} onClick={openers.disc} sx={btn}>Add record</Button>} />
          )}
        </Panel>
      )}

      <Dialog open={!!dialog} onClose={() => setDialog(null)} maxWidth="sm" fullWidth aria-labelledby="emp-dialog-title" PaperProps={{ sx: { borderRadius: '16px' } }}>
        <DialogContent sx={{ p: 3 }}>
          <Typography id="emp-dialog-title" sx={{ fontSize: TYPE.section, fontWeight: 850, mb: 2.5 }}>{DIALOG_TITLES[dialog] || ''}</Typography>
          <Stack spacing={2}>
            {dialog === 'doc' && (<>
              <Button component="label" variant="outlined" startIcon={<UploadIcon />} sx={{ ...btn, height: 52, borderStyle: 'dashed' }}>
                {form.file ? form.file.name : 'Choose file (PDF, image or Word)'}
                <input hidden type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx" aria-label="Document file"
                  onChange={(e) => { const file = e.target.files?.[0]; if (file) setForm((f) => ({ ...f, file, title: f.title || file.name.replace(/\.[^.]+$/, '') })); }} />
              </Button>
              <TextField {...tf({ label: 'Title', required: true, value: form.title || '', onChange: set('title') })} />
              <TextField select {...tf({ label: 'Type', value: form.type || 'OTHER', onChange: set('type') })}>
                {DOC_TYPES.map((t) => <MenuItem key={t} value={t}>{title(t)}</MenuItem>)}
              </TextField>
              <Stack direction="row" spacing={2}>
                <TextField {...tf({ label: 'Issued', type: 'date', value: form.issuedAt || '', onChange: set('issuedAt') })} />
                <TextField {...tf({ label: 'Expires', type: 'date', value: form.expiresAt || '', onChange: set('expiresAt'), helperText: 'HR is reminded 30 days before' })} />
              </Stack>
            </>)}
            {dialog === 'bank' && (<>
              <TextField {...tf({ label: 'Bank name', value: form.bankName || '', onChange: set('bankName') })} />
              <TextField {...tf({ label: 'Account name', value: form.accountName || '', onChange: set('accountName') })} />
              <TextField {...tf({ label: 'Account number', value: form.accountNumber || '', onChange: set('accountNumber') })} />
            </>)}
            {dialog === 'disc' && (<>
              <TextField {...tf({ label: 'Title', value: form.title || '', onChange: set('title') })} />
              <TextField select {...tf({ label: 'Type', value: form.type || 'VERBAL_WARNING', onChange: set('type') })}>
                {DISC_TYPES.map((t) => <MenuItem key={t} value={t}>{title(t)}</MenuItem>)}
              </TextField>
              <TextField {...tf({ label: 'Description', multiline: true, minRows: 2, value: form.description || '', onChange: set('description') })} />
            </>)}
            {dialog === 'qualification' && (<>
              <TextField select {...tf({ label: 'Level', value: form.levelKey || 'BACHELOR', onChange: (e) => { const lvl = EDU_LEVELS.find((l) => l.key === e.target.value); setForm((f) => ({ ...f, levelKey: e.target.value, qualification: f.qualification || lvl?.suggest || '' })); } })}>
                {EDU_LEVELS.map((l) => <MenuItem key={l.key} value={l.key}>{l.label}</MenuItem>)}
              </TextField>
              <TextField {...tf({ label: 'School / institution', required: true, value: form.institution || '', onChange: set('institution') })} />
              <TextField {...tf({ label: 'Qualification', required: true, value: form.qualification || '', onChange: set('qualification') })} />
              <TextField {...tf({ label: 'Field of study', value: form.fieldOfStudy || '', onChange: set('fieldOfStudy') })} />
              <Stack direction="row" spacing={2}>
                <TextField {...tf({ label: 'From (year)', type: 'number', value: form.startYear || '', onChange: set('startYear') })} />
                <TextField {...tf({ label: 'To (year)', type: 'number', value: form.endYear || '', onChange: set('endYear') })} />
                <TextField {...tf({ label: 'Grade', value: form.grade || '', onChange: set('grade') })} />
              </Stack>
              <ProofField file={form.file || null} onChange={(file) => setForm((f) => ({ ...f, file }))} />
            </>)}
            {dialog === 'experience' && (<>
              <TextField {...tf({ label: 'Employer', required: true, value: form.company || '', onChange: set('company') })} />
              <TextField {...tf({ label: 'Job title', required: true, value: form.jobTitle || '', onChange: set('jobTitle') })} />
              <Stack direction="row" spacing={2}>
                <TextField {...tf({ label: 'From', type: 'date', value: form.startDate || '', onChange: set('startDate') })} />
                <TextField {...tf({ label: 'To', type: 'date', value: form.endDate || '', onChange: set('endDate'), helperText: 'Empty if current' })} />
              </Stack>
              <TextField {...tf({ label: 'Responsibilities', multiline: true, minRows: 2, value: form.description || '', onChange: set('description') })} />
            </>)}
            {dialog === 'certification' && (<>
              <TextField {...tf({ label: 'Certificate', required: true, value: form.name || '', onChange: set('name') })} />
              <TextField {...tf({ label: 'Issued by', value: form.issuingBody || '', onChange: set('issuingBody') })} />
              <TextField {...tf({ label: 'Certificate number', value: form.credentialId || '', onChange: set('credentialId') })} />
              <Stack direction="row" spacing={2}>
                <TextField {...tf({ label: 'Issued', type: 'date', value: form.issuedAt || '', onChange: set('issuedAt') })} />
                <TextField {...tf({ label: 'Expires', type: 'date', value: form.expiresAt || '', onChange: set('expiresAt') })} />
              </Stack>
              <ProofField file={form.file || null} onChange={(file) => setForm((f) => ({ ...f, file }))} />
            </>)}
            {dialog === 'login' && (<>
              <TextField select {...tf({ label: 'Role', value: form.role || 'EMPLOYEE', onChange: set('role') })}>
                {LOGIN_ROLES.map((r) => <MenuItem key={r} value={r}>{title(r)}</MenuItem>)}
              </TextField>
              <TextField {...tf({ label: 'Username (optional)', value: form.username || '', onChange: set('username'), helperText: form.role === 'DRIVER' ? 'Defaults to the truck registration.' : 'Defaults to the work email.' })} />
            </>)}
            {dialog === 'status' && (<>
              <TextField select {...tf({ label: 'New status', value: form.status || '', onChange: set('status') })}>
                {EMPLOYEE_STATUSES.map((s) => (
                  <MenuItem key={s} value={s}><Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: STATUS_COLOR[s], mr: 1.25, display: 'inline-block' }} />{title(s)}</MenuItem>
                ))}
              </TextField>
              <TextField {...tf({ label: 'Reason (optional)', multiline: true, minRows: 2, value: form.statusReason || '', onChange: set('statusReason') })} />
              {emp.fleet && ['SUSPENDED', 'RESIGNED', 'TERMINATED', 'RETIRED', 'DECEASED'].includes(form.status) && (
                <Alert severity="info" sx={{ borderRadius: '12px' }}>Fleet will stop assigning this driver.</Alert>
              )}
            </>)}
          </Stack>
          <Stack direction="row" spacing={1.25} justifyContent="flex-end" sx={{ mt: 3 }}>
            <Button variant="outlined" onClick={() => setDialog(null)} sx={{ ...btn, color: 'text.primary', borderColor: 'divider' }}>Cancel</Button>
            <Button variant="contained" onClick={submit} disabled={saving || !canSubmit} sx={btn}>{saving ? 'Saving…' : 'Save'}</Button>
          </Stack>
        </DialogContent>
      </Dialog>

      <StepDocumentDialog open={Boolean(paperUpload)} task={paperUpload} isDriver={emp.staffType === 'DRIVER'}
        uploadUrl={paperUpload ? `/hr/employees/${id}/id-papers/${paperUpload.id}` : ''} onClose={() => setPaperUpload(null)}
        onUploaded={(_doc, fleetSynced) => { setPaperUpload(null); toast.success(fleetSynced ? 'Saved, and sent to the driver’s fleet profile' : 'Saved on the employee file'); loadTab(); }} />
      {editing && <EmployeeFormDialog open mode="edit" initial={editing.initial} lookups={editing.lookups} canDocs={canDocsManage} canBank={canBankManage} toast={toast} onClose={() => setEditing(null)} onSaved={onEdited} />}
      <StructureDialog open={!!salary} employee={pickEmployee} current={salary?.current || null} onClose={() => setSalary(null)} onDone={() => { setSalary(null); setPayKey((k) => k + 1); }} />
      {taxOpen && <ProfileDialog employee={pickEmployee} onClose={() => setTaxOpen(false)} onDone={() => setTaxOpen(false)} />}
      {previewOpen && <PreviewDialog employee={pickEmployee} onClose={() => setPreviewOpen(false)} />}
    </Box>
  );
}

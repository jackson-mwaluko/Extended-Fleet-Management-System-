import { useEffect, useState, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Box, Typography, Stack, Button, TextField,
  Avatar, IconButton, Alert, InputAdornment, Tooltip,
  Skeleton, Switch } from '@mui/material';
import { alpha } from '@mui/material/styles';
import EditIcon from '@mui/icons-material/EditOutlined';
import SaveIcon from '@mui/icons-material/SaveOutlined';
import CloseIcon from '@mui/icons-material/Close';
import CameraAltIcon from '@mui/icons-material/CameraAltOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import VisibilityIcon from '@mui/icons-material/Visibility';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff';
import LockResetIcon from '@mui/icons-material/LockResetOutlined';
import BadgeOutlinedIcon from '@mui/icons-material/BadgeOutlined';
import EmailOutlinedIcon from '@mui/icons-material/EmailOutlined';
import PhoneOutlinedIcon from '@mui/icons-material/PhoneOutlined';
import ApartmentOutlinedIcon from '@mui/icons-material/ApartmentOutlined';
import BusinessOutlinedIcon from '@mui/icons-material/BusinessOutlined';
import EventOutlinedIcon from '@mui/icons-material/EventOutlined';
import AccessTimeOutlinedIcon from '@mui/icons-material/AccessTimeOutlined';
import NotificationsActiveOutlinedIcon from '@mui/icons-material/NotificationsActiveOutlined';
import NotificationsOffOutlinedIcon from '@mui/icons-material/NotificationsOffOutlined';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import RefreshIcon from '@mui/icons-material/RefreshOutlined';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useI18n } from '../context/I18nContext.jsx';
import { fleetDriverCode, fleetDriverText } from '../i18n/fleetDriverCopy.js';
import { useBrand } from '../theme/brand.js';
import { noAutofill, phoneLooksWrong } from '../components/common/SafeFields.jsx';
import CheckIcon from '@mui/icons-material/CheckRounded';
import WarningAmberIcon from '@mui/icons-material/WarningAmberRounded';

const ROLE_LABELS = {
  SUPER_ADMIN: 'Super Admin', ICT_ADMIN: 'ICT Administrator',
  ICT_TECHNICIAN: 'ICT Technician', DEPARTMENT_MANAGER: 'Department Manager', WORKSHOP_MANAGER: 'Workshop Manager', EMPLOYEE: 'Employee',
  DRIVER: 'Driver', TRANSPORT_COORDINATOR: 'Transport Coordinator', TRANSPORT_MANAGER: 'Transport Manager', OPERATIONS_MANAGER: 'Operations Manager', SHEQ_OFFICER: 'SHEQ Officer', SHEQ_MANAGER: 'SHEQ Manager',
  HR_MANAGER: 'HR Manager', FINANCE_MANAGER: 'Finance Manager', FINANCE_OFFICER: 'Finance Officer', FINANCE_ASSISTANT: 'Finance Assistant', GENERAL_MANAGER: 'General Manager', GCFO: 'Group CFO', GCEO: 'Group CEO', TREASURY: 'Treasury',
};
const ROLE_COLORS = {
  SUPER_ADMIN: 'error', ICT_ADMIN: 'secondary', ICT_TECHNICIAN: 'primary',
  DEPARTMENT_MANAGER: 'info', WORKSHOP_MANAGER: 'secondary', EMPLOYEE: 'default', DRIVER: 'warning', TRANSPORT_COORDINATOR: 'info', TRANSPORT_MANAGER: 'primary', OPERATIONS_MANAGER: 'secondary', SHEQ_OFFICER: 'success', SHEQ_MANAGER: 'success',
  HR_MANAGER: 'secondary', FINANCE_MANAGER: 'primary', FINANCE_OFFICER: 'info', FINANCE_ASSISTANT: 'info', GENERAL_MANAGER: 'secondary', GCFO: 'warning', GCEO: 'error', TREASURY: 'success',
};

const btnSx = { borderRadius: 2, textTransform: 'none', fontWeight: 700 };

function chipSx(color) {
  if (!color || color === 'default') return { borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette.text.primary, 0.08), color: 'text.secondary' };
  return { borderRadius: 1.5, fontWeight: 700, bgcolor: (t) => alpha(t.palette[color].main, 0.15), color: `${color}.main` };
}

function passwordScore(pw) {
  if (!pw) return 0;
  let s = 0;
  if (pw.length >= 8) s += 1;
  if (pw.length >= 12) s += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s += 1;
  if (/\d/.test(pw)) s += 1;
  if (/[^A-Za-z0-9]/.test(pw)) s += 1;
  return Math.min(s, 4);
}
const STRENGTH = ['', 'Weak', 'Fair', 'Good', 'Strong'];
/** The things a good password has, each ticked as it is met. Exported for the tests. */
export const passwordChecks = (pw, minLength = 8) => [
  ['len', `At least ${minLength} characters`, (pw || '').length >= minLength],
  ['case', 'Upper and lower case', /[a-z]/.test(pw || '') && /[A-Z]/.test(pw || '')],
  ['num', 'A number', /\d/.test(pw || '')],
  ['sym', 'A symbol', /[^A-Za-z0-9]/.test(pw || '')],
];
/** A phone field that holds an email or no digits is probably a mistake. Exported for the tests. */
export { phoneLooksWrong };
const STRENGTH_COLOR = ['inherit', 'error', 'warning', 'info', 'success'];

export default function MyProfile() {
  const B = useBrand();
  const { user, updateUser } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const passwordRequired = Boolean(user?.mustChangePassword);
  const { toast } = useToast();
  const { lang } = useI18n();
  const L = (text, fallback) => fleetDriverText(lang, text, fallback);
  const C = (code, fallback) => fleetDriverCode(lang, code, fallback);
  const locale = lang === 'sw' ? 'sw-TZ' : undefined;
  const fileRef = useRef(null);

  const [profile, setProfile] = useState(null);
  const [profileError, setProfileError] = useState('');
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ firstName: '', lastName: '', jobTitle: '', phone: '' });
  const [savingProfile, setSavingProfile] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);

  const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [showPw, setShowPw] = useState({ current: false, next: false, confirm: false });
  const [pwError, setPwError] = useState('');
  const [savingPw, setSavingPw] = useState(false);

  const [prefsBusy, setPrefsBusy] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);

  const load = async () => {
    setLoading(true);
    setProfileError('');
    try {
      const { data } = await api.get('/profile', { _silent: true });
      setProfile(data.data);
      setForm({ firstName: data.data.firstName, lastName: data.data.lastName, jobTitle: data.data.jobTitle || '', phone: data.data.phone || '' });
    } catch (error) {
      setProfile(null);
      setProfileError(error.response?.data?.message || L('Your profile could not be loaded. Please retry.'));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const saveProfile = async () => {
    if (!form.firstName.trim() || !form.lastName.trim()) { toast.error(L('First and last name are required')); return; }
    setSavingProfile(true);
    try {
      const { data } = await api.patch('/profile', form, { _silent: true });
      setProfile(data.data);
      updateUser({ firstName: data.data.firstName, lastName: data.data.lastName, jobTitle: data.data.jobTitle });
      toast.success(L('Profile updated'));
      setEditing(false);
    } catch (e) {
      toast.error(e.response?.data?.message || L('Could not save changes'));
    } finally {
      setSavingProfile(false);
    }
  };

  const cancelEdit = () => {
    setForm({ firstName: profile.firstName, lastName: profile.lastName, jobTitle: profile.jobTitle || '', phone: profile.phone || '' });
    setEditing(false);
  };

  const pickAvatar = () => fileRef.current?.click();
  const onAvatarChosen = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAvatarBusy(true);
    try {
      const fd = new FormData();
      fd.append('avatar', file);
      const { data } = await api.post('/profile/avatar', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      setProfile(data.data);
      updateUser({ avatarUrl: data.data.avatarUrl });
      toast.success(L('Profile photo updated'));
    } catch (err) {
      toast.error(err.response?.data?.message || L('Could not upload that image'));
    } finally {
      setAvatarBusy(false);
    }
  };
  const removeAvatar = async () => {
    setAvatarBusy(true);
    try {
      const { data } = await api.delete('/profile/avatar');
      setProfile(data.data);
      updateUser({ avatarUrl: null });
      toast.success(L('Photo removed'));
    } finally {
      setAvatarBusy(false);
    }
  };

  const changePassword = async () => {
    setPwError('');
    // Drivers may use simple passwords such as 12345678 or their trailer number.
    const minLength = user?.role === 'DRIVER' ? 4 : 8;
    if (pw.newPassword.trim().length < minLength) {
      setPwError(minLength === 4 ? L('New password must be at least 4 characters') : L('New password must be at least 8 characters'));
      return;
    }
    if (pw.newPassword !== pw.confirm) { setPwError(L('New password and confirmation do not match')); return; }
    setSavingPw(true);
    try {
      const { data } = await api.post('/profile/change-password', {
        currentPassword: pw.currentPassword, newPassword: pw.newPassword,
      }, { _silent: true });
      toast.success(data.message || L('Password updated'));
      updateUser({ mustChangePassword: false });
      setPw({ currentPassword: '', newPassword: '', confirm: '' });
      if (passwordRequired) {
        const returnTo = location.state?.passwordReturnTo;
        navigate(typeof returnTo === 'string' && returnTo.startsWith('/') && !returnTo.startsWith('//')
          ? returnTo : '/', { replace: true });
      }
    } catch (e) {
      setPwError(e.response?.data?.message || L('Could not update your password'));
    } finally {
      setSavingPw(false);
    }
  };

  const score = passwordScore(pw.newPassword);
  const initials = `${profile?.firstName?.[0] || ''}${profile?.lastName?.[0] || ''}`;

  const setPref = async (patch) => {
    setPrefsBusy(true);
    try {
      const { data } = await api.patch('/profile/notifications', patch, { _silent: true });
      setProfile(data.data);
    } catch (e) {
      toast.error(e.response?.data?.message || L('Could not update your preference'));
    } finally {
      setPrefsBusy(false);
    }
  };

  const toggleAll = (enabled) => setPref({ notifyInApp: enabled, notifyEmail: enabled });

  const sendTestEmail = async () => {
    setTestingEmail(true);
    try {
      const { data } = await api.post('/profile/test-email', {}, { _silent: true });
      toast.success(data.message || L('Test email sent'));
    } catch (e) {
      toast.error(e.response?.data?.message || L('Could not send a test email'));
    } finally {
      setTestingEmail(false);
    }
  };

  const card = { p: { xs: 2, md: 2.5 }, borderRadius: '22px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)' };
  const sectionHead = (Icon, title, sub, action, tone) => (
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.75 }}>
      <Box sx={{ width: 42, height: 42, borderRadius: '13px', display: 'grid', placeItems: 'center', color: tone || B.main, bgcolor: alpha(tone || B.main, 0.11), flexShrink: 0 }}><Icon fontSize="small" /></Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 17, fontWeight: 900, letterSpacing: '-0.01em' }}>{title}</Typography>
        {sub && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{sub}</Typography>}
      </Box>
      {action}
    </Stack>
  );

  const Hero = () => (
    <Box sx={{ position: 'relative', overflow: 'hidden', mb: 2, borderRadius: '26px', color: '#fff', background: B.banner, boxShadow: `0 24px 48px -32px ${B.deep}` }}>
      <Box aria-hidden sx={{ position: 'absolute', top: -80, right: -40, width: 280, height: 280, borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,255,255,.22), transparent 65%)' }} />
      <Box aria-hidden sx={{ position: 'absolute', bottom: -90, left: '35%', width: 260, height: 260, borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,255,255,.12), transparent 65%)' }} />
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 2, md: 3 }} alignItems={{ xs: 'flex-start', md: 'center' }} sx={{ position: 'relative', p: { xs: 2.25, md: 3 } }}>
        {profile ? (
          <Box sx={{ position: 'relative', flexShrink: 0 }}>
            <Avatar src={profile.avatarUrl || undefined}
              sx={{ width: { xs: 88, md: 112 }, height: { xs: 88, md: 112 }, fontSize: { xs: 30, md: 38 }, fontWeight: 900, color: B.main, bgcolor: '#fff', border: '4px solid rgba(255,255,255,.75)', boxShadow: '0 16px 30px -14px rgba(0,0,0,.45)' }}>
              {initials}
            </Avatar>
            <Tooltip title={L('Change photo')}>
              <IconButton onClick={pickAvatar} disabled={avatarBusy} size="small" aria-label={L('Change photo')}
                sx={{ position: 'absolute', bottom: 2, right: 2, width: 34, height: 34, color: B.main, bgcolor: '#fff', boxShadow: '0 6px 14px -6px rgba(0,0,0,.45)', '&:hover': { bgcolor: '#fff' } }}>
                <CameraAltIcon sx={{ fontSize: 18 }} />
              </IconButton>
            </Tooltip>
            <input ref={fileRef} type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp" onChange={onAvatarChosen} />
          </Box>
        ) : (
          <Box sx={{ width: 62, height: 62, borderRadius: '18px', display: 'grid', placeItems: 'center', bgcolor: 'rgba(255,255,255,.18)', flexShrink: 0 }}><BadgeOutlinedIcon sx={{ fontSize: 32 }} /></Box>
        )}
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ fontSize: 12, fontWeight: 800, letterSpacing: '.12em', textTransform: 'uppercase', opacity: 0.8 }}>{L('My Profile')}</Typography>
          <Typography component="h1" sx={{ fontSize: { xs: 26, md: 34 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.1 }}>
            {profile ? `${profile.firstName} ${profile.lastName}` : L('My Profile')}
          </Typography>
          <Typography sx={{ fontSize: 14.5, opacity: 0.9, mt: 0.4 }}>
            {profile ? [profile.jobTitle || L('No job title set'), profile.company?.name].filter(Boolean).join(' · ') : L('Manage your personal details, profile photo, and password — no admin needed.')}
          </Typography>
          {profile && (
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
              {[C(profile.role, ROLE_LABELS[profile.role]), profile.department?.name].filter(Boolean).map((x) => (
                <Box key={x} component="span" sx={{ px: 1.2, py: 0.45, borderRadius: 99, fontSize: 12.5, fontWeight: 800, bgcolor: 'rgba(255,255,255,.18)', border: '1px solid rgba(255,255,255,.25)' }}>{x}</Box>
              ))}
            </Stack>
          )}
        </Box>
        {profile && (
          <Stack spacing={1} sx={{ flexShrink: 0, minWidth: { md: 220 } }}>
            {[[EventOutlinedIcon, L('Member since'), new Date(profile.createdAt).toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' })],
              [AccessTimeOutlinedIcon, L('Last login'), profile.lastLoginAt ? new Date(profile.lastLoginAt).toLocaleString(locale) : L('This is your first session')]].map(([Icon, label, value]) => (
              <Stack key={label} direction="row" spacing={1} alignItems="center" sx={{ px: 1.25, py: 0.9, borderRadius: '14px', bgcolor: 'rgba(255,255,255,.14)', border: '1px solid rgba(255,255,255,.2)' }}>
                <Icon sx={{ fontSize: 19, opacity: 0.85 }} />
                <Box><Typography sx={{ fontSize: 11.5, opacity: 0.8 }}>{label}</Typography><Typography sx={{ fontSize: 13, fontWeight: 800 }}>{value}</Typography></Box>
              </Stack>
            ))}
            {profile.avatarUrl && (
              <Button size="small" startIcon={<DeleteIcon fontSize="small" />} onClick={removeAvatar} disabled={avatarBusy} sx={{ ...btnSx, color: '#fff', alignSelf: 'flex-start', opacity: 0.9 }}>{L('Remove photo')}</Button>
            )}
          </Stack>
        )}
      </Stack>
    </Box>
  );

  const minPw = user?.role === 'DRIVER' ? 4 : 8;
  const checks = passwordChecks(pw.newPassword, minPw);
  const matches = pw.confirm.length > 0 && pw.confirm === pw.newPassword;
  const strengthColor = ['#94a3b8', '#dc2626', '#d97706', '#2563eb', '#16a34a'][score];
  const passwordCard = (
    <Box sx={{ ...card, ...(passwordRequired ? { borderColor: alpha('#d97706', 0.5) } : {}) }}>
      {sectionHead(LockResetIcon, L('Change Password'), L('Update your password any time — no admin approval needed. Changing it signs you out of your other devices.'))}
      {pwError && <Alert severity="error" sx={{ mb: 2, borderRadius: '12px' }}>{pwError}</Alert>}
      <Box sx={{ display: 'grid', gap: 1.75, gridTemplateColumns: { xs: '1fr', md: 'minmax(0,1.4fr) minmax(0,1fr)' } }}>
        <Stack spacing={1.5}>
          <PasswordField label={L('Current password')} value={pw.currentPassword} show={showPw.current} onToggle={() => setShowPw((x) => ({ ...x, current: !x.current }))} onChange={(v) => setPw({ ...pw, currentPassword: v })} />
          <PasswordField label={L('New password')} value={pw.newPassword} show={showPw.next} onToggle={() => setShowPw((x) => ({ ...x, next: !x.next }))} onChange={(v) => setPw({ ...pw, newPassword: v })} />
          <PasswordField label={L('Confirm new password')} value={pw.confirm} show={showPw.confirm} onToggle={() => setShowPw((x) => ({ ...x, confirm: !x.confirm }))} onChange={(v) => setPw({ ...pw, confirm: v })} />
          {pw.confirm && !matches && <Typography sx={{ fontSize: 12.5, color: 'error.main', fontWeight: 700 }}>{L('New password and confirmation do not match')}</Typography>}
        </Stack>
        {/* How strong it is, and what is still missing */}
        <Box sx={{ p: 1.75, borderRadius: '16px', bgcolor: alpha(B.main, 0.04), border: '1px solid', borderColor: alpha(B.main, 0.14) }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Typography sx={{ fontSize: 13, fontWeight: 800 }}>{L('Strength')}</Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 900, color: strengthColor }}>{pw.newPassword ? L(STRENGTH[score]) : '—'}</Typography>
          </Stack>
          <Stack direction="row" spacing={0.5} sx={{ mt: 0.75 }}>
            {[1, 2, 3, 4].map((i) => <Box key={i} sx={{ flex: 1, height: 7, borderRadius: 99, bgcolor: i <= score ? strengthColor : (t) => alpha(t.palette.text.primary, 0.08) }} />)}
          </Stack>
          <Stack spacing={0.8} sx={{ mt: 1.5 }}>
            {checks.map(([k, label, ok]) => (
              <Stack key={k} direction="row" spacing={1} alignItems="center">
                <Box sx={{ width: 20, height: 20, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color: '#fff', bgcolor: ok ? '#16a34a' : 'transparent', border: '1.5px solid', borderColor: ok ? '#16a34a' : 'divider' }}>{ok && <CheckIcon sx={{ fontSize: 14 }} />}</Box>
                <Typography sx={{ fontSize: 13, fontWeight: ok ? 750 : 500, color: ok ? 'text.primary' : 'text.secondary' }}>{L(label)}</Typography>
              </Stack>
            ))}
          </Stack>
        </Box>
      </Box>
      <Stack direction="row" justifyContent="flex-end" sx={{ mt: 2 }}>
        <Button variant="contained" disableElevation startIcon={<LockResetIcon />} onClick={changePassword}
          disabled={savingPw || !pw.currentPassword || !pw.newPassword || !pw.confirm}
          sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 800, height: 42, px: 2.25, bgcolor: B.main, '&:hover': { bgcolor: B.dark } }}>
          {savingPw ? L('Updating…') : L('Update Password')}
        </Button>
      </Stack>
    </Box>
  );

  if (loading) {
    return (
      <Box sx={{ '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } }, animation: 'fleetopsFadeUp .42s ease both' }}>
        {Hero()}
        <Skeleton variant="rounded" height={190} sx={{ mb: 2, borderRadius: "22px" }} />
        <Skeleton variant="rounded" height={260} sx={{ borderRadius: "22px" }} />
      </Box>
    );
  }

  if (!profile) {
    return (
      <Box sx={{ '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } }, animation: 'fleetopsFadeUp .42s ease both' }}>
        {Hero()}
        <Alert severity="warning" sx={{ borderRadius: "14px" }} action={<Button color="inherit" size="small" startIcon={<RefreshIcon />} onClick={load} sx={btnSx}>{L('Retry')}</Button>}>
          {profileError || L('Could not load your profile.')}
        </Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } }, animation: 'fleetopsFadeUp .42s ease both' }}>
      {Hero()}

      {passwordRequired && (
        <Box sx={{ mb: 2.5 }}>
          <Alert severity="warning" sx={{ mb: 2, borderRadius: "14px" }}>
            {L('Change your temporary password to continue. Sidebar pages will open after you update it. Use the password you signed in with as your current password.')}
          </Alert>
          {passwordCard}
        </Box>
      )}

      <Box sx={{ display: 'grid', gap: 2, alignItems: 'start', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0,1.35fr) minmax(0,1fr)' } }}>
        {/* Details */}
        <Box sx={card}>
          {sectionHead(BadgeOutlinedIcon, L('Profile Details'), L('Email, role, department, and company are managed by ICT Admin — reach out if these need to change.'),
            !editing ? (
              <Button size="small" variant="outlined" startIcon={<EditIcon />} onClick={() => setEditing(true)} sx={{ ...btnSx, borderRadius: '11px', color: B.main, borderColor: alpha(B.main, 0.4) }}>{L('Edit')}</Button>
            ) : (
              <Stack direction="row" spacing={1}>
                <Button size="small" startIcon={<CloseIcon />} onClick={cancelEdit} sx={btnSx}>{L('Cancel')}</Button>
                <Button size="small" variant="contained" disableElevation startIcon={<SaveIcon />} onClick={saveProfile} disabled={savingProfile} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800, bgcolor: B.main, '&:hover': { bgcolor: B.dark } }}>
                  {savingProfile ? L('Saving…') : L('Save')}
                </Button>
              </Stack>
            ))}
          {editing ? (
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <TextField label={L('First name')} fullWidth inputProps={noAutofill('First name')} value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} required sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' } }} />
              <TextField label={L('Last name')} fullWidth inputProps={noAutofill('Last name')} value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} required sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' } }} />
              <TextField label={L('Job title')} fullWidth inputProps={noAutofill('Job title')} value={form.jobTitle} onChange={(e) => setForm({ ...form, jobTitle: e.target.value })} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' } }} />
              <TextField label={L('Phone')} fullWidth value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+255 7XX XXX XXX"
                inputProps={noAutofill('phone')}
                error={phoneLooksWrong(form.phone)} helperText={phoneLooksWrong(form.phone) ? L('This does not look like a phone number') : ' '} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' } }} />
            </Box>
          ) : (
            <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <InfoRow icon={BadgeOutlinedIcon} label={L('Employment ID')} value={profile.employeeNo || L('Not assigned')} />
              <InfoRow icon={EmailOutlinedIcon} label={L('Email')} value={profile.email} />
              <InfoRow icon={PhoneOutlinedIcon} label={L('Phone')} value={profile.phone || L('Not set')} warn={phoneLooksWrong(profile.phone) ? L('This does not look like a phone number — tap Edit to fix it') : ''} />
              <InfoRow icon={BadgeOutlinedIcon} label={L('Job title')} value={profile.jobTitle || L('Not set')} />
              <InfoRow icon={ApartmentOutlinedIcon} label={L('Department')} value={profile.department?.name || L('Unassigned')} />
              <InfoRow icon={BusinessOutlinedIcon} label={L('Company')} value={profile.company?.name || L('Unassigned')} />
            </Box>
          )}
        </Box>

        {/* Notifications */}
        <Box sx={card}>
          {sectionHead(profile.notifyInApp || profile.notifyEmail ? NotificationsActiveOutlinedIcon : NotificationsOffOutlinedIcon, L('Notification Preferences'), L('Choose how you want to hear about issue updates, asset requests, reminders, and alerts.'), null, profile.notifyInApp || profile.notifyEmail ? B.main : '#94a3b8')}
          <Stack spacing={1}>
            {[
              [L('All notifications'), L('Master switch — turns everything below on or off together'), profile.notifyInApp && profile.notifyEmail, (v) => toggleAll(v), true],
              [L('In-app notifications'), L("The bell icon and live alerts while you're using MS"), profile.notifyInApp, (v) => setPref({ notifyInApp: v })],
              [L('Email notifications'), `${L('Sent to')} ${profile.email}`, profile.notifyEmail, (v) => setPref({ notifyEmail: v })],
            ].map(([title, sub, on, change, master]) => (
              <Box key={title} component="label" sx={{ display: 'flex', alignItems: 'center', gap: 1.5, p: 1.25, borderRadius: '14px', cursor: prefsBusy ? 'default' : 'pointer', border: '1px solid', borderColor: on ? alpha(B.main, 0.3) : 'divider', bgcolor: on ? alpha(B.main, master ? 0.07 : 0.035) : 'transparent', transition: 'background-color .15s, border-color .15s' }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 14, fontWeight: master ? 850 : 750 }}>{title}</Typography>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap title={sub}>{sub}</Typography>
                </Box>
                <Switch checked={Boolean(on)} disabled={prefsBusy} onChange={(e) => change(e.target.checked)} inputProps={{ 'aria-label': title }} />
              </Box>
            ))}
          </Stack>
          {!profile.notifyInApp && !profile.notifyEmail && (
            <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mt: 1.5, p: 1.25, borderRadius: '12px', bgcolor: alpha('#d97706', 0.08) }}>
              <WarningAmberIcon sx={{ color: '#d97706', fontSize: 20 }} />
              <Typography sx={{ fontSize: 12.5 }}>{L("All notifications are off. You won't be alerted about issue updates, asset request decisions, or reminders until you turn at least one of these back on.")}</Typography>
            </Stack>
          )}
          <Button size="small" startIcon={<SendOutlinedIcon />} onClick={sendTestEmail} disabled={testingEmail || !profile.notifyEmail} sx={{ ...btnSx, mt: 1.5, color: B.main }}>
            {testingEmail ? L('Sending…') : L('Send test email')}
          </Button>
        </Box>

        {/* Security, full width */}
        {!passwordRequired && <Box sx={{ gridColumn: { lg: '1 / -1' } }}>{passwordCard}</Box>}
      </Box>
    </Box>
  );
}

function InfoRow({ icon: Icon, label, value, warn }) {
  const B = useBrand();
  return (
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.25, borderRadius: '14px', bgcolor: (t) => alpha(t.palette.text.primary, 0.025), border: '1px solid', borderColor: warn ? alpha('#d97706', 0.45) : 'transparent', minWidth: 0 }}>
      <Box sx={{ width: 38, height: 38, borderRadius: '11px', bgcolor: alpha(warn ? '#d97706' : B.main, 0.1), color: warn ? '#d97706' : B.main, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
        <Icon fontSize="small" />
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 700 }}>{label}</Typography>
        <Typography sx={{ fontSize: 14, fontWeight: 750 }} noWrap title={String(value)}>{value}</Typography>
        {warn && <Typography sx={{ fontSize: 11.5, color: '#b45309', fontWeight: 700 }}>{warn}</Typography>}
      </Box>
    </Stack>
  );
}

function PasswordField({ label, value, show, onToggle, onChange }) {
  // Locked until the person clicks in, and marked "new-password", so the browser
  // cannot drop the saved sign-in password in here on its own.
  const [unlocked, setUnlocked] = useState(false);
  return (
    <TextField
      label={label} type={show ? 'text' : 'password'} fullWidth value={value}
      onChange={(e) => onChange(e.target.value)}
      autoComplete="new-password"
      inputProps={{ readOnly: !unlocked, onFocus: () => setUnlocked(true), name: `pw-${label}`.replace(/\s+/g, '-').toLowerCase(), 'data-lpignore': 'true', 'data-1p-ignore': 'true' }}
      sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' } }}
      InputProps={{
        endAdornment: (
          <InputAdornment position="end">
            <IconButton onClick={onToggle} edge="end" size="small" aria-label={show ? 'Hide password' : 'Show password'}>
              {show ? <VisibilityOffIcon fontSize="small" /> : <VisibilityIcon fontSize="small" />}
            </IconButton>
          </InputAdornment>
        ),
      }}
    />
  );
}

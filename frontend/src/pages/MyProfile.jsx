import { useEffect, useState, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Box, Card, CardContent, Grid, Typography, Stack, Button, TextField, Chip,
  Avatar, IconButton, Divider, Alert, InputAdornment, LinearProgress, Tooltip,
  Skeleton, Switch, FormControlLabel } from '@mui/material';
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

const ROLE_LABELS = {
  SUPER_ADMIN: 'Super Admin', ICT_ADMIN: 'ICT Administrator',
  ICT_TECHNICIAN: 'ICT Technician', DEPARTMENT_MANAGER: 'Department Manager', WORKSHOP_MANAGER: 'Workshop Manager', EMPLOYEE: 'Employee',
  DRIVER: 'Driver', TRANSPORT_COORDINATOR: 'Transport Coordinator', TRANSPORT_MANAGER: 'Transport Manager', OPERATIONS_MANAGER: 'Operations Manager', SHEQ_OFFICER: 'SHEQ Officer', SHEQ_MANAGER: 'SHEQ Manager',
  HR_MANAGER: 'HR Manager', FINANCE_MANAGER: 'Finance Manager', FINANCE_ASSISTANT: 'Finance Assistant', GENERAL_MANAGER: 'General Manager', GCFO: 'Group CFO', GCEO: 'Group CEO', TREASURY: 'Treasury',
};
const ROLE_COLORS = {
  SUPER_ADMIN: 'error', ICT_ADMIN: 'secondary', ICT_TECHNICIAN: 'primary',
  DEPARTMENT_MANAGER: 'info', WORKSHOP_MANAGER: 'secondary', EMPLOYEE: 'default', DRIVER: 'warning', TRANSPORT_COORDINATOR: 'info', TRANSPORT_MANAGER: 'primary', OPERATIONS_MANAGER: 'secondary', SHEQ_OFFICER: 'success', SHEQ_MANAGER: 'success',
  HR_MANAGER: 'secondary', FINANCE_MANAGER: 'primary', FINANCE_ASSISTANT: 'info', GENERAL_MANAGER: 'secondary', GCFO: 'warning', GCEO: 'error', TREASURY: 'success',
};

const softCard = {
  borderRadius: 4,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.7),
  boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
  backgroundImage: 'none',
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
const STRENGTH_COLOR = ['inherit', 'error', 'warning', 'info', 'success'];

export default function MyProfile() {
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

  const Hero = () => (
    <Card sx={{
      mb: 2.5, position: 'relative', overflow: 'hidden', borderRadius: 5, color: 'primary.contrastText',
      background: (t) => `linear-gradient(125deg, ${t.palette.primary.main}, ${t.palette.primary.dark} 55%, ${t.palette.secondary.main})`,
      boxShadow: (t) => `0 20px 45px -22px ${alpha(t.palette.primary.main, 0.75)}`,
    }}>
      <Box sx={{ position: 'absolute', top: -60, right: -30, width: 200, height: 200, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.14), filter: 'blur(4px)' }} />
      <CardContent sx={{ position: 'relative', px: { xs: 2, md: 2.75 }, py: { xs: 2, md: 2.25 } }}>
        <Stack direction="row" spacing={1.75} alignItems="center">
          <Box sx={{ width: 48, height: 48, borderRadius: 3, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.common.white, 0.2), backdropFilter: 'blur(6px)', flexShrink: 0 }}><BadgeOutlinedIcon /></Box>
          <Box>
            <Typography variant="h5" fontWeight={950} lineHeight={1.1} letterSpacing="-0.02em">{L('My Profile')}</Typography>
            <Typography variant="body2" sx={{ opacity: 0.88, mt: 0.25 }}>{L('Manage your personal details, profile photo, and password — no admin needed.')}</Typography>
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );

  const passwordCard = (
    <Card sx={{ ...softCard }}>
      <CardContent sx={{ p: 2.75 }}>
        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1 }}>
          <Box sx={{ width: 40, height: 40, borderRadius: 2.5, display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.14), flexShrink: 0 }}><LockResetIcon fontSize="small" /></Box>
          <Typography variant="h6" fontWeight={900} letterSpacing="-0.01em">{L('Change Password')}</Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {L('Update your password any time — no admin approval needed. Changing it signs you out of your other devices.')}
        </Typography>
        <Divider sx={{ mb: 2, borderColor: (t) => alpha(t.palette.divider, 0.7) }} />

        {pwError && <Alert severity="error" sx={{ mb: 2, borderRadius: 3 }}>{pwError}</Alert>}

        <Grid container spacing={2}>
          <Grid item xs={12}>
            <PasswordField
              label={L('Current password')} value={pw.currentPassword}
              show={showPw.current} onToggle={() => setShowPw((s) => ({ ...s, current: !s.current }))}
              onChange={(v) => setPw({ ...pw, currentPassword: v })}
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <PasswordField
              label={L('New password')} value={pw.newPassword}
              show={showPw.next} onToggle={() => setShowPw((s) => ({ ...s, next: !s.next }))}
              onChange={(v) => setPw({ ...pw, newPassword: v })}
            />
            {pw.newPassword && (
              <Box sx={{ mt: 0.75 }}>
                <LinearProgress variant="determinate" value={score * 25} color={STRENGTH_COLOR[score]} sx={{ height: 6, borderRadius: 3, bgcolor: (t) => alpha(t.palette.text.primary, 0.08) }} />
                <Typography variant="caption" color={`${STRENGTH_COLOR[score]}.main`} fontWeight={700}>{L(STRENGTH[score])}</Typography>
              </Box>
            )}
          </Grid>
          <Grid item xs={12} sm={6}>
            <PasswordField
              label={L('Confirm new password')} value={pw.confirm}
              show={showPw.confirm} onToggle={() => setShowPw((s) => ({ ...s, confirm: !s.confirm }))}
              onChange={(v) => setPw({ ...pw, confirm: v })}
            />
          </Grid>
        </Grid>

        <Box sx={{ mt: 2.5, textAlign: 'right' }}>
          <Button
            variant="contained" disableElevation startIcon={<LockResetIcon />} onClick={changePassword}
            disabled={savingPw || !pw.currentPassword || !pw.newPassword || !pw.confirm}
            sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}
          >
            {savingPw ? L('Updating…') : L('Update Password')}
          </Button>
        </Box>
      </CardContent>
    </Card>
  );

  if (loading) {
    return (
      <Box sx={{ '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } }, animation: 'fleetopsFadeUp .42s ease both' }}>
        <Hero />
        <Skeleton variant="rounded" height={180} sx={{ mb: 2.5, borderRadius: 4 }} />
        <Skeleton variant="rounded" height={220} sx={{ borderRadius: 4 }} />
      </Box>
    );
  }

  if (!profile) {
    return (
      <Box sx={{ '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } }, animation: 'fleetopsFadeUp .42s ease both' }}>
        <Hero />
        <Alert severity="warning" sx={{ borderRadius: 3 }} action={<Button color="inherit" size="small" startIcon={<RefreshIcon />} onClick={load} sx={btnSx}>{L('Retry')}</Button>}>
          {profileError || L('Could not load your profile.')}
        </Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } }, animation: 'fleetopsFadeUp .42s ease both' }}>
      <Hero />

      {passwordRequired && (
        <Box sx={{ mb: 2.5 }}>
          <Alert severity="warning" sx={{ mb: 2 }}>
            {L('Change your temporary password to continue. Sidebar pages will open after you update it. Use the password you signed in with as your current password.')}
          </Alert>
          {passwordCard}
        </Box>
      )}

      <Grid container spacing={2.5}>
        {/* Identity card */}
        <Grid item xs={12} md={4}>
          <Card sx={{ ...softCard, overflow: 'hidden', height: '100%' }}>
            {/* Gradient banner behind the avatar */}
            <Box sx={{ height: 72, background: (t) => `linear-gradient(125deg, ${alpha(t.palette.primary.main, 0.9)}, ${t.palette.primary.dark} 60%, ${t.palette.secondary.main})` }} />
            <CardContent sx={{ textAlign: 'center', pt: 0, pb: 4 }}>
              <Box sx={{ position: 'relative', display: 'inline-block', mt: -6 }}>
                <Avatar
                  src={profile.avatarUrl || undefined}
                  sx={{ width: 96, height: 96, mx: 'auto', fontSize: 32, fontWeight: 800, bgcolor: 'primary.main', border: '4px solid', borderColor: 'background.paper', boxShadow: (t) => `0 8px 24px -10px ${alpha(t.palette.common.black, 0.4)}` }}
                >
                  {initials}
                </Avatar>
                <Tooltip title={L('Change photo')}>
                  <IconButton
                    onClick={pickAvatar} disabled={avatarBusy} size="small"
                    sx={{ position: 'absolute', bottom: -2, right: -2, bgcolor: 'background.paper', border: (t) => `1px solid ${alpha(t.palette.divider, 0.8)}`, boxShadow: 1, '&:hover': { bgcolor: 'action.hover' } }}
                  >
                    <CameraAltIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
                <input ref={fileRef} type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp" onChange={onAvatarChosen} />
              </Box>

              <Typography variant="h6" fontWeight={900} sx={{ mt: 1.5 }}>{profile.firstName} {profile.lastName}</Typography>
              <Typography variant="body2" color="text.secondary">{profile.jobTitle || L('No job title set')}</Typography>
              <Chip size="small" label={C(profile.role, ROLE_LABELS[profile.role])} sx={{ ...chipSx(ROLE_COLORS[profile.role]), mt: 1.5 }} />

              {profile.avatarUrl && (
                <Box sx={{ mt: 1.5 }}>
                  <Button size="small" color="error" startIcon={<DeleteIcon fontSize="small" />} onClick={removeAvatar} disabled={avatarBusy} sx={btnSx}>
                    {L('Remove photo')}
                  </Button>
                </Box>
              )}
            </CardContent>
          </Card>
        </Grid>

        {/* Details + edit */}
        <Grid item xs={12} md={8}>
          <Card sx={{ ...softCard, mb: 2.5 }}>
            <CardContent sx={{ p: 2.75 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                <Typography variant="h6" fontWeight={900} letterSpacing="-0.01em">{L('Profile Details')}</Typography>
                {!editing ? (
                  <Button size="small" startIcon={<EditIcon />} onClick={() => setEditing(true)} sx={btnSx}>{L('Edit')}</Button>
                ) : (
                  <Stack direction="row" spacing={1}>
                    <Button size="small" startIcon={<CloseIcon />} onClick={cancelEdit} sx={btnSx}>{L('Cancel')}</Button>
                    <Button size="small" variant="contained" disableElevation startIcon={<SaveIcon />} onClick={saveProfile} disabled={savingProfile} sx={{ borderRadius: 3, textTransform: 'none', fontWeight: 800 }}>
                      {savingProfile ? L('Saving…') : L('Save')}
                    </Button>
                  </Stack>
                )}
              </Stack>
              <Divider sx={{ mb: 2, borderColor: (t) => alpha(t.palette.divider, 0.7) }} />

              {editing ? (
                <Grid container spacing={2}>
                  <Grid item xs={6}><TextField label={L('First name')} fullWidth value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} required /></Grid>
                  <Grid item xs={6}><TextField label={L('Last name')} fullWidth value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} required /></Grid>
                  <Grid item xs={6}><TextField label={L('Job title')} fullWidth value={form.jobTitle} onChange={(e) => setForm({ ...form, jobTitle: e.target.value })} /></Grid>
                  <Grid item xs={6}><TextField label={L('Phone')} fullWidth value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Grid>
                  <Grid item xs={12}>
                    <Alert severity="info" variant="outlined" sx={{ borderRadius: 3 }}>{L('Email, role, department, and company are managed by ICT Admin — reach out if these need to change.')}</Alert>
                  </Grid>
                </Grid>
              ) : (
                <Grid container spacing={2.5}>
                  <InfoRow icon={BadgeOutlinedIcon} label={L('Employment ID')} value={profile.employeeNo || L('Not assigned')} />
                  <InfoRow icon={EmailOutlinedIcon} label={L('Email')} value={profile.email} />
                  <InfoRow icon={PhoneOutlinedIcon} label={L('Phone')} value={profile.phone || L('Not set')} />
                  <InfoRow icon={BadgeOutlinedIcon} label={L('Job title')} value={profile.jobTitle || L('Not set')} />
                  <InfoRow icon={ApartmentOutlinedIcon} label={L('Department')} value={profile.department?.name || L('Unassigned')} />
                  <InfoRow icon={BusinessOutlinedIcon} label={L('Company')} value={profile.company?.name || L('Unassigned')} />
                  <InfoRow icon={EventOutlinedIcon} label={L('Member since')} value={new Date(profile.createdAt).toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric' })} />
                  <InfoRow icon={AccessTimeOutlinedIcon} label={L('Last login')} value={profile.lastLoginAt ? new Date(profile.lastLoginAt).toLocaleString(locale) : L('This is your first session')} />
                </Grid>
              )}
            </CardContent>
          </Card>

          {!passwordRequired && passwordCard}

          {/* Notification preferences */}
          <Card sx={{ ...softCard, mt: 2.5 }}>
            <CardContent sx={{ p: 2.75 }}>
              <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1 }}>
                <Box sx={{ width: 40, height: 40, borderRadius: 2.5, display: 'grid', placeItems: 'center', color: profile.notifyInApp || profile.notifyEmail ? 'primary.main' : 'text.disabled', bgcolor: (t) => alpha(profile.notifyInApp || profile.notifyEmail ? t.palette.primary.main : t.palette.text.primary, 0.12), flexShrink: 0 }}>
                  {profile.notifyInApp || profile.notifyEmail ? <NotificationsActiveOutlinedIcon fontSize="small" /> : <NotificationsOffOutlinedIcon fontSize="small" />}
                </Box>
                <Typography variant="h6" fontWeight={900} letterSpacing="-0.01em">{L('Notification Preferences')}</Typography>
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                {L('Choose how you want to hear about issue updates, asset requests, reminders, and alerts.')}
              </Typography>
              <Divider sx={{ mb: 1.5, borderColor: (t) => alpha(t.palette.divider, 0.7) }} />

              <Stack spacing={0.5}>
                <FormControlLabel
                  sx={{ py: 1, mx: 0, justifyContent: 'space-between' }}
                  labelPlacement="start"
                  disabled={prefsBusy}
                  control={<Switch checked={profile.notifyInApp && profile.notifyEmail} onChange={(e) => toggleAll(e.target.checked)} />}
                  label={<Box><Typography variant="body2" fontWeight={700}>{L('All notifications')}</Typography><Typography variant="caption" color="text.secondary">{L('Master switch — turns everything below on or off together')}</Typography></Box>}
                />
                <Divider sx={{ borderColor: (t) => alpha(t.palette.divider, 0.6) }} />
                <FormControlLabel
                  sx={{ py: 1, mx: 0, justifyContent: 'space-between' }}
                  labelPlacement="start"
                  disabled={prefsBusy}
                  control={<Switch checked={profile.notifyInApp} onChange={(e) => setPref({ notifyInApp: e.target.checked })} />}
                  label={<Box><Typography variant="body2" fontWeight={600}>{L('In-app notifications')}</Typography><Typography variant="caption" color="text.secondary">{L("The bell icon and live alerts while you're using MS")}</Typography></Box>}
                />
                <Divider sx={{ borderColor: (t) => alpha(t.palette.divider, 0.6) }} />
                <FormControlLabel
                  sx={{ py: 1, mx: 0, justifyContent: 'space-between' }}
                  labelPlacement="start"
                  disabled={prefsBusy}
                  control={<Switch checked={profile.notifyEmail} onChange={(e) => setPref({ notifyEmail: e.target.checked })} />}
                  label={<Box><Typography variant="body2" fontWeight={600}>{L('Email notifications')}</Typography><Typography variant="caption" color="text.secondary">{L('Sent to')} {profile.email}</Typography></Box>}
                />
              </Stack>

              {!profile.notifyInApp && !profile.notifyEmail && (
                <Alert severity="warning" variant="outlined" sx={{ mt: 2, borderRadius: 3 }}>
                  {L("All notifications are off. You won't be alerted about issue updates, asset request decisions, or reminders until you turn at least one of these back on.")}
                </Alert>
              )}

              <Box sx={{ mt: 2.5, textAlign: 'right' }}>
                <Button size="small" startIcon={<SendOutlinedIcon />} onClick={sendTestEmail} disabled={testingEmail} sx={btnSx}>
                  {testingEmail ? L('Sending…') : L('Send test email')}
                </Button>
              </Box>
            </CardContent>
          </Card>
        </Grid>
      </Grid>
    </Box>
  );
}

function InfoRow({ icon: Icon, label, value }) {
  return (
    <Grid item xs={12} sm={6}>
      <Stack direction="row" spacing={1.5} alignItems="flex-start">
        <Box sx={{ width: 38, height: 38, borderRadius: 2.5, bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: 'primary.main', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
          <Icon fontSize="small" />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary">{label}</Typography>
          <Typography variant="body2" fontWeight={600} noWrap>{value}</Typography>
        </Box>
      </Stack>
    </Grid>
  );
}

function PasswordField({ label, value, show, onToggle, onChange }) {
  return (
    <TextField
      label={label} type={show ? 'text' : 'password'} fullWidth value={value}
      onChange={(e) => onChange(e.target.value)}
      InputProps={{
        endAdornment: (
          <InputAdornment position="end">
            <IconButton onClick={onToggle} edge="end" size="small">
              {show ? <VisibilityOffIcon fontSize="small" /> : <VisibilityIcon fontSize="small" />}
            </IconButton>
          </InputAdornment>
        ),
      }}
    />
  );
}

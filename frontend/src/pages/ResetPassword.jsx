import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box, Card, CardContent, TextField, Button, Typography, Stack, Alert,
  InputAdornment, IconButton,
} from '@mui/material';
import Visibility from '@mui/icons-material/Visibility';
import VisibilityOff from '@mui/icons-material/VisibilityOff';
import HubIcon from '@mui/icons-material/Hub';
import { api } from '../api/client.js';
import { useToast } from '../context/ToastContext.jsx';

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const isInvite = params.get('mode') === 'invite';
  const navigate = useNavigate();
  const { toast } = useToast();

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isInvite && token) {
      api.post('/auth/track-invite-click', { token }, { _silent: true }).catch(() => {});
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (password.length < 8) { setError('Password must be at least 8 characters.'); return; }
    if (password !== confirm) { setError('Passwords do not match.'); return; }
    setBusy(true);
    try {
      await api.post(isInvite ? '/auth/accept-invite' : '/auth/reset-password', { token, password }, { _silent: true });
      toast.success(isInvite ? 'Invitation accepted. Please sign in.' : 'Password updated. Please sign in.');
      navigate('/login', { replace: true });
    } catch (err) {
      setError(err.response?.data?.message || 'This reset link is invalid or has expired.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center', p: 3, bgcolor: 'background.default' }}>
      <Card sx={{ width: '100%', maxWidth: 420 }}>
        <CardContent sx={{ p: 4 }}>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
            <Box sx={{ width: 36, height: 36, borderRadius: 2, bgcolor: 'primary.main', color: '#fff', display: 'grid', placeItems: 'center' }}>
              <HubIcon fontSize="small" />
            </Box>
            <Typography variant="h6" fontWeight={800}>MS</Typography>
          </Stack>
          <Typography variant="h5" gutterBottom>{isInvite ? 'Accept your invitation' : 'Set a new password'}</Typography>

          {!token ? (
            <Alert severity="error" sx={{ mt: 2 }}>This reset link is missing its token. Request a new one from the sign-in page.</Alert>
          ) : (
            <>
              {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
              <Box component="form" onSubmit={submit}>
                <Stack spacing={2} sx={{ mt: 1 }}>
                  <TextField
                    label="New password" type={show ? 'text' : 'password'} value={password} fullWidth required
                    onChange={(e) => setPassword(e.target.value)}
                    InputProps={{ endAdornment: (
                      <InputAdornment position="end">
                        <IconButton onClick={() => setShow((s) => !s)} edge="end">{show ? <VisibilityOff /> : <Visibility />}</IconButton>
                      </InputAdornment>
                    ) }}
                  />
                  <TextField label="Confirm password" type={show ? 'text' : 'password'} value={confirm} fullWidth required onChange={(e) => setConfirm(e.target.value)} />
                  <Button type="submit" variant="contained" size="large" disabled={busy}>{busy ? 'Updating…' : isInvite ? 'Set password and continue' : 'Update password'}</Button>
                </Stack>
              </Box>
            </>
          )}
        </CardContent>
      </Card>
    </Box>
  );
}

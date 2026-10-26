import { useState } from 'react';
import { Box, Button, Stack, Typography } from '@mui/material';
import ConstructionIcon from '@mui/icons-material/ConstructionOutlined';
import RefreshIcon from '@mui/icons-material/RefreshOutlined';
import LogoutIcon from '@mui/icons-material/LogoutOutlined';
import dayjs from 'dayjs';
import { useMaintenance } from '../../context/MaintenanceContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';

/** Full-page screen everyone except Super Admin sees while maintenance is on. */
export default function MaintenanceScreen() {
  const { status, refresh } = useMaintenance();
  const { logout } = useAuth();
  const [checking, setChecking] = useState(false);

  const check = async () => {
    setChecking(true);
    try { await refresh(); } finally { setChecking(false); }
  };

  return (
    <Box sx={{ minHeight: '100vh', display: 'grid', placeItems: 'center', p: 2, bgcolor: 'background.default' }}>
      <Stack spacing={2.5} alignItems="center" textAlign="center" sx={{ maxWidth: 520 }}>
        <Box sx={{
          width: 88, height: 88, borderRadius: '28px', display: 'grid', placeItems: 'center',
          bgcolor: 'warning.light', color: 'warning.dark',
        }}>
          <ConstructionIcon sx={{ fontSize: 44 }} />
        </Box>
        <Typography variant="h4" fontWeight={800}>We'll be back soon</Typography>
        <Typography color="text.secondary" sx={{ fontSize: 16, lineHeight: 1.6 }}>
          {status?.message || 'FleetOps is undergoing maintenance. Please check back shortly.'}
        </Typography>
        {status?.endsAt && (
          <Typography fontWeight={700}>
            Expected back by {dayjs(status.endsAt).format('ddd D MMM YYYY, HH:mm')}
          </Typography>
        )}
        <Stack direction="row" spacing={1.25}>
          <Button variant="contained" startIcon={<RefreshIcon />} onClick={check} disabled={checking}>
            {checking ? 'Checking…' : 'Check again'}
          </Button>
          <Button variant="outlined" startIcon={<LogoutIcon />} onClick={logout}>Sign out</Button>
        </Stack>
        <Typography variant="caption" color="text.secondary">This page refreshes by itself when FleetOps is back.</Typography>
      </Stack>
    </Box>
  );
}

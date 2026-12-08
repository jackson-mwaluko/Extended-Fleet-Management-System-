import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, Paper, Stack, Typography } from '@mui/material';
import ConstructionIcon from '@mui/icons-material/ConstructionOutlined';
import RefreshIcon from '@mui/icons-material/RefreshOutlined';
import HomeIcon from '@mui/icons-material/HomeOutlined';
import dayjs from 'dayjs';
import { useMaintenance } from '../../context/MaintenanceContext.jsx';

/**
 * Shown in place of a module's pages while that module is under maintenance
 * (for everyone, or for this company). The sidebar and every other module
 * keep working.
 */
export default function ModuleMaintenance({ entry }) {
  const { refresh } = useMaintenance();
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    try { await refresh(); } finally { setChecking(false); }
  };
  return (
    <Paper variant="outlined" sx={{ borderRadius: 4, p: { xs: 3, md: 5 }, display: 'grid', placeItems: 'center' }}>
      <Stack spacing={2} alignItems="center" textAlign="center" sx={{ maxWidth: 520 }}>
        <Box sx={{ width: 76, height: 76, borderRadius: '24px', display: 'grid', placeItems: 'center', bgcolor: 'warning.light', color: 'warning.dark' }}>
          <ConstructionIcon sx={{ fontSize: 38 }} />
        </Box>
        <Typography variant="h5" fontWeight={800}>{entry.moduleLabel || 'This module'} is under maintenance</Typography>
        <Typography color="text.secondary" sx={{ lineHeight: 1.6 }}>{entry.message}</Typography>
        {entry.endsAt && (
          <Typography fontWeight={700}>Expected back by {dayjs(entry.endsAt).format('ddd D MMM YYYY, HH:mm')}</Typography>
        )}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25}>
          <Button variant="contained" startIcon={<RefreshIcon />} onClick={check} disabled={checking}>
            {checking ? 'Checking…' : 'Check again'}
          </Button>
          <Button variant="outlined" startIcon={<HomeIcon />} component={RouterLink} to="/">Go to the dashboard</Button>
        </Stack>
        <Typography variant="caption" color="text.secondary">Other parts of FleetOps are working as normal.</Typography>
      </Stack>
    </Paper>
  );
}

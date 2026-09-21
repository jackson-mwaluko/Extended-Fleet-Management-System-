import { Box, Button, Stack, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';

export default function AccessDenied({ title = 'You do not have permission to view this page.' }) {
  const navigate = useNavigate();
  return (
    <Box role="alert" sx={{ minHeight: 360, display: 'grid', placeItems: 'center', px: 2, py: 6, textAlign: 'center' }}>
      <Stack spacing={1.5} alignItems="center" sx={{ maxWidth: 440 }}>
        <Typography variant="h6" fontWeight={800}>{title}</Typography>
        <Typography variant="body2" color="text.secondary">
          If you believe this is a mistake, ask an administrator to grant the required access.
        </Typography>
        <Button variant="contained" onClick={() => navigate('/', { replace: true })}>Go to dashboard</Button>
      </Stack>
    </Box>
  );
}

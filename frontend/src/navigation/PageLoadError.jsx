import { Box, Button, Stack, Typography } from '@mui/material';

export default function PageLoadError({ onRetry, onReload, message }) {
  return (
    <Box
      role="alert"
      sx={{
        minHeight: 360,
        display: 'grid',
        placeItems: 'center',
        px: 2,
        py: 6,
        textAlign: 'center',
      }}
    >
      <Stack spacing={1.5} alignItems="center" sx={{ maxWidth: 420 }}>
        <Typography variant="h6" fontWeight={800}>Unable to load this page.</Typography>
        <Typography variant="body2" color="text.secondary">
          {message || 'The screen did not finish opening. You can try again without leaving the app.'}
        </Typography>
        <Stack direction="row" spacing={1} sx={{ pt: 1 }}>
          {onRetry && <Button variant="contained" onClick={onRetry}>Try Again</Button>}
          <Button variant="outlined" onClick={onReload || (() => window.location.reload())}>Reload Page</Button>
        </Stack>
      </Stack>
    </Box>
  );
}

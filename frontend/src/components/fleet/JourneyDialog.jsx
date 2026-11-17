/*
 * The window a journey opens in from a dashboard timeline. Status controls
 * first (what you came to do), the trip's legs below in their own scroll, and
 * the buttons pinned at the bottom so they never fall off the screen.
 */
import { Box, Button, IconButton, Stack, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/CloseRounded';
import { ResponsiveDialog } from '../common/ui.jsx';
import TripTimeline from './TripTimeline.jsx';
import TripStatusActions from './TripStatusActions.jsx';

export default function JourneyDialog({ journey, onClose, onMoved, navigate }) {
  if (!journey) return null;
  return (
    <ResponsiveDialog open onClose={onClose} maxWidth="sm" fullWidth
      PaperProps={{ sx: { borderRadius: { xs: 0, sm: '22px' }, maxHeight: { sm: 'calc(100vh - 64px)' }, display: 'flex', flexDirection: 'column' } }}>
      <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ px: 2.5, pt: 2.25, pb: 1.5, borderBottom: '1px solid', borderColor: 'divider', flexShrink: 0 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 18, fontWeight: 900, letterSpacing: '-0.01em' }} noWrap>{journey.truck || 'Trip'} · {journey.number}</Typography>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }} noWrap>
            {[journey.origin, journey.destination].filter(Boolean).join(' → ') || journey.route || ''}
          </Typography>
        </Box>
        <IconButton aria-label="Close" onClick={onClose} size="small"><CloseIcon /></IconButton>
      </Stack>

      <Box sx={{ px: 2.5, pt: 1.75, flexShrink: 0 }}>
        <TripStatusActions key={`${journey.id}-${journey.status}`} trip={journey} onDone={onMoved} />
      </Box>

      <Box sx={{ px: 2.5, py: 1.75, overflowY: 'auto', flex: 1, minHeight: 120 }}>
        <TripTimeline tripId={journey.id} highlightStage={journey.worstStage} />
      </Box>

      <Stack direction="row" spacing={1} sx={{ px: 2.5, py: 1.5, borderTop: '1px solid', borderColor: 'divider', flexShrink: 0 }}>
        <Button size="small" variant="contained" disableElevation onClick={() => navigate(`/fleet/trips/${journey.id}/updates`)} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 800 }}>
          Trip updates
        </Button>
        {journey.vehicleId && (
          <Button size="small" variant="outlined" onClick={() => navigate(`/fleet/vehicles/${journey.vehicleId}`)} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 800 }}>
            Open truck
          </Button>
        )}
        <Box sx={{ flex: 1 }} />
        <Button size="small" onClick={onClose} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700 }}>Close</Button>
      </Stack>
    </ResponsiveDialog>
  );
}

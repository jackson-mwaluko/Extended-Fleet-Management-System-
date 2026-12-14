/*
 * One notification, in full: its title, the whole message (the list cuts it to
 * two lines), when it came, and "Open" to go to the page it is about. Used by
 * the bell and the Notifications page, so clicking a notification always shows
 * what it says before (or instead of) leaving the page you are on.
 */
import { Box, Button, DialogContent, Stack, Typography } from '@mui/material';
import { Dialog, DialogActions } from './ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import NotificationsIcon from '@mui/icons-material/NotificationsActiveOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewRounded';

const TONE = { CRITICAL: '#dc2626', ACTION_REQUIRED: '#d97706', WARNING: '#d97706', INFO: '#4f46e5' };

/** A message read as separate points (" · " or "; " joined lists become lines). Exported for the tests. */
export function messageLines(message) {
  const text = String(message || '').trim();
  if (!text) return [];
  const [lead, ...rest] = text.split(/:\s(?=[A-Z][^:]{0,60}:)/);
  const parts = (rest.length ? rest.join(': ') : '').split(/\s·\s|;\s/).map((x) => x.trim()).filter(Boolean);
  return parts.length > 1 ? [`${lead}:`, ...parts] : [text];
}

export default function NotificationDetail({ notification: n, onClose, onOpen, translate = (t) => t, when = '' }) {
  if (!n) return null;
  const tone = TONE[n.severity] || '#4f46e5';
  const lines = messageLines(translate(n.message));
  return (
    <Dialog open={Boolean(n)} onClose={onClose} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: '20px' } }}>
      <Box sx={{ px: 2.5, pt: 2.5, pb: 1.5, borderBottom: '1px solid', borderColor: 'divider', bgcolor: alpha(tone, 0.05) }}>
        <Stack direction="row" spacing={1.5} alignItems="flex-start">
          <Box sx={{ width: 42, height: 42, borderRadius: '12px', display: 'grid', placeItems: 'center', flexShrink: 0, color: tone, bgcolor: alpha(tone, 0.14) }}><NotificationsIcon /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: 17, fontWeight: 900, lineHeight: 1.3 }}>{translate(n.title)}</Typography>
            {when && <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.25 }}>{when}</Typography>}
          </Box>
        </Stack>
      </Box>
      <DialogContent sx={{ pt: 2 }}>
        {lines.length > 1 ? (
          <Stack spacing={0.75}>
            <Typography sx={{ fontSize: 14, lineHeight: 1.55 }}>{lines[0]}</Typography>
            {lines.slice(1).map((l, i) => (
              <Stack key={i} direction="row" spacing={1} alignItems="flex-start">
                <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: tone, mt: 0.9, flexShrink: 0 }} />
                <Typography sx={{ fontSize: 14, lineHeight: 1.55 }}>{l}</Typography>
              </Stack>
            ))}
          </Stack>
        ) : (
          <Typography sx={{ fontSize: 14, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{lines[0] || 'No details.'}</Typography>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 2.5, py: 1.5 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none', fontWeight: 750 }}>Close</Button>
        {n.link && (
          <Button variant="contained" disableElevation endIcon={<OpenInNewIcon />} onClick={() => onOpen(n)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>
            Open
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

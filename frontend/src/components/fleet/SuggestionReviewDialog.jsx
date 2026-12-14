import { Box, Button, Chip, DialogContent, Stack, Typography, alpha } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';

/*
 * One near-miss at a time: "your sheet says T917EPC, which is not on the
 * fleet — did you mean one of these?" Shows what the truck has today and
 * where each candidate is now, so the choice can be made without leaving
 * the screen.
 */

const COPY = {
  trailerRegistration: {
    noun: 'trailer',
    currentLabel: (truck) => `Trailer on ${truck || 'this truck'} now`,
    none: 'No trailer',
    why: (typed) => `${typed} is not a trailer on your fleet. The trailers below are one character different, so it is probably a typo. Pick the one that is really on this truck.`,
    use: (option, note, current) => (option === current ? 'Already on this truck — nothing moves' : /^Now hooked to/.test(note || '') ? `${note} — it will be moved to this truck` : note),
    keep: (typed) => [`Keep ${typed} — add it as a new trailer`, 'Only if this trailer really exists and is not in the system yet.'],
  },
  driverName: {
    noun: 'driver',
    currentLabel: (truck) => `Driver on ${truck || 'this truck'} now`,
    none: 'No driver',
    why: () => 'A driver with almost the same name is already on the fleet. If it is the same person, use the existing record so they do not end up with two — and pick whether their name should change to your sheet\'s spelling.',
    use: (option, note, current) => (current && option.toLowerCase() === String(current).toLowerCase() ? `Already drives this truck${note ? ` · ${note.replace(/^Drives [^·]+· ?/, '')}` : ''}` : note),
    keep: () => ['Keep the name as typed — add a new driver', 'Only if this is a different person.'],
  },
  truckRegistration: {
    noun: 'truck',
    currentLabel: () => null,
    none: '',
    why: (typed) => `${typed} is not a truck on your fleet, and a TC sheet only uses existing trucks. The trucks below are one character different — pick the one this row means.`,
    use: (option, note) => note,
    keep: () => ['Leave this row out', 'Nothing is imported for this row.'],
  },
};

function Fact({ label, value, note, tone = 'default' }) {
  return (
    <Box sx={{ flex: 1, minWidth: 0, p: 1.25, borderRadius: 2, border: '1px solid', borderColor: 'divider', bgcolor: (t) => (tone === 'warning' ? alpha(t.palette.warning.main, 0.08) : 'transparent') }}>
      <Typography variant="caption" color="text.secondary" fontWeight={700} display="block">{label}</Typography>
      <Typography fontWeight={900} sx={{ fontSize: 17, lineHeight: 1.25, wordBreak: 'break-word' }}>{value}</Typography>
      {note && <Chip size="small" label={note} color={tone === 'warning' ? 'warning' : 'default'} variant="outlined" sx={{ mt: 0.5, height: 20, fontSize: 11 }} />}
    </Box>
  );
}

export default function SuggestionReviewDialog({ open, onClose, item, position, total, hasCorrections, onAnswer, onFinish, busy, color = 'primary' }) {
  const copy = item ? (COPY[item.field] || COPY.trailerRegistration) : null;
  const currentLabel = item && copy.currentLabel(item.truck);
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
      <DialogTitle sx={{ fontWeight: 800, pb: 0.5 }}>
        {item ? `Check ${position} of ${total}` : 'All checked'}
        {item && <Typography variant="body2" color="text.secondary">Row {item.row}{item.truck ? ` · truck ${item.truck}` : ''} · {copy.noun}</Typography>}
      </DialogTitle>
      <DialogContent>
        {item ? (
          <Stack spacing={1.5} sx={{ pt: 0.5 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <Fact label="Your sheet says" value={item.typed} note={item.typedNote} tone="warning" />
              {currentLabel && <Fact label={currentLabel} value={item.current || copy.none} />}
            </Stack>
            <Typography variant="body2">{copy.why(item.typed)}</Typography>
            {item.options.map((option) => {
              const note = copy.use(option, item.optionNotes?.[option], item.current);
              const canRename = item.field === 'driverName' && option.toLowerCase() !== String(item.typed).toLowerCase();
              return (
                <Stack key={option} spacing={1}>
                  {canRename && (
                    <Button
                      variant="contained"
                      color={color}
                      onClick={() => onAnswer(item, option, { driverRename: item.typed })}
                      sx={{ justifyContent: 'flex-start', textAlign: 'left', textTransform: 'none', flexDirection: 'column', alignItems: 'flex-start', py: 1 }}
                    >
                      <Typography component="span" fontWeight={900}>Same person — change the name to {item.typed}</Typography>
                      <Typography component="span" variant="caption" sx={{ opacity: 0.9 }}>
                        Updates the existing driver {option}{note ? ` (${note})` : ''}. No new driver is added.
                      </Typography>
                    </Button>
                  )}
                <Button
                  variant={canRename ? 'outlined' : 'contained'}
                  color={color}
                  onClick={() => onAnswer(item, option)}
                  sx={{ justifyContent: 'flex-start', textAlign: 'left', textTransform: 'none', flexDirection: 'column', alignItems: 'flex-start', py: 1 }}
                >
                  <Typography component="span" fontWeight={900}>{canRename ? `Same person — keep the name ${option}` : `Use ${option}`}</Typography>
                  {note && <Typography component="span" variant="caption" sx={{ opacity: 0.9 }}>{note}</Typography>}
                </Button>
                </Stack>
              );
            })}
            <Button
              variant="outlined"
              color="inherit"
              onClick={() => onAnswer(item, null)}
              sx={{ justifyContent: 'flex-start', textAlign: 'left', textTransform: 'none', flexDirection: 'column', alignItems: 'flex-start', py: 1 }}
            >
              <Typography component="span" fontWeight={800}>{copy.keep(item.typed)[0]}</Typography>
              <Typography component="span" variant="caption" color="text.secondary">{copy.keep(item.typed)[1]}</Typography>
            </Button>
          </Stack>
        ) : (
          <Typography variant="body2">
            {hasCorrections ? 'Your answers are in. The preview will be checked again with them.' : 'Nothing was changed; the rows stay as typed.'}
          </Typography>
        )}
      </DialogContent>
      <DialogActions>
        {item
          ? <Button onClick={onClose}>Later</Button>
          : <Button variant="contained" color={color} onClick={onFinish} disabled={busy}>{hasCorrections ? 'Check preview again' : 'Done'}</Button>}
      </DialogActions>
    </Dialog>
  );
}

import { useEffect, useState } from 'react';
import {
  Alert, Button, DialogContent, TextField,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from './ModernDialog.jsx';

/*
 * A proper in-app replacement for window.prompt() when a reason/comment is
 * required (rejections, cancellations, returns…). The captured text is returned
 * to the caller so it can be persisted and shown back to the requester.
 *
 * Controlled usage:
 *   const [ask, setAsk] = useState(null); // e.g. the row being rejected
 *   <ReasonDialog
 *     open={!!ask}
 *     title="Reject fine"
 *     label="Reason for rejection"
 *     confirmLabel="Reject"
 *     onCancel={() => setAsk(null)}
 *     onConfirm={(reason) => { doReject(ask, reason); setAsk(null); }}
 *   />
 */
export default function ReasonDialog({
  open,
  title = 'Add a reason',
  description,
  alertSeverity = 'info',
  label = 'Reason',
  placeholder,
  helperText,
  required = true,
  minLength = 3,
  confirmLabel = 'Submit',
  confirmColor = 'error',
  loading = false,
  onConfirm,
  onCancel,
}) {
  const [value, setValue] = useState('');
  useEffect(() => { if (open) setValue(''); }, [open]);

  const trimmed = value.trim();
  const tooShort = required && trimmed.length < minLength;

  const submit = () => { if (tooShort) return; onConfirm?.(trimmed); };

  return (
    <Dialog open={open} onClose={() => !loading && onCancel?.()} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 3, backgroundImage: 'none' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>{title}</DialogTitle>
      <DialogContent>
        {description && <Alert severity={alertSeverity} sx={{ mb: 2 }}>{description}</Alert>}
        <TextField
          autoFocus
          fullWidth
          multiline
          minRows={3}
          label={label}
          placeholder={placeholder}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          required={required}
          error={required && value.length > 0 && tooShort}
          helperText={helperText || (required ? `Please give a clear reason (at least ${minLength} characters). It will be saved and shown to the requester.` : ' ')}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); }}
        />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={() => onCancel?.()} disabled={loading}>Cancel</Button>
        <Button variant="contained" color={confirmColor} onClick={submit} disabled={loading || tooShort}>
          {loading ? 'Working…' : confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/*
 * Pieces shared by the Insurance page and its claims (InsuranceClaims.jsx).
 */
import { useState } from 'react';
import {
  Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { useToast } from '../../context/ToastContext.jsx';
import { UploadButton } from '../../components/payments/PaymentRequestParts.jsx';

export const errText = (e, fallback) => e?.response?.data?.message || fallback;

/** A small dialog form: text, number, date, select, checkbox and upload fields. */
export function SimpleForm({ title, fields, submit, onClose, onDone, submitLabel = 'Save', intro }) {
  const { toast } = useToast();
  const [v, setV] = useState(() => Object.fromEntries(fields.map((f) => [f.name, f.initial ?? ''])));
  const [busy, setBusy] = useState(false);
  const missing = fields.some((f) => f.required && !String(v[f.name] ?? '').trim());
  const go = async () => {
    setBusy(true);
    try { await submit(v); onDone(); } catch (e) { toast.error(errText(e, 'Could not save')); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>{title}</DialogTitle>
      <DialogContent>
        {intro && <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{intro}</Typography>}
        <Stack spacing={1.5} sx={{ pt: 1 }}>
          {fields.map((f) => (f.type === 'check'
            ? <FormControlLabel key={f.name} control={<Checkbox checked={!!v[f.name]} onChange={(e) => setV((x) => ({ ...x, [f.name]: e.target.checked }))} />} label={f.label} />
            : f.type === 'upload'
              ? <Stack key={f.name} direction="row" spacing={1} alignItems="center"><UploadButton label={f.label} onUploaded={(file) => setV((x) => ({ ...x, [f.name]: file }))} />{v[f.name]?.fileName && <Typography variant="caption" color="success.main">{v[f.name].fileName}</Typography>}</Stack>
              : (
                <TextField
                  key={f.name} size="small" fullWidth select={!!f.options} type={f.type || 'text'} label={f.label} value={v[f.name]} required={f.required}
                  multiline={f.multiline} minRows={f.multiline ? 2 : undefined} helperText={f.help}
                  onChange={(e) => setV((x) => ({ ...x, [f.name]: e.target.value }))} InputLabelProps={f.type === 'date' ? { shrink: true } : undefined}
                >
                  {(f.options || []).map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
                </TextField>
              )))}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation disabled={busy || missing} onClick={go} sx={{ textTransform: 'none', fontWeight: 800 }}>{submitLabel}</Button>
      </DialogActions>
    </Dialog>
  );
}

export function Section({ title, action, children }) {
  return (
    <Box>
      <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
        <Typography fontWeight={850} sx={{ flex: 1 }}>{title}</Typography>
        {action}
      </Stack>
      {children}
    </Box>
  );
}

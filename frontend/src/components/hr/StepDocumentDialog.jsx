/*
 * Upload the paper an onboarding step asks for: the file (PDF or photo, or the
 * camera on a phone), and its number and expiry when the step needs them.
 * A driver's licence or passport also lands on their fleet profile.
 */
import { useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, DialogContent, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import UploadIcon from '@mui/icons-material/CloudUploadOutlined';
import FileIcon from '@mui/icons-material/InsertDriveFileOutlined';
import { api } from '../../api/client.js';
import { TYPE } from '../../theme/typeScale.js';

export const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp';
const OK_TYPES = new Set(ACCEPT.split(','));
const btn = { borderRadius: '10px', textTransform: 'none', fontWeight: 800, fontSize: TYPE.body, boxShadow: 'none', height: 40, px: 2.25 };
const field = { '& .MuiOutlinedInput-root': { borderRadius: '10px', bgcolor: 'background.paper', fontSize: TYPE.body }, '& .MuiInputLabel-root': { fontSize: TYPE.body } };
const todayIso = () => new Date().toISOString().slice(0, 10);

export function fileProblem(file) {
  if (!file) return 'Choose the file';
  if (file.type && !OK_TYPES.has(file.type)) return 'Choose a PDF or a photo (JPG, PNG or WEBP)';
  if (file.size > MAX_BYTES) return 'The file is larger than 10 MB';
  return null;
}

const sizeText = (n) => (n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export default function StepDocumentDialog({ open, onClose, task, uploadUrl, isDriver, onUploaded }) {
  const need = task?.requirement;
  const input = useRef(null);
  const [file, setFile] = useState(null);
  const [number, setNumber] = useState('');
  const [expiry, setExpiry] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFile(null); setNumber(''); setExpiry(''); setError(''); setSaving(false);
  }, [open, task?.id]);

  if (!need) return null;
  const problem = fileProblem(file)
    || (need.numberRequired && !number.trim() ? `Type the ${need.title.toLowerCase()} number` : null)
    || (need.expiryRequired && !expiry ? 'Pick the expiry date' : null)
    || (expiry && expiry < todayIso() ? `This ${need.title.toLowerCase()} has expired` : null);

  const save = async () => {
    setSaving(true); setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      if (number.trim()) form.append('number', number.trim());
      if (expiry) form.append('expiryDate', new Date(expiry).toISOString());
      const { data } = await api.post(uploadUrl, form, { _silent: true });
      onUploaded(data.data, data.fleetSynced);
    } catch (e) {
      setError(e.response?.data?.message || 'The upload did not go through. Try again.');
    } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '16px' } }}>
      <DialogTitle sx={{ fontSize: TYPE.section, fontWeight: 900, pb: 0.5 }}>Upload {need.title.toLowerCase()}</DialogTitle>
      <DialogContent>
        <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary', mb: 2 }}>{need.hint}</Typography>
        <Stack spacing={2}>
          <input
            ref={input} type="file" accept={ACCEPT} hidden data-testid="step-file"
            onChange={(e) => { setFile(e.target.files?.[0] || null); setError(''); e.target.value = ''; }}
          />
          <ButtonBase
            onClick={() => input.current?.click()}
            sx={{
              display: 'block', width: '100%', textAlign: 'center', p: 2.5, borderRadius: '14px',
              border: '1.5px dashed', borderColor: (t) => alpha(t.palette.primary.main, file ? 0.6 : 0.3),
              bgcolor: (t) => alpha(t.palette.primary.main, 0.04),
            }}
          >
            {file ? (
              <Stack direction="row" spacing={1.25} alignItems="center" justifyContent="center">
                <FileIcon color="primary" />
                <Box sx={{ minWidth: 0, textAlign: 'left' }}>
                  <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }} noWrap>{file.name}</Typography>
                  <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }}>{sizeText(file.size)} · tap to change</Typography>
                </Box>
              </Stack>
            ) : (
              <>
                <UploadIcon color="primary" sx={{ fontSize: 32 }} />
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>Choose a file or take a photo</Typography>
                <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary' }}>PDF, JPG, PNG or WEBP, up to 10 MB</Typography>
              </>
            )}
          </ButtonBase>
          {need.number && (
            <TextField label={`${need.title} number${need.numberRequired ? ' *' : ''}`} value={number} sx={field}
              onChange={(e) => setNumber(e.target.value.slice(0, 60))} />
          )}
          {need.expiry && (
            <TextField type="date" label={`Expiry date${need.expiryRequired ? ' *' : ''}`} value={expiry} sx={field}
              onChange={(e) => setExpiry(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ min: todayIso() }} />
          )}
          {need.fleet && (
            <Alert severity="info" sx={{ borderRadius: '12px', fontSize: TYPE.small }}>
              {isDriver
                ? 'This also updates the driver’s fleet profile and goes to Compliance to be checked.'
                : 'Saved on the employee file.'}
            </Alert>
          )}
          {error && <Alert severity="error" sx={{ borderRadius: '12px', fontSize: TYPE.small }}>{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onClose} disabled={saving} sx={btn} color="inherit" variant="outlined">Cancel</Button>
        <Button onClick={save} disabled={saving || Boolean(problem)} sx={btn} variant="contained" title={problem || ''}>
          {saving ? 'Uploading…' : 'Upload'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

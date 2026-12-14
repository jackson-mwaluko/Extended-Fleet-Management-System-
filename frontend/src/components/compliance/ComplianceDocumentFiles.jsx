/*
 * The Documents tab of a truck, trailer or driver compliance page: one card per
 * active compliance requirement, with the document on file — number, dates,
 * verification and the uploaded scan (picture or PDF) to open or download —
 * and its earlier versions. Missing ones say so, with Add / Upload.
 *
 * `items` and `history` come from GET /fleet/compliance/assets/:ownerType/:id.
 */
import { useState } from 'react';
import { Alert, Box, Button, ButtonBase, Chip, Collapse, DialogContent, IconButton, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import ImageIcon from '@mui/icons-material/ImageOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewRounded';
import DownloadIcon from '@mui/icons-material/DownloadRounded';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import AutorenewIcon from '@mui/icons-material/AutorenewRounded';
import HistoryIcon from '@mui/icons-material/HistoryRounded';
import VerifiedIcon from '@mui/icons-material/VerifiedOutlined';
import { downloadFile } from '../fleet/DriverDocumentsCard.jsx';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';

const fmt = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const pretty = (v) => String(v || '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const code = (r) => String(r?.typeCode || r?.code || r?.kind || '').toUpperCase();
const TONE = { VALID: '#16a34a', COMPLIANT: '#16a34a', EXPIRING: '#d97706', EXPIRING_SOON: '#d97706', EXPIRED: '#dc2626', MISSING: '#dc2626', OVERDUE: '#dc2626', NOT_DISPATCHABLE: '#dc2626' };
const isImage = (doc) => /^image\//i.test(doc?.mimeType || '') || /\.(png|jpe?g|gif|webp)(\?|$)/i.test(doc?.fileUrl || '');
const ext = (url) => (String(url || '').split('?')[0].match(/\.([a-z0-9]{2,5})$/i)?.[1] || 'pdf');

/** Which documents have a scan on file, which do not. Exported for the tests. */
export function fileSummary(items = []) {
  const withDoc = items.filter((i) => i.document && !String(i.document.id || '').includes(':'));
  return { total: items.length, onFile: withDoc.filter((i) => i.document.fileUrl).length, noScan: withDoc.filter((i) => !i.document.fileUrl).length, missing: items.length - withDoc.length };
}

function FileThumb({ doc, name, tone }) {
  const box = { width: 56, height: 56, flexShrink: 0, borderRadius: '14px', display: 'grid', placeItems: 'center', overflow: 'hidden' };
  if (!doc?.fileUrl) {
    return (
      <Tooltip title="No scan uploaded">
        <Box sx={{ ...box, border: '1.5px dashed', borderColor: alpha(tone, 0.45), color: alpha(tone, 0.8), bgcolor: alpha(tone, 0.05) }}><DescriptionIcon /></Box>
      </Tooltip>
    );
  }
  return (
    <Tooltip title={`Open ${doc.fileName || name}`}>
      <ButtonBase onClick={() => window.open(doc.fileUrl, '_blank', 'noopener')} aria-label={`Open ${name}`}
        sx={{ ...box, border: '1px solid', borderColor: 'divider', bgcolor: isImage(doc) ? 'transparent' : alpha('#dc2626', 0.07) }}>
        {isImage(doc)
          ? <Box component="img" src={doc.fileUrl} alt={name} sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          : <PictureAsPdfIcon sx={{ fontSize: 28, color: '#dc2626' }} />}
      </ButtonBase>
    </Tooltip>
  );
}

/**
 * Attach a scan (photo or PDF) to a record that has none — same record, same
 * dates; the number can be filled in if it was never typed.
 */
function UploadScanDialog({ target, onClose, onDone }) {
  const { toast } = useToast();
  const [file, setFile] = useState(null);
  const [number, setNumber] = useState('');
  const [saving, setSaving] = useState(false);
  const doc = target?.doc;
  const save = async () => {
    if (!file) return toast.error('Choose the photo or PDF');
    setSaving(true);
    try {
      const fd = new FormData(); fd.append('file', file);
      const up = await api.post('/fleet/uploads', fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      const u = up.data.data;
      await api.patch(`/fleet/compliance/documents/${doc.id}`, {
        fileKey: u.key, fileUrl: u.url, fileName: u.fileName || file.name, mimeType: u.mimeType || file.type,
        ...(!doc.number && number.trim() ? { number: number.trim() } : {}),
      }, { _silent: true });
      toast.success(`${target.name}: scan uploaded`);
      setFile(null); setNumber('');
      onDone?.();
      onClose();
    } catch (e) { toast.error(e.response?.data?.message || 'Could not upload the scan'); }
    finally { setSaving(false); }
  };
  return (
    <Dialog open={Boolean(target)} onClose={() => !saving && onClose()} fullWidth maxWidth="xs" PaperProps={{ sx: { borderRadius: '20px' } }}>
      <DialogTitle sx={{ fontWeight: 900 }}>Upload scan · {target?.name}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1.75}>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
            Attach the photo or PDF of this {target?.name} to the record on file{doc?.expiryDate ? ` (expires ${fmt(doc.expiryDate)})` : ''}. To record a new one with new dates, use Renew instead.
          </Typography>
          {!doc?.number && <TextField size="small" label="Document / reference no. (optional)" value={number} onChange={(e) => setNumber(e.target.value)} />}
          <Button component="label" variant="outlined" startIcon={<UploadIcon />}
            sx={{ borderRadius: '14px', py: 2, borderStyle: 'dashed', borderWidth: '1.5px', textTransform: 'none', fontWeight: 800, '&:hover': { borderStyle: 'dashed', borderWidth: '1.5px' } }}>
            {file ? file.name : 'Choose a photo or PDF'}
            <input hidden type="file" accept="image/*,application/pdf" aria-label="Scan file" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </Button>
          {file && /^image\//.test(file.type) && <Box component="img" src={URL.createObjectURL(file)} alt="" sx={{ maxHeight: 180, objectFit: 'contain', borderRadius: '12px', border: '1px solid', borderColor: 'divider' }} />}
          <Alert severity="info" sx={{ borderRadius: '12px', py: 0.25 }}>Compliance sees the new scan on this record.</Alert>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 2.5, py: 1.5 }}>
        <Button onClick={onClose} disabled={saving} sx={{ textTransform: 'none' }}>Cancel</Button>
        <Button variant="contained" disableElevation onClick={save} disabled={saving || !file} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{saving ? 'Uploading…' : 'Upload'}</Button>
      </DialogActions>
    </Dialog>
  );
}

function DocCard({ item, older, subject, onRenew, onAdd, onUpload }) {
  const [showOld, setShowOld] = useState(false);
  const doc = item.document && !String(item.document.id || '').includes(':') ? item.document : null;
  const name = item.label || pretty(code(item));
  const tone = TONE[String(item.status || '').toUpperCase()] || (doc ? '#64748b' : '#dc2626');
  const verified = String(doc?.verificationStatus || '').toUpperCase();
  const save = () => downloadFile(doc.fileUrl, `${subject || 'document'}-${code(item).toLowerCase()}.${ext(doc.fileUrl)}`);
  const small = { borderRadius: '9px', textTransform: 'none', fontWeight: 800, fontSize: 12, height: 28, px: 1.1, minWidth: 0 };
  const vTone = verified === 'VERIFIED' ? '#16a34a' : verified === 'REJECTED' ? '#dc2626' : '#d97706';
  return (
    <Box sx={{ p: 1.25, borderRadius: '14px', border: '1px solid', borderColor: 'divider', borderLeft: `3px solid ${tone}`, bgcolor: 'background.paper', transition: 'box-shadow .15s', '&:hover': { boxShadow: '0 10px 22px -18px rgba(15,23,42,.55)' } }}>
      <Stack direction="row" spacing={1.25} alignItems="center">
        <FileThumb doc={doc} name={name} tone={tone} />
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: 13.5, fontWeight: 900, flex: 1, minWidth: 0 }} noWrap>{name}</Typography>
            <Box component="span" sx={{ px: 0.8, py: 0.15, borderRadius: 99, fontSize: 10.5, fontWeight: 850, flexShrink: 0, color: tone, bgcolor: alpha(tone, 0.12) }}>{pretty(item.status || (doc ? 'ON_FILE' : 'MISSING'))}</Box>
          </Stack>
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.2 }} noWrap>
            {doc ? (doc.number ? `No. ${doc.number}` : 'No number') : 'Not on file'}
            {doc?.expiryDate && <> · exp <Box component="span" sx={{ fontWeight: 800, color: tone }}>{fmt(doc.expiryDate)}</Box></>}
          </Typography>
          {doc && (
            <Stack direction="row" spacing={0.4} alignItems="center" sx={{ mt: 0.25 }}>
              <VerifiedIcon sx={{ fontSize: 13, color: vTone }} />
              <Typography sx={{ fontSize: 11, fontWeight: 750, color: 'text.secondary' }} noWrap>
                {verified === 'VERIFIED' ? 'Verified' : verified === 'REJECTED' ? 'Rejected' : 'Waiting to be verified'}{doc.fileUrl ? '' : ' · no scan'}
              </Typography>
            </Stack>
          )}
        </Box>
      </Stack>
      <Stack direction="row" spacing={0.25} alignItems="center" sx={{ mt: 1 }}>
        {doc?.fileUrl && <Tooltip title="Open"><IconButton size="small" aria-label={`Open ${name}`} onClick={() => window.open(doc.fileUrl, '_blank', 'noopener')}><OpenInNewIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>}
        {doc?.fileUrl && <Tooltip title="Download"><IconButton size="small" aria-label={`Download ${name}`} onClick={save}><DownloadIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>}
        {older.length > 0 && <Button size="small" startIcon={<HistoryIcon sx={{ fontSize: '15px !important' }} />} onClick={() => setShowOld((v) => !v)} sx={{ ...small, color: 'text.secondary' }}>{older.length} earlier</Button>}
        <Box sx={{ flex: 1 }} />
        {doc && !doc.fileUrl && onUpload && <Button size="small" variant="contained" disableElevation startIcon={<UploadIcon sx={{ fontSize: '15px !important' }} />} onClick={() => onUpload({ doc, name })} sx={small}>Upload scan</Button>}
        {doc && onRenew && (doc.fileUrl || !onUpload) && <Tooltip title="Record a new one with new dates"><Button size="small" variant="outlined" startIcon={<AutorenewIcon sx={{ fontSize: '15px !important' }} />} onClick={() => onRenew(doc)} sx={small}>Renew</Button></Tooltip>}
        {!doc && onAdd && <Button size="small" variant="contained" disableElevation startIcon={<UploadIcon sx={{ fontSize: '15px !important' }} />} onClick={() => onAdd(code(item))} sx={small}>Add</Button>}
      </Stack>
      <Collapse in={showOld} unmountOnExit>
        <Stack spacing={0.4} sx={{ mt: 0.75, pt: 0.75, borderTop: '1px solid', borderColor: 'divider' }}>
          {older.map((o) => (
            <Stack key={o.id} direction="row" spacing={0.75} alignItems="center">
              {isImage(o) ? <ImageIcon sx={{ fontSize: 15, color: 'text.secondary' }} /> : <DescriptionIcon sx={{ fontSize: 15, color: 'text.secondary' }} />}
              <Typography sx={{ fontSize: 11, flex: 1, minWidth: 0 }} noWrap>{o.number || 'No number'} · exp {fmt(o.expiryDate)} · added {fmt(o.createdAt)}</Typography>
              {o.fileUrl && <IconButton size="small" aria-label={`Open earlier ${name}`} onClick={() => window.open(o.fileUrl, '_blank', 'noopener')}><OpenInNewIcon sx={{ fontSize: 14 }} /></IconButton>}
            </Stack>
          ))}
        </Stack>
      </Collapse>
    </Box>
  );
}

/**
 * @param items    the active requirements with their current documents
 * @param history  every document of this asset (older versions included)
 * @param top      shown first (the registration card, or the licence and passport)
 */
export default function ComplianceDocumentFiles({ items = [], history = [], subject, top, onRenew, onAdd, onChanged, canUpload = true, heading = 'Compliance documents' }) {
  const s = fileSummary(items);
  const [uploading, setUploading] = useState(null);
  const olderOf = (item) => {
    const current = item.document?.id;
    return history.filter((h) => code(h) === code(item) && h.id !== current && !h.isCurrent);
  };
  return (
    <Stack spacing={2}>
      {top}
      <Box>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.25 }}>
          <Typography sx={{ fontSize: 16, fontWeight: 900, mr: 0.5 }}>{heading}</Typography>
          <Chip size="small" label={`${s.onFile} with a scan`} sx={{ fontWeight: 800, color: '#15803d', bgcolor: alpha('#16a34a', 0.12) }} />
          {s.noScan > 0 && <Chip size="small" label={`${s.noScan} without a scan`} sx={{ fontWeight: 800, color: '#b45309', bgcolor: alpha('#d97706', 0.14) }} />}
          {s.missing > 0 && <Chip size="small" label={`${s.missing} missing`} sx={{ fontWeight: 800, color: '#b91c1c', bgcolor: alpha('#dc2626', 0.12) }} />}
        </Stack>
        {!items.length
          ? <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>No compliance documents are required for this one. Set them under Compliance → Requirements.</Typography>
          : (
            <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
              {items.map((item) => <DocCard key={code(item)} item={item} older={olderOf(item)} subject={subject} onRenew={onRenew} onAdd={onAdd} onUpload={canUpload ? setUploading : null} />)}
            </Box>
          )}
      </Box>
      <UploadScanDialog target={uploading} onClose={() => setUploading(null)} onDone={onChanged} />
    </Stack>
  );
}

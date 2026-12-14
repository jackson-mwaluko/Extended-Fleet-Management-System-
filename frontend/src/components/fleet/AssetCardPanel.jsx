/*
 * The registration card of a truck or trailer: a photo or PDF everyone who can
 * open the asset sees (Compliance too). The person who added it, its TC, the
 * Fleet Register duty, managers and Compliance can upload a new one; the old
 * ones stay as history. Reads and saves /fleet/{vehicles|trailers}/:id/card.
 */
import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Card, CardContent, Chip, DialogContent, Skeleton, Stack, TextField, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CreditCardIcon from '@mui/icons-material/CreditCardOutlined';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import DownloadIcon from '@mui/icons-material/DownloadRounded';
import UploadIcon from '@mui/icons-material/FileUploadOutlined';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdfOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RvHookupIcon from '@mui/icons-material/RvHookupOutlined';
import { api } from '../../api/client.js';
import { FileSlot } from './AddDriverDialog.jsx';
import { downloadFile, expiryState } from './DriverDocumentsCard.jsx';

const VERIFY = { VERIFIED: ['Verified by Compliance', 'success'], PENDING: ['Waiting for Compliance', 'warning'], REJECTED: ['Rejected by Compliance', 'error'] };
const fmt = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const dayOnly = (v) => (v ? new Date(v).toISOString().slice(0, 10) : '');
const isPdf = (c) => /pdf/i.test(`${c?.mimeType || ''} ${c?.fileName || ''} ${c?.fileUrl || ''}`);

export default function AssetCardPanel({ ownerType = 'VEHICLE', assetId, registration, flat = false }) {
  const base = ownerType === 'TRAILER' ? 'trailers' : 'vehicles';
  const what = ownerType === 'TRAILER' ? 'trailer' : 'truck';
  const title = ownerType === 'TRAILER' ? 'Trailer registration card' : 'Truck registration card';
  const tone = ownerType === 'TRAILER' ? '#7c3aed' : '#0891b2';
  const KindIcon = ownerType === 'TRAILER' ? RvHookupIcon : LocalShippingIcon;
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const load = useCallback(async () => {
    try { const { data: r } = await api.get(`/fleet/${base}/${assetId}/card`, { _silent: true }); setData(r?.data || { card: null, history: [] }); setError(''); }
    catch (e) { setData({ card: null, history: [], canEdit: false }); setError(e.response?.status === 403 ? `You can see the cards of your own ${what}s only.` : 'Could not load the card.'); }
  }, [base, assetId, what]);
  useEffect(() => { if (assetId) load(); }, [assetId, load]);

  const save = async () => {
    setSaving(true); setSaveError('');
    try {
      const body = { number: editing.number, expiryDate: editing.expiryDate || null, ...(editing.file ? { fileUrl: editing.file.url, fileKey: editing.file.key, fileName: editing.file.name } : {}) };
      const { data: r } = await api.put(`/fleet/${base}/${assetId}/card`, body, { _silent: true });
      setData(r?.data || data); setEditing(null);
    } catch (e) { setSaveError(e.response?.data?.message || 'Could not save'); }
    finally { setSaving(false); }
  };

  const card = data?.card;
  const exp = expiryState(card?.expiryDate);
  const [vLabel, vColour] = VERIFY[card?.verificationStatus] || ['', 'default'];
  const safe = String(registration || what).replace(/[^\w-]+/g, '_');
  const ext = isPdf(card) ? 'pdf' : (String(card?.fileUrl || '').split('?')[0].match(/\.([a-z0-9]{2,5})$/i)?.[1] || 'jpg');

  const body = (
    <>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.5 }}>
        <Box sx={{ width: 40, height: 40, borderRadius: '12px', display: 'grid', placeItems: 'center', color: '#fff', bgcolor: tone, boxShadow: `0 8px 18px -10px ${tone}` }}><KindIcon sx={{ fontSize: 22 }} /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography sx={{ fontSize: 15.5, fontWeight: 900 }}>{title}</Typography>
            {registration && <Box component="span" sx={{ px: 0.9, py: 0.15, borderRadius: '7px', fontSize: 12, fontWeight: 850, color: tone, bgcolor: alpha(tone, 0.1) }}>{registration}</Box>}
          </Stack>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Photo or PDF of the {what}'s registration card. Compliance sees it too.</Typography>
        </Box>
        {data?.canEdit && <Button size="small" variant="outlined" startIcon={<UploadIcon />} onClick={() => { setSaveError(''); setEditing({ number: card?.number || registration || '', expiryDate: dayOnly(card?.expiryDate), file: null }); }}
          sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800, flexShrink: 0 }}>{card?.fileUrl ? 'Replace' : 'Upload card'}</Button>}
      </Stack>
      {!data ? <Skeleton variant="rounded" height={90} sx={{ borderRadius: '14px' }} /> : error ? (
        <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{error}</Typography>
      ) : !card ? (
        <Stack direction="row" spacing={1.5} alignItems="center" role={data.canEdit ? 'button' : undefined} tabIndex={data.canEdit ? 0 : undefined}
          onClick={data.canEdit ? () => { setSaveError(''); setEditing({ number: registration || '', expiryDate: '', file: null }); } : undefined}
          sx={{ p: 1.75, borderRadius: '14px', border: '2px dashed', borderColor: alpha(tone, 0.4), bgcolor: alpha(tone, 0.04), cursor: data.canEdit ? 'pointer' : 'default', '&:hover': data.canEdit ? { bgcolor: alpha(tone, 0.08) } : {} }}>
          <Box sx={{ width: 44, height: 44, borderRadius: '12px', display: 'grid', placeItems: 'center', color: tone, bgcolor: alpha(tone, 0.12), flexShrink: 0 }}><CreditCardIcon /></Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: 14, fontWeight: 850 }}>No {what} registration card yet</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{data.canEdit ? 'Click here to upload a photo or PDF of it.' : 'Ask its TC or the person who added it to upload it.'}</Typography>
          </Box>
        </Stack>
      ) : (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.75} alignItems={{ sm: 'center' }}>
          <Box component={card.fileUrl ? 'a' : 'div'} href={card.fileUrl || undefined} target="_blank" rel="noreferrer"
            sx={{ width: 120, height: 80, flexShrink: 0, borderRadius: '12px', overflow: 'hidden', display: 'grid', placeItems: 'center', border: '1px solid', borderColor: 'divider', bgcolor: (t) => alpha(t.palette.text.primary, 0.03), color: 'text.secondary' }}>
            {card.fileUrl ? (isPdf(card) ? <Stack alignItems="center"><PictureAsPdfIcon sx={{ fontSize: 34, color: '#dc2626' }} /><Typography sx={{ fontSize: 11, fontWeight: 800 }}>PDF</Typography></Stack>
              : <Box component="img" src={card.fileUrl} alt={`${what} card`} sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />)
              : <Typography sx={{ fontSize: 11.5 }}>No file</Typography>}
          </Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 14, fontWeight: 850 }}>{card.number || registration}</Typography>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
              <Chip size="small" color={exp.color} label={exp.label} sx={{ fontWeight: 750 }} />
              {vLabel && <Chip size="small" variant="outlined" color={vColour} label={vLabel} sx={{ fontWeight: 750 }} />}
            </Stack>
            <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.5 }}>Uploaded {fmt(card.uploadedAt)}{card.uploadedBy ? ` by ${card.uploadedBy}` : ''}{data.history?.length ? ` · ${data.history.length} earlier` : ''}</Typography>
            {card.verificationStatus === 'REJECTED' && card.verificationComment && <Typography sx={{ fontSize: 12, color: 'error.main', mt: 0.25 }}>{card.verificationComment}</Typography>}
          </Box>
          {card.fileUrl && (
            <Stack direction="row" spacing={0.75} sx={{ flexShrink: 0 }}>
              <Button size="small" variant="outlined" startIcon={<VisibilityIcon />} href={card.fileUrl} target="_blank" rel="noreferrer" sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>View</Button>
              <Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={() => downloadFile(card.fileUrl, `${safe}-card.${ext}`)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>Download</Button>
            </Stack>
          )}
        </Stack>
      )}
    </>
  );

  return (
    <>
      {flat ? body : (
        <Card sx={{ borderRadius: '18px', border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.08), boxShadow: '0 14px 34px -30px rgba(76,29,149,.45)' }}>
          <CardContent sx={{ p: { xs: 2, md: 2.25 }, '&:last-child': { pb: { xs: 2, md: 2.25 } } }}>{body}</CardContent>
        </Card>
      )}
      <Dialog open={!!editing} onClose={() => setEditing(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
        {editing && (
          <>
            <DialogTitle sx={{ fontWeight: 900 }}>{title}{registration ? ` · ${registration}` : ''}</DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' } }}>
                <FileSlot label="card" value={editing.file} onChange={(v) => setEditing({ ...editing, file: v })} />
                {card?.fileUrl && !editing.file && <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: -1 }}>No new file: the current card stays.</Typography>}
                <TextField fullWidth size="small" label="Card / registration number" value={editing.number} onChange={(e) => setEditing({ ...editing, number: e.target.value })} />
                <TextField fullWidth size="small" type="date" label="Expiry date (if any)" InputLabelProps={{ shrink: true }} value={editing.expiryDate} onChange={(e) => setEditing({ ...editing, expiryDate: e.target.value })} />
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Compliance is shown the new card to check it. The old one is kept as history.</Typography>
                {saveError && <Typography sx={{ fontSize: 12.5, color: 'error.main', fontWeight: 700 }}>{saveError}</Typography>}
              </Stack>
            </DialogContent>
            <DialogActions sx={{ px: 3, py: 1.5 }}>
              <Button onClick={() => setEditing(null)} sx={{ textTransform: 'none', fontWeight: 800 }}>Cancel</Button>
              <Button variant="contained" disableElevation disabled={saving || (!editing.file && !card?.fileUrl && !String(editing.number || '').trim())} onClick={save} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 850 }}>{saving ? 'Saving…' : 'Save card'}</Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </>
  );
}

/*
 * A driver's licence and passport: number, expiry, the scanned file (view or
 * download), and — for whoever may change them (their TC, managers,
 * Compliance) — a new number, expiry or scan. Reads and saves
 * /fleet/drivers/:id/documents. Earlier versions stay as history.
 */
import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Card, CardContent, Chip, DialogContent, Grid, IconButton, ListItemIcon, Menu, MenuItem, Skeleton, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import MoreVertIcon from '@mui/icons-material/MoreVertRounded';
import UploadIcon from '@mui/icons-material/FileUploadOutlined';
import { alpha } from '@mui/material/styles';
import CardIcon from '@mui/icons-material/CreditCardOutlined';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import DownloadIcon from '@mui/icons-material/DownloadRounded';
import VisibilityIcon from '@mui/icons-material/VisibilityOutlined';
import FolderIcon from '@mui/icons-material/FolderSharedOutlined';
import { api } from '../../api/client.js';
import { FileSlot } from './AddDriverDialog.jsx';

const META = {
  DRIVING_LICENCE: { title: 'Driving licence', icon: CardIcon, colour: '#2563eb', short: 'licence' },
  PASSPORT: { title: 'Passport', icon: BadgeIcon, colour: '#7c3aed', short: 'passport' },
};
// Compliance's check of each upload.
const VERIFY = { VERIFIED: ['Verified by Compliance', 'success'], PENDING: ['Waiting for Compliance', 'warning'], REJECTED: ['Rejected by Compliance', 'error'] };
const verifyChip = (d) => (VERIFY[d.verificationStatus] && d.fileUrl ? <Chip size="small" variant="outlined" color={VERIFY[d.verificationStatus][1]} label={VERIFY[d.verificationStatus][0]} sx={{ fontWeight: 750 }} /> : null);
const fmt = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const dayOnly = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

/** Expiry in words and colour. Exported for the tests. */
export function expiryState(date, now = new Date()) {
  if (!date) return { label: 'No expiry date', color: 'default' };
  const days = Math.ceil((new Date(date) - now) / 86400000);
  if (days < 0) return { label: `Expired ${-days} days ago`, color: 'error' };
  if (days <= 60) return { label: `Expires in ${days} days`, color: 'warning' };
  return { label: `Valid until ${fmt(date)}`, color: 'success' };
}

/** Save the file to the computer; if the browser won't fetch it, open it instead. */
export async function downloadFile(url, name) {
  try {
    const res = await fetch(url, { credentials: url.startsWith('/') ? 'include' : 'omit' });
    if (!res.ok) throw new Error('fetch failed');
    const blob = await res.blob();
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = href; a.download = name; a.click();
    URL.revokeObjectURL(href);
  } catch { window.open(url, '_blank', 'noopener'); }
}
const extOf = (url) => (String(url).split('?')[0].match(/\.([a-z0-9]{2,5})$/i)?.[1] || 'pdf');

export default function DriverDocumentsCard({ driverId, driverName = 'driver', stacked = false, compact = false }) {
  const [menu, setMenu] = useState(null); // { anchor, doc } for a row's ⋮, or { anchor } for Upload document
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null); // { type, number, expiryDate, file, removeFile }
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const load = useCallback(async () => {
    try { const { data: r } = await api.get(`/fleet/drivers/${driverId}/documents`, { _silent: true }); setData({ canEdit: !!r?.data?.canEdit, documents: Array.isArray(r?.data?.documents) ? r.data.documents : [] }); setError(''); }
    catch (e) { setData({ canEdit: false, documents: [] }); setError(e.response?.status === 403 ? 'You can see the documents of your own drivers only.' : 'Could not load the documents.'); }
  }, [driverId]);
  useEffect(() => { if (driverId) load(); }, [driverId, load]);

  const save = async () => {
    setSaving(true); setSaveError('');
    try {
      const body = { number: editing.number, expiryDate: editing.expiryDate || null, ...(editing.file ? { fileUrl: editing.file.url, fileKey: editing.file.key } : {}), ...(editing.removeFile ? { removeFile: true } : {}) };
      const { data: r } = await api.put(`/fleet/drivers/${driverId}/documents/${editing.type}`, body, { _silent: true });
      setData((d) => ({ ...d, documents: Array.isArray(r?.data) ? r.data : d.documents })); setEditing(null);
    } catch (e) { setSaveError(e.response?.data?.message || 'Could not save'); }
    finally { setSaving(false); }
  };

  const safeName = String(driverName).replace(/[^\w-]+/g, '_');
  const startEdit = (d) => { setMenu(null); setSaveError(''); setEditing({ type: d.type, number: d.number || '', expiryDate: dayOnly(d.expiryDate), file: null, removeFile: false, hadFile: !!d.fileUrl }); };
  const download = (d) => { setMenu(null); downloadFile(d.fileUrl, `${safeName}-${META[d.type].short}.${extOf(d.fileUrl)}`); };

  return (
    <Card sx={{ borderRadius: '18px', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)' }}>
      <CardContent sx={{ p: { xs: 1.75, md: 2.25 }, '&:last-child': { pb: { xs: 1.75, md: 2.25 } } }}>
        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.75 }}>
          <Box sx={{ width: 32, height: 32, borderRadius: '10px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><FolderIcon sx={{ fontSize: 19 }} /></Box>
          <Box sx={{ flex: 1, minWidth: 0 }}><Typography sx={{ fontSize: 15, fontWeight: 900 }}>Licence and passport</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{data?.canEdit ? 'View, download, or put in a new number, expiry or scan.' : 'View and download the scans.'}</Typography></Box>
          {compact && data?.canEdit && <Button size="small" variant="outlined" startIcon={<UploadIcon />} onClick={(e) => setMenu({ anchor: e.currentTarget })} sx={{ borderRadius: '11px', textTransform: 'none', fontWeight: 800, flexShrink: 0 }}>Upload document</Button>}
        </Stack>
        {!data ? <Skeleton variant="rounded" height={compact ? 70 : 140} sx={{ borderRadius: '14px' }} /> : error ? (
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{error}</Typography>
        ) : compact ? (
          <Grid container spacing={1.25}>
            {data.documents.map((d) => {
              const m = META[d.type]; const Icon = m.icon; const exp = expiryState(d.expiryDate);
              return (
                <Grid item xs={12} md={6} key={d.type}>
                  <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.25, height: '100%', borderRadius: '14px', border: '1px solid', borderColor: 'divider' }}>
                    <Box sx={{ width: 38, height: 38, borderRadius: '11px', display: 'grid', placeItems: 'center', color: m.colour, bgcolor: alpha(m.colour, 0.12), flexShrink: 0 }}><Icon sx={{ fontSize: 20 }} /></Box>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontSize: 13.5, fontWeight: 850 }} noWrap>{m.title}</Typography>
                      <Typography sx={{ fontSize: 12.5, fontWeight: 700, color: d.number ? 'text.primary' : 'text.secondary' }} noWrap>{d.number || 'No number recorded'}</Typography>
                      {VERIFY[d.verificationStatus] && d.fileUrl && <Typography sx={{ fontSize: 11.5, fontWeight: 800, color: `${VERIFY[d.verificationStatus][1]}.main` }} noWrap>{VERIFY[d.verificationStatus][0]}</Typography>}
                    </Box>
                    <Chip size="small" color={exp.color} variant={exp.color === 'default' ? 'filled' : 'outlined'} label={exp.color === 'success' ? 'Valid' : exp.label} sx={{ fontWeight: 800, flexShrink: 0 }} />
                    <Tooltip title={d.fileUrl ? 'View the scan' : 'No scan uploaded'}><span>
                      <IconButton size="small" aria-label={`View ${m.short}`} disabled={!d.fileUrl} href={d.fileUrl || undefined} target="_blank" rel="noreferrer" sx={{ bgcolor: (t) => alpha(t.palette.primary.main, 0.08), color: 'primary.main' }}><VisibilityIcon fontSize="small" /></IconButton>
                    </span></Tooltip>
                    {(d.fileUrl || data.canEdit) && <IconButton size="small" aria-label={`More for ${m.short}`} onClick={(e) => setMenu({ anchor: e.currentTarget, doc: d })}><MoreVertIcon fontSize="small" /></IconButton>}
                  </Stack>
                </Grid>
              );
            })}
          </Grid>
        ) : (
          <Grid container spacing={1.5}>
            {data.documents.map((d) => {
              const m = META[d.type]; const Icon = m.icon; const exp = expiryState(d.expiryDate);
              return (
                <Grid item xs={12} md={stacked ? 12 : 6} key={d.type}>
                  <Box sx={{ p: 1.75, height: '100%', borderRadius: '16px', border: '1px solid', borderColor: 'divider' }}>
                    <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', color: m.colour, bgcolor: alpha(m.colour, 0.12), flexShrink: 0 }}><Icon sx={{ fontSize: 19 }} /></Box>
                      <Box sx={{ flex: '1 1 120px', minWidth: 0 }}>
                        <Typography sx={{ fontSize: 14.5, fontWeight: 900 }}>{m.title}</Typography>
                        <Typography sx={{ fontSize: 13, fontWeight: 750, fontFamily: 'monospace' }} noWrap>{d.number || 'No number recorded'}</Typography>
                        {verifyChip(d) && <Box sx={{ mt: 0.5 }}>{verifyChip(d)}</Box>}
                        {d.verificationStatus === 'REJECTED' && d.verificationComment && <Typography sx={{ fontSize: 12, color: 'error.main', mt: 0.25 }}>{d.verificationComment}</Typography>}
                      </Box>
                      <Chip size="small" color={exp.color} label={exp.label} sx={{ fontWeight: 750 }} />
                    </Stack>
                    <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
                      {d.fileUrl ? (
                        <>
                          <Button size="small" variant="outlined" startIcon={<VisibilityIcon />} href={d.fileUrl} target="_blank" rel="noreferrer" sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>View</Button>
                          <Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={() => downloadFile(d.fileUrl, `${safeName}-${m.short}.${extOf(d.fileUrl)}`)} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>Download</Button>
                        </>
                      ) : <Typography sx={{ fontSize: 12.5, color: 'text.secondary', alignSelf: 'center' }}>No scan uploaded</Typography>}
                      {data.canEdit && (
                        <Button size="small" variant="contained" disableElevation startIcon={<EditIcon />} onClick={() => { setSaveError(''); setEditing({ type: d.type, number: d.number || '', expiryDate: dayOnly(d.expiryDate), file: null, removeFile: false, hadFile: !!d.fileUrl }); }}
                          sx={{ ml: 'auto !important', borderRadius: '10px', textTransform: 'none', fontWeight: 800 }}>{d.fileUrl ? 'Edit' : 'Edit or upload'}</Button>
                      )}
                    </Stack>
                    {!!d.history?.length && <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 1 }}>{d.history.length} earlier version{d.history.length === 1 ? '' : 's'} kept{d.updatedAt ? ` · last changed ${fmt(d.updatedAt)}` : ''}</Typography>}
                  </Box>
                </Grid>
              );
            })}
          </Grid>
        )}
      </CardContent>

      <Menu anchorEl={menu?.anchor || null} open={!!menu} onClose={() => setMenu(null)} PaperProps={{ sx: { borderRadius: '12px', minWidth: 190 } }}>
        {menu?.doc ? [
          menu.doc.fileUrl && <MenuItem key="dl" onClick={() => download(menu.doc)}><ListItemIcon><DownloadIcon fontSize="small" /></ListItemIcon>Download</MenuItem>,
          data?.canEdit && <MenuItem key="ed" onClick={() => startEdit(menu.doc)}><ListItemIcon><EditIcon fontSize="small" /></ListItemIcon>{menu.doc.fileUrl ? 'Edit' : 'Edit or upload'}</MenuItem>,
        ].filter(Boolean) : (data?.documents || []).map((d) => (
          <MenuItem key={d.type} onClick={() => startEdit(d)}><ListItemIcon><UploadIcon fontSize="small" /></ListItemIcon>{META[d.type].title}</MenuItem>
        ))}
      </Menu>

      <Dialog open={!!editing} onClose={() => setEditing(null)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
        {editing && (
          <>
            <DialogTitle sx={{ fontWeight: 900 }}>{META[editing.type].title} of {driverName}</DialogTitle>
            <DialogContent dividers>
              <Stack spacing={2} sx={{ '& .MuiOutlinedInput-root': { borderRadius: '12px' } }}>
                <TextField fullWidth size="small" label={`${META[editing.type].title} number`} required={editing.type === 'DRIVING_LICENCE'} value={editing.number} onChange={(e) => setEditing({ ...editing, number: e.target.value })} />
                <TextField fullWidth size="small" type="date" label="Expiry date" InputLabelProps={{ shrink: true }} value={editing.expiryDate} onChange={(e) => setEditing({ ...editing, expiryDate: e.target.value })} />
                <Box>
                  <Typography sx={{ fontSize: 13, fontWeight: 800, mb: 0.75 }}>Scan</Typography>
                  <FileSlot label={META[editing.type].short} value={editing.file} onChange={(v) => setEditing({ ...editing, file: v, removeFile: false })} />
                  {editing.hadFile && !editing.file && (
                    <Button size="small" color={editing.removeFile ? 'primary' : 'error'} onClick={() => setEditing({ ...editing, removeFile: !editing.removeFile })} sx={{ mt: 0.5, textTransform: 'none', fontWeight: 800 }}>
                      {editing.removeFile ? 'Keep the current scan' : 'Remove the current scan'}
                    </Button>
                  )}
                  <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.5 }}>{editing.file ? 'The new scan replaces the current one.' : editing.removeFile ? 'The current scan will be removed.' : editing.hadFile ? 'No new file: the current scan stays.' : ''}</Typography>
                </Box>
                {saveError && <Typography sx={{ fontSize: 12.5, color: 'error.main', fontWeight: 700 }}>{saveError}</Typography>}
              </Stack>
            </DialogContent>
            <DialogActions sx={{ px: 3, py: 1.5 }}>
              <Button onClick={() => setEditing(null)} sx={{ textTransform: 'none', fontWeight: 800 }}>Cancel</Button>
              <Button variant="contained" disableElevation disabled={saving || (editing.type === 'DRIVING_LICENCE' && !editing.number.trim())} onClick={save} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 850 }}>{saving ? 'Saving…' : 'Save'}</Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </Card>
  );
}

/*
 * For supervisors and HR: the punches behind one attendance day, each with the
 * selfie taken at the time, where it was taken and how far from the approved
 * location, so the person can be checked against their profile.
 */
import { useEffect, useState } from 'react';
import {
  Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import NoPhotoIcon from '@mui/icons-material/NoPhotographyOutlined';
import { api } from '../../api/client.js';

const LABEL = { CLOCK_IN: 'Clock in', CLOCK_OUT: 'Clock out', BREAK_START: 'Break', BREAK_END: 'Back from break' };
const time = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export default function PunchProofDialog({ record, onClose }) {
  const [punches, setPunches] = useState(null);
  const [photos, setPhotos] = useState({});

  useEffect(() => {
    if (!record) return undefined;
    let live = true;
    const urls = [];
    setPunches(null); setPhotos({});
    api.get(`/attendance/${record.id}/punches`).then(async (r) => {
      const list = r.data?.data || [];
      if (!live) return;
      setPunches(list);
      for (const p of list.filter((x) => x.hasSelfie)) {
        try {
          const img = await api.get(`/attendance/punches/${p.id}/selfie`, { responseType: 'blob' });
          const url = URL.createObjectURL(img.data); urls.push(url);
          if (live) setPhotos((s) => ({ ...s, [p.id]: url }));
        } catch { /* shown as missing */ }
      }
    }).catch(() => live && setPunches([]));
    return () => { live = false; urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [record]);

  const name = record ? `${record.employee?.firstName || ''} ${record.employee?.lastName || ''}`.trim() : '';
  return (
    <Dialog open={!!record} onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: '18px' } }}>
      <DialogTitle sx={{ fontWeight: 850 }}>Attendance proof{name ? ` · ${name}` : ''}</DialogTitle>
      <DialogContent dividers>
        {!punches ? <Box sx={{ display: 'grid', placeItems: 'center', py: 4 }}><CircularProgress /></Box>
          : !punches.length ? <Typography color="text.secondary">No punches for this day. It was entered by a supervisor or imported.</Typography>
            : (
              <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
                {punches.map((p) => (
                  <Box key={p.id} sx={{ p: 1.5, borderRadius: '14px', border: '1px solid', borderColor: 'divider' }}>
                    <Box sx={{ aspectRatio: '4 / 3', borderRadius: '10px', overflow: 'hidden', mb: 1, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.text.primary, 0.05) }}>
                      {photos[p.id] ? <Box component="img" src={photos[p.id]} alt={`${LABEL[p.type]} selfie`} sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        : p.hasSelfie ? <CircularProgress size={24} />
                          : <Stack alignItems="center" sx={{ color: 'text.secondary' }}><NoPhotoIcon /><Typography variant="caption">No selfie</Typography></Stack>}
                    </Box>
                    <Typography fontWeight={800}>{LABEL[p.type] || p.type} · {time(p.timestamp)}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {p.locationName ? `${p.locationName}${p.method === 'NETWORK' ? ' · office network' : p.distanceMeters != null ? ` · ${p.distanceMeters} m away` : ''}` : 'No location'}
                      {p.accuracy && p.method !== 'NETWORK' ? ` (±${Math.round(p.accuracy)} m)` : ''}
                      {p.hasSelfie ? (p.livenessPassed ? ' · live check passed' : ' · no live check') : ''}
                    </Typography>
                    {p.gpsLat != null && <Button size="small" href={`https://www.google.com/maps?q=${p.gpsLat},${p.gpsLng}`} target="_blank" rel="noopener noreferrer" sx={{ px: 0, textTransform: 'none' }}>Open in map</Button>}
                  </Box>
                ))}
              </Box>
            )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

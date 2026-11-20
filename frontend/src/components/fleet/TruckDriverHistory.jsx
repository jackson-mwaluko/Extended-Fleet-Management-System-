/*
 * Truck Details → Assignments: every driver this truck has had, newest first.
 * For each: from when until when (and how long), who put them on and why,
 * who took them off and why, and who took over. Reads
 * /fleet/vehicles/:id/driver-history.
 */
import { useCallback, useEffect, useState } from 'react';
import { Box, Button, Card, CardContent, Skeleton, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import HistoryIcon from '@mui/icons-material/HistoryRounded';
import LoginIcon from '@mui/icons-material/LoginRounded';
import LogoutIcon from '@mui/icons-material/LogoutRounded';
import ArrowForwardIcon from '@mui/icons-material/ArrowForwardRounded';
import DownloadIcon from '@mui/icons-material/DownloadRounded';
import { api } from '../../api/client.js';
import { DriverAvatar } from './AssetVisuals.jsx';

const date = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
export const howLong = (days) => (days < 1 ? 'under a day' : days === 1 ? '1 day' : days < 60 ? `${days} days` : days < 730 ? `${Math.round(days / 30)} months` : `${(days / 365).toFixed(1)} years`);

/** The history as a CSV file. Exported for the tests. */
export function stintsCsv(stints, truck) {
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Truck', 'Driver', 'From', 'Until', 'Days', 'Put on by', 'Why put on', 'Taken off by', 'Why taken off', 'Took over from', 'Handed over to'];
  const lines = stints.map((s) => [truck, s.driver.name, date(s.from), s.current ? 'Now' : date(s.until), s.days, s.putOnBy, s.putOnReason, s.takenOffBy, s.takenOffReason, s.tookOverFrom?.name, s.takenOverBy?.name].map(cell).join(','));
  return [head.map(cell).join(','), ...lines].join('\n');
}

function Line({ icon: Icon, colour, label, who, why }) {
  if (!who && !why) return null;
  return (
    <Stack direction="row" spacing={0.9} alignItems="flex-start" sx={{ minWidth: 0 }}>
      <Box sx={{ width: 24, height: 24, flexShrink: 0, borderRadius: '8px', display: 'grid', placeItems: 'center', color: colour, bgcolor: alpha(colour, 0.12), mt: 0.1 }}><Icon sx={{ fontSize: 15 }} /></Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: 12.5, fontWeight: 800 }}>{label}{who ? <Box component="span" sx={{ fontWeight: 650, color: 'text.secondary' }}> by {who}</Box> : null}</Typography>
        {why && <Typography sx={{ fontSize: 12.5, color: 'text.secondary', wordBreak: 'break-word' }}>“{why}”</Typography>}
      </Box>
    </Stack>
  );
}

export default function TruckDriverHistory({ vehicleId, registration }) {
  const [stints, setStints] = useState(null);
  const [all, setAll] = useState(false);
  const load = useCallback(async () => {
    try { const { data } = await api.get(`/fleet/vehicles/${vehicleId}/driver-history`, { _silent: true }); setStints(data.data || []); }
    catch { setStints([]); }
  }, [vehicleId]);
  useEffect(() => { if (vehicleId) load(); }, [load, vehicleId]);

  const download = () => {
    const url = URL.createObjectURL(new Blob([stintsCsv(stints, registration)], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = `${registration || 'truck'}-driver-history.csv`; a.click();
    URL.revokeObjectURL(url);
  };
  const shown = all ? stints : (stints || []).slice(0, 6);

  return (
    <Card sx={{ borderRadius: '22px', border: '1px solid', borderColor: 'divider', boxShadow: '0 16px 34px -30px rgba(15,23,42,.5)', mb: 2.5 }}>
      <CardContent sx={{ p: { xs: 2, md: 2.5 } }}>
        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ mb: 1.75 }}>
          <Box sx={{ width: 38, height: 38, borderRadius: '12px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><HistoryIcon /></Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: 17, fontWeight: 900 }}>Driver history</Typography>
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{stints ? `${stints.length} ${stints.length === 1 ? 'driver period' : 'driver periods'} on ${registration || 'this truck'}` : 'Loading…'}</Typography>
          </Box>
          {!!stints?.length && <Button size="small" variant="outlined" startIcon={<DownloadIcon />} onClick={download} sx={{ borderRadius: '10px', textTransform: 'none', fontWeight: 800, borderColor: 'divider', color: 'text.primary' }}>CSV</Button>}
        </Stack>

        {!stints ? <Skeleton variant="rounded" height={160} sx={{ borderRadius: '16px' }} /> : !stints.length ? (
          <Typography sx={{ fontSize: 13, color: 'text.secondary', py: 2, textAlign: 'center' }}>No driver has been put on this truck yet.</Typography>
        ) : (
          <Box sx={{ position: 'relative', pl: { xs: 0, sm: 2.5 } }}>
            {/* the timeline rail */}
            <Box sx={{ display: { xs: 'none', sm: 'block' }, position: 'absolute', left: 9, top: 14, bottom: 14, width: 2, borderRadius: 2, bgcolor: 'divider' }} />
            <Stack spacing={1.25}>
              {shown.map((s) => (
                <Box key={s.id} sx={{ position: 'relative' }}>
                  <Box sx={{ display: { xs: 'none', sm: 'block' }, position: 'absolute', left: -21, top: 18, width: 12, height: 12, borderRadius: '50%', border: '3px solid', borderColor: 'background.paper', bgcolor: s.current ? 'success.main' : 'text.disabled', boxShadow: (t) => `0 0 0 1px ${t.palette.divider}` }} />
                  <Box sx={{ p: 1.5, borderRadius: '16px', border: '1px solid', borderColor: s.current ? (t) => alpha(t.palette.success.main, 0.4) : 'divider', bgcolor: s.current ? (t) => alpha(t.palette.success.main, 0.04) : 'background.paper' }}>
                    <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1.25, md: 2 }}>
                      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: { md: 260 }, flexShrink: 0 }}>
                        <DriverAvatar photoUrl={s.driver.photoUrl} size={44} ring={s.current ? '#16a34a' : null} />
                        <Box sx={{ minWidth: 0 }}>
                          <Stack direction="row" spacing={0.75} alignItems="center">
                            <Typography sx={{ fontSize: 14.5, fontWeight: 900 }} noWrap>{s.driver.name}</Typography>
                            {s.current && <Box component="span" sx={{ px: 0.8, py: 0.1, borderRadius: 99, fontSize: 10.5, fontWeight: 850, color: '#15803d', bgcolor: alpha('#16a34a', 0.12) }}>Driving now</Box>}
                          </Stack>
                          <Typography sx={{ fontSize: 12.5, fontWeight: 750 }}>{date(s.from)} → {s.current ? 'now' : date(s.until)}</Typography>
                          <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{howLong(s.days)}</Typography>
                        </Box>
                      </Stack>
                      <Stack spacing={0.9} sx={{ flex: 1, minWidth: 0 }}>
                        <Line icon={LoginIcon} colour="#2563eb" label="Put on" who={s.putOnBy} why={s.putOnReason} />
                        {!s.current && <Line icon={LogoutIcon} colour="#dc2626" label="Taken off" who={s.takenOffBy} why={s.takenOffReason || (s.takenOffBy ? null : 'No reason recorded')} />}
                        {(s.tookOverFrom || s.takenOverBy) && (
                          <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ pt: 0.25 }}>
                            {s.tookOverFrom && <Box component="span" sx={{ px: 0.9, py: 0.25, borderRadius: 99, fontSize: 11.5, fontWeight: 750, color: 'text.secondary', bgcolor: (t) => alpha(t.palette.text.primary, 0.06) }}>Took over from {s.tookOverFrom.name}</Box>}
                            {s.takenOverBy && <Stack direction="row" spacing={0.4} alignItems="center" sx={{ px: 0.9, py: 0.25, borderRadius: 99, fontSize: 11.5, fontWeight: 750, color: '#1d4ed8', bgcolor: alpha('#2563eb', 0.1) }}><ArrowForwardIcon sx={{ fontSize: 14 }} /><span>Handed over to {s.takenOverBy.name}</span></Stack>}
                          </Stack>
                        )}
                      </Stack>
                    </Stack>
                  </Box>
                </Box>
              ))}
            </Stack>
            {stints.length > 6 && (
              <Button onClick={() => setAll((v) => !v)} sx={{ mt: 1.25, textTransform: 'none', fontWeight: 800 }}>{all ? 'Show fewer' : `Show all ${stints.length}`}</Button>
            )}
          </Box>
        )}
      </CardContent>
    </Card>
  );
}

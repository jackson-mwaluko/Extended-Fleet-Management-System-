/*
 * Driver exchange history: who replaced whom on which truck, and where the
 * driver who came off went: another truck, the reserve pool, terminated, or
 * no truck yet. Opens for all trucks in view, one driver, or one truck.
 * Reads /fleet/driver-exchanges (a TC sees their own and team trucks).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Button, DialogContent, IconButton, InputAdornment, MenuItem, Skeleton, Stack, TextField, Typography,
} from '@mui/material';
import { Dialog } from '../common/ModernDialog.jsx';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import SearchIcon from '@mui/icons-material/Search';
import SwapHorizIcon from '@mui/icons-material/SwapHorizRounded';
import LoginIcon from '@mui/icons-material/LoginRounded';
import LogoutIcon from '@mui/icons-material/LogoutRounded';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import EventBusyIcon from '@mui/icons-material/EventBusyOutlined';
import { STATUS_LOOK } from './DriverPeriod.jsx';
import { api } from '../../api/client.js';

const TYPE = {
  EXCHANGE: ['Driver changed', '#4f46e5', SwapHorizIcon],
  ASSIGNED: ['Driver put on', '#16a34a', LoginIcon],
  REMOVED: ['Driver taken off', '#d97706', LogoutIcon],
  STATUS: ['Status changed', '#0f766e', EventBusyIcon],
};
/** "On leave 20 Nov → 25 Nov", "Terminated (permanent)", "Back to work". Exported for the tests. */
export function statusLine(e) {
  if (e.status === 'AVAILABLE') return 'Back to work';
  const [label] = STATUS_LOOK[e.status] || [String(e.status || '').replace(/_/g, ' ').toLowerCase()];
  const d = (v) => new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  if (['TERMINATED', 'INACTIVE'].includes(e.status)) return `${label}${e.from ? ` from ${d(e.from)}` : ''} (permanent)`;
  return `${label}${e.from ? ` ${d(e.from)}` : ''}${e.until ? ` → ${d(e.until)}` : ' (no end date)'}`;
}
export const WENT_COLOUR = { TRUCK: '#2563eb', POOL: '#0d9488', FORMER: '#dc2626', NONE: '#64748b', NEW: '#64748b' };
const when = (v) => new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** One line per event for the CSV download. Exported for the tests. */
export function exchangeCsv(events) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Date', 'Truck', 'What happened', 'Driver on', 'Came from', 'Driver off', 'Went to', 'Reason', 'By'];
  const lines = events.map((e) => (e.type === 'STATUS'
    ? [when(e.at), '', statusLine(e), e.driver?.name, '', '', '', e.reason, e.by]
    : [when(e.at), e.truck, (TYPE[e.type] || [e.type])[0], e.incoming?.name, e.incoming?.from?.label, e.outgoing?.name, e.outgoing?.wentTo?.label, e.reason, e.by]).map(q).join(','));
  return [head.map(q).join(','), ...lines].join('\n');
}

function Tag({ kind, children }) {
  const c = WENT_COLOUR[kind] || '#64748b';
  return <Box component="span" sx={{ px: 0.8, py: 0.15, borderRadius: 99, fontSize: 11.5, fontWeight: 800, color: c, bgcolor: alpha(c, 0.1), whiteSpace: 'nowrap' }}>{children}</Box>;
}

/**
 * @param driverId / vehicleId   narrow to one driver or one truck
 * @param title                  e.g. the driver's name
 */
export default function DriverExchangeHistory({ open, onClose, driverId = null, vehicleId = null, title = '' }) {
  const [events, setEvents] = useState(null);
  const [days, setDays] = useState(365);
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setEvents(null);
    try {
      const { data } = await api.get('/fleet/driver-exchanges', { params: { days, ...(driverId ? { driverId } : {}), ...(vehicleId ? { vehicleId } : {}) }, _silent: true });
      setEvents(data.data || []);
    } catch { setEvents([]); }
  }, [days, driverId, vehicleId]);
  useEffect(() => { if (open) load(); }, [open, load]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (events || []).filter((e) => !q || [e.truck, e.incoming?.name, e.outgoing?.name, e.outgoing?.wentTo?.label, e.incoming?.from?.label, e.reason, e.by, e.driver?.name, e.type === 'STATUS' ? statusLine(e) : ''].filter(Boolean).join(' ').toLowerCase().includes(q));
  }, [events, search]);

  const download = () => {
    const blob = new Blob([exchangeCsv(shown)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'driver-exchange-history.csv'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ px: 2.5, py: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
        <Box sx={{ width: 40, height: 40, borderRadius: '12px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><SwapHorizIcon /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 18, fontWeight: 900 }} noWrap>Driver exchange history{title ? ` · ${title}` : ''}</Typography>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>Who replaced whom on each truck, and where the driver who came off went</Typography>
        </Box>
        <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ px: 2.5, pt: 1.75 }}>
        <TextField size="small" fullWidth placeholder="Search truck, driver, reason…" value={search} onChange={(e) => setSearch(e.target.value)} inputProps={{ 'aria-label': 'Search exchanges' }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>, sx: { borderRadius: '12px' } }} />
        <TextField select size="small" label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))} sx={{ minWidth: 150, '& .MuiOutlinedInput-root': { borderRadius: '12px' } }}>
          {[[30, 'Last 30 days'], [90, 'Last 3 months'], [365, 'Last 12 months'], [3650, 'Everything']].map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
        </TextField>
        <Button variant="outlined" startIcon={<DownloadIcon />} disabled={!shown.length} onClick={download} sx={{ borderRadius: '12px', textTransform: 'none', fontWeight: 750, whiteSpace: 'nowrap' }}>CSV</Button>
      </Stack>
      <DialogContent sx={{ pt: 1.5 }}>
        {!events ? (
          <Stack spacing={1}>{[0, 1, 2].map((k) => <Skeleton key={k} variant="rounded" height={74} sx={{ borderRadius: '14px' }} />)}</Stack>
        ) : !shown.length ? (
          <Typography sx={{ textAlign: 'center', color: 'text.secondary', py: 5 }}>{search ? 'Nothing matches the search.' : 'No driver changes in this period.'}</Typography>
        ) : (
          <Stack spacing={1}>
            {shown.map((e) => {
              const [label, colour, Icon] = TYPE[e.type] || TYPE.ASSIGNED;
              return (
                <Box key={e.id} sx={{ p: 1.4, borderRadius: '14px', border: '1px solid', borderColor: 'divider', display: 'flex', gap: 1.4 }}>
                  <Box sx={{ width: 36, height: 36, borderRadius: '11px', flexShrink: 0, display: 'grid', placeItems: 'center', color: colour, bgcolor: alpha(colour, 0.12) }}><Icon sx={{ fontSize: 20 }} /></Box>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack direction="row" spacing={1} alignItems="baseline" justifyContent="space-between">
                      <Typography sx={{ fontSize: 14, fontWeight: 850 }}>{e.type === 'STATUS' ? `${e.driver?.name || 'Driver'} · ${statusLine(e)}` : `${label} · ${e.truck}`}</Typography>
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', flexShrink: 0 }}>{when(e.at)}</Typography>
                    </Stack>
                    {e.incoming && (
                      <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                        <Typography sx={{ fontSize: 13 }}><b>On:</b> {e.incoming.name}</Typography>
                        {e.incoming.from && <Tag kind={e.incoming.from.kind}>from {e.incoming.from.label}</Tag>}
                      </Stack>
                    )}
                    {e.outgoing && (
                      <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.4 }}>
                        <Typography sx={{ fontSize: 13 }}><b>Off:</b> {e.outgoing.name}</Typography>
                        <Tag kind={e.outgoing.wentTo?.kind}>went to {e.outgoing.wentTo?.label}{e.outgoing.wentTo?.at ? ` · ${new Date(e.outgoing.wentTo.at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}` : ''}</Tag>
                      </Stack>
                    )}
                    {(e.reason || e.by) && <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.5 }}>{[e.reason, e.by && `by ${e.by}`].filter(Boolean).join(' · ')}</Typography>}
                  </Box>
                </Box>
              );
            })}
          </Stack>
        )}
      </DialogContent>
    </Dialog>
  );
}

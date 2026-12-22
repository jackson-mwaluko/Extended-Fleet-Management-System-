/*
 * My reservations: what I booked (coming and past) and, for resource
 * administrators and their delegates, bookings waiting for approval.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Box, CircularProgress, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import EventIcon from '@mui/icons-material/EventAvailableOutlined';
import AddIcon from '@mui/icons-material/AddRounded';
import { api } from '../../api/client.js';
import { ActionButton, PageHero, PillTabs, TableCard, TableScroll } from '../../components/design/index.jsx';
import { DocumentEmpty } from '../../components/docCentre/documentLayout.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { KIND, ReservationPanel, ReservationStatusPill } from '../../components/docCentre/officeResources.jsx';
import { dayTime } from '../../components/docCentre/officeShared.jsx';

const BOXES = { upcoming: 'Coming up', past: 'Past and cancelled', approve: 'To approve' };

export default function Reservations() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const box = params.get('box') || 'upcoming';
  const openId = params.get('open');
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setRows(null);
    api.get('/doc-centre/reservations', { params: { box }, _silent: true })
      .then((r) => setRows(r.data.data.rows)).catch((e) => { setRows([]); setError(errorText(e, 'Could not load the bookings.')); });
  }, [box]);
  useEffect(() => { load(); }, [load]);
  const setOpen = (id) => { const next = new URLSearchParams(params); if (id) next.set('open', id); else next.delete('open'); setParams(next, { replace: true }); };

  return (
    <Stack spacing={2.5}>
      <PageHero icon={EventIcon} title="My reservations" subtitle="Rooms, equipment and vehicles you booked. Confirmed bookings are also in My Calendar." art="calendar"
        actions={<ActionButton startIcon={<AddIcon />} onClick={() => navigate('/doc-centre/resources')}>Book something</ActionButton>} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <PillTabs value={box} onChange={(b) => setParams({ box: b }, { replace: true })} tabs={Object.entries(BOXES).map(([key, label]) => ({ key, label }))} />
      <TableCard>
        {!rows ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !rows.length ? (
          <DocumentEmpty icon={EventIcon} title="No bookings here">{box === 'approve' ? 'Bookings of resources you look after that need approval appear here.' : 'Book a room, equipment or a pool vehicle with Book something.'}</DocumentEmpty>
        ) : (
          <TableScroll>
            <Table size="small">
              <TableHead><TableRow><TableCell>What</TableCell><TableCell>When</TableCell>{box === 'approve' && <TableCell>Booked by</TableCell>}<TableCell>Status</TableCell></TableRow></TableHead>
              <TableBody>
                {rows.map((b) => (
                  <TableRow key={b.id} hover onClick={() => setOpen(b.id)} sx={{ cursor: 'pointer' }}>
                    <TableCell sx={{ maxWidth: 320 }}><Typography noWrap fontWeight={800}>{b.resource?.name}</Typography><Typography variant="caption" color="text.secondary">{b.title} · {KIND[b.resource?.kind] || ''} · {b.number}</Typography></TableCell>
                    <TableCell>{dayTime(b.startsAt)}</TableCell>
                    {box === 'approve' && <TableCell>{b.by?.name}</TableCell>}
                    <TableCell><ReservationStatusPill status={b.status} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableScroll>
        )}
      </TableCard>
      <ReservationPanel id={openId} onClose={() => setOpen(null)} onChanged={load} />
    </Stack>
  );
}

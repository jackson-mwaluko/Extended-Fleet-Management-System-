/*
 * Book Appointment: requests people sent me (to answer), requests I sent,
 * what is confirmed, and the history. Outside visitors book through my own
 * link / QR code (My Availability) and land in the same lists.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, CircularProgress, Grid, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import BookIcon from '@mui/icons-material/EventAvailableOutlined';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import UpcomingIcon from '@mui/icons-material/UpcomingOutlined';
import AddIcon from '@mui/icons-material/AddRounded';
import QrIcon from '@mui/icons-material/QrCode2Rounded';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import { api } from '../../api/client.js';
import { ActionButton, PageHero, Paging, PillTabs, StatCard, TableCard, TableScroll, TonePill } from '../../components/design/index.jsx';
import { DocumentEmpty } from '../../components/docCentre/documentLayout.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { AppointmentPanel, ApptStatusPill, BookDialog, MODE_LABEL, when } from '../../components/docCentre/officeAppointments.jsx';

const PAGE = 25;
const BOXES = { incoming: 'Requests to me', outgoing: 'My requests', upcoming: 'Confirmed', past: 'History' };

export default function Appointments() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const box = params.get('box') || 'incoming';
  const openId = params.get('open');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [booking, setBooking] = useState(params.get('new') === '1');

  const load = useCallback(() => {
    setData(null);
    api.get('/doc-centre/appointments', { params: { box, page, pageSize: PAGE }, _silent: true })
      .then((r) => setData(r.data.data)).catch((e) => { setData({ rows: [], total: 0, counts: {} }); setError(errorText(e, 'Could not load appointments.')); });
  }, [box, page]);
  useEffect(() => { load(); }, [load]);
  const setBox = (b) => { setPage(1); setParams({ box: b }, { replace: true }); };
  const setOpen = (id) => { const next = new URLSearchParams(params); if (id) next.set('open', id); else next.delete('open'); setParams(next, { replace: true }); };
  const counts = data?.counts || {};

  return (
    <Stack spacing={2.5}>
      <PageHero icon={BookIcon} title="Book Appointment" subtitle="Ask a colleague for a time, and answer people who want to see you — staff or visitors." art="calendar"
        actions={(
          <>
            <Button variant="outlined" startIcon={<CalendarIcon />} onClick={() => navigate('/doc-centre/calendar')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '14px' }}>My calendar</Button>
            <Button variant="outlined" startIcon={<QrIcon />} onClick={() => navigate('/doc-centre/availability')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '14px' }}>My booking link</Button>
            <ActionButton startIcon={<AddIcon />} onClick={() => setBooking(true)}>Book appointment</ActionButton>
          </>
        )} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} sm={6}><StatCard icon={InboxIcon} tone="warning" label="Waiting for my answer" value={counts.waiting ?? '—'} onClick={() => setBox('incoming')} /></Grid>
        <Grid item xs={12} sm={6}><StatCard icon={UpcomingIcon} tone="success" label="Confirmed, coming up" value={counts.upcoming ?? '—'} onClick={() => setBox('upcoming')} /></Grid>
      </Grid>
      <PillTabs value={box} onChange={setBox} tabs={Object.entries(BOXES).map(([key, label]) => ({ key, label, count: key === 'incoming' ? counts.waiting ?? null : key === 'upcoming' ? counts.upcoming ?? null : null }))} />
      <TableCard>
        {!data ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !data.rows.length ? (
          <DocumentEmpty icon={BookIcon} title="Nothing here">{box === 'incoming' ? 'When a colleague or a visitor asks for your time, the request appears here.' : 'Book an appointment to see someone at a time that suits them.'}</DocumentEmpty>
        ) : (
          <>
            <TableScroll>
              <Table size="small">
                <TableHead><TableRow><TableCell>When</TableCell><TableCell>About</TableCell><TableCell>{box === 'outgoing' ? 'Seeing' : 'With'}</TableCell><TableCell>How</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.rows.map((a) => {
                    const other = a.role === 'HOST' ? a.requester : a.host;
                    return (
                      <TableRow key={a.id} hover onClick={() => setOpen(a.id)} sx={{ cursor: 'pointer' }}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}><Typography fontWeight={800}>{when(a.start)}</Typography><Typography variant="caption" color="text.secondary">{a.number}</Typography></TableCell>
                        <TableCell sx={{ maxWidth: 300 }}><Typography noWrap fontWeight={700}>{a.subject}</Typography></TableCell>
                        <TableCell>
                          <Stack direction="row" spacing={0.75} alignItems="center">
                            <span>{other?.name}{other?.organisation ? ` (${other.organisation})` : ''}</span>
                            {a.external && <TonePill style={{ label: 'Visitor', color: 'info' }} />}
                          </Stack>
                        </TableCell>
                        <TableCell>{MODE_LABEL[a.mode]}</TableCell>
                        <TableCell><ApptStatusPill status={a.status} /></TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableScroll>
            <Paging page={page} total={data.total} pageSize={PAGE} onChange={setPage} noun="appointment" />
          </>
        )}
      </TableCard>
      <AppointmentPanel id={openId} onClose={() => setOpen(null)} onChanged={load} />
      <BookDialog open={booking} onClose={() => setBooking(false)} onDone={() => setBox('outgoing')} />
    </Stack>
  );
}

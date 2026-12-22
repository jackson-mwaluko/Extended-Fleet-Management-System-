/*
 * Book a room or resource: meeting rooms, boardrooms, training rooms,
 * equipment and pool vehicles of my company, with what each holds and offers.
 * ?kind=MEETING_ROOM narrows the list (the menu's "Meeting room booking").
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Box, Card, CardContent, Chip, CircularProgress, Grid, Stack, Typography } from '@mui/material';
import RoomIcon from '@mui/icons-material/MeetingRoomOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import PeopleIcon from '@mui/icons-material/GroupsOutlined';
import ListIcon from '@mui/icons-material/EventNoteOutlined';
import { api } from '../../api/client.js';
import { ActionButton, PageHero, PillTabs, SearchField, TonePill } from '../../components/design/index.jsx';
import { DocumentEmpty } from '../../components/docCentre/documentLayout.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { BookingDialog, KIND } from '../../components/docCentre/officeResources.jsx';

const GROUPS = { all: 'Everything', MEETING_ROOM: 'Meeting rooms', BOARDROOM: 'Boardrooms', TRAINING_ROOM: 'Training rooms', EQUIPMENT: 'Equipment', VEHICLE: 'Pool vehicles' };
const EQUIPMENT = ['PROJECTOR', 'PRESENTATION', 'EQUIPMENT', 'OTHER'];

export default function Resources() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') || 'all';
  const [q, setQ] = useState('');
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [booking, setBooking] = useState(null);

  const load = useCallback(() => {
    setRows(null);
    api.get('/doc-centre/resources', { params: { q: q || undefined }, _silent: true })
      .then((r) => setRows(r.data.data)).catch((e) => { setRows([]); setError(errorText(e, 'Could not load the resources.')); });
  }, [q]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);
  const shown = (rows || []).filter((r) => kind === 'all' || r.kind === kind || (kind === 'EQUIPMENT' && EQUIPMENT.includes(r.kind)));

  return (
    <Stack spacing={2.5}>
      <PageHero icon={RoomIcon} title="Book a room or resource" subtitle="Meeting rooms, boardrooms, training rooms, equipment and pool vehicles. See what is free and book it." art="calendar"
        actions={<ActionButton startIcon={<ListIcon />} onClick={() => navigate('/doc-centre/reservations')}>My reservations</ActionButton>} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} justifyContent="space-between">
        <PillTabs value={kind} onChange={(k) => setParams(k === 'all' ? {} : { kind: k }, { replace: true })} tabs={Object.entries(GROUPS).map(([key, label]) => ({ key, label }))} />
        <SearchField value={q} onChange={setQ} placeholder="Search by name or place" sx={{ minWidth: 240 }} />
      </Stack>
      {!rows ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !shown.length ? (
        <Card variant="outlined" sx={{ borderRadius: 4 }}><DocumentEmpty icon={RoomIcon} title="Nothing to book here">Your administrators add rooms, equipment and pool vehicles in Resource configuration.</DocumentEmpty></Card>
      ) : (
        <Grid container spacing={2}>
          {shown.map((r) => (
            <Grid item xs={12} sm={6} lg={4} key={r.id}>
              <Card variant="outlined" sx={{ borderRadius: 4, height: '100%', cursor: 'pointer', '&:hover': { borderColor: 'primary.main' } }} onClick={() => setBooking(r)}>
                <CardContent>
                  <Stack spacing={1}>
                    <Stack direction="row" justifyContent="space-between" spacing={1} alignItems="flex-start">
                      <Typography fontWeight={900} sx={{ overflowWrap: 'anywhere' }}>{r.name}</Typography>
                      <TonePill style={{ label: KIND[r.kind] || r.kind, color: r.kind === 'VEHICLE' ? 'warning' : 'info' }} />
                    </Stack>
                    {r.location && <Stack direction="row" spacing={0.5} alignItems="center"><PlaceIcon fontSize="small" color="action" /><Typography variant="body2" color="text.secondary">{r.location}</Typography></Stack>}
                    {r.capacity && <Stack direction="row" spacing={0.5} alignItems="center"><PeopleIcon fontSize="small" color="action" /><Typography variant="body2" color="text.secondary">{r.kind === 'VEHICLE' ? `${r.capacity} seats` : `Holds ${r.capacity}`}</Typography></Stack>}
                    {r.vehicle && <Typography variant="body2" color={r.vehicle.status === 'AVAILABLE' ? 'success.main' : 'warning.main'}>Fleet: {String(r.vehicle.status).toLowerCase().replace(/_/g, ' ')}</Typography>}
                    {!!r.facilities?.length && <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>{r.facilities.map((f) => <Chip key={f} size="small" label={f} variant="outlined" />)}</Stack>}
                    {r.blackouts?.[0] && <Typography variant="caption" color="error.main">Unavailable from {new Date(r.blackouts[0].startsAt).toLocaleDateString()}: {r.blackouts[0].reason}</Typography>}
                    <Typography variant="caption" color="text.secondary">{r.needsApproval ? `Needs approval${r.admin ? ` by ${r.admin.name}` : ''}` : 'Booked straight away'}</Typography>
                  </Stack>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}
      <BookingDialog resource={booking} open={!!booking} onClose={() => setBooking(null)} onDone={(b) => navigate(`/doc-centre/reservations?open=${b.id}`)} />
    </Stack>
  );
}

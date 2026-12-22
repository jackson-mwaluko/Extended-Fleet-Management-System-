/*
 * Resource configuration (E-Office administration): the company's rooms,
 * equipment and pool vehicles, who looks after each, opening hours, approval,
 * unavailable periods, and what is booked on each.
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Divider, IconButton, Stack, Table, TableBody, TableCell, TableHead, TableRow, Tooltip, Typography } from '@mui/material';
import SettingsIcon from '@mui/icons-material/TuneOutlined';
import AddIcon from '@mui/icons-material/AddRounded';
import DeleteIcon from '@mui/icons-material/DeleteOutlineRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { ActionButton, Facts, PageHero, SidePanel, TableCard, TableScroll, TonePill } from '../../components/design/index.jsx';
import { DocumentEmpty } from '../../components/docCentre/documentLayout.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { KIND, ReservationStatusPill, ResourceDialog, UnavailableDialog } from '../../components/docCentre/officeResources.jsx';
import { dayTime, stamp } from '../../components/docCentre/officeShared.jsx';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function ResourceSettings() {
  const { toast } = useToast();
  const [rows, setRows] = useState(null);
  const [options, setOptions] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [open, setOpen] = useState(null);
  const [bookings, setBookings] = useState(null);
  const [blocking, setBlocking] = useState(false);

  const load = useCallback(() => {
    api.get('/doc-centre/resources', { params: { all: 'true' }, _silent: true }).then((r) => setRows(r.data.data)).catch((e) => { setRows([]); setError(errorText(e, 'Could not load the resources.')); });
  }, []);
  useEffect(() => { load(); api.get('/doc-centre/resources/options', { _silent: true }).then((r) => setOptions(r.data.data)).catch(() => null); }, [load]);
  const current = open ? (rows || []).find((r) => r.id === open) : null;
  useEffect(() => {
    setBookings(null);
    if (!open) return;
    api.get('/doc-centre/reservations', { params: { box: 'resource', resourceId: open }, _silent: true }).then((r) => setBookings(r.data.data.rows)).catch(() => setBookings([]));
  }, [open]);
  const unblock = async (b) => {
    try { await api.delete(`/doc-centre/resources/${open}/unavailable/${b.id}`, { _silent: true }); toast.success('It can be booked again then'); load(); } catch (e) { setError(errorText(e, 'Could not change it.')); }
  };

  return (
    <Stack spacing={2.5}>
      <PageHero icon={SettingsIcon} title="Resource configuration" subtitle="Rooms, equipment and pool vehicles people can book: who looks after them, when they can be booked and when they are unavailable." art="calendar"
        actions={options?.canManage ? <ActionButton startIcon={<AddIcon />} onClick={() => setEditing('new')}>Add a resource</ActionButton> : null} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <TableCard>
        {!rows ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !rows.length ? (
          <DocumentEmpty icon={SettingsIcon} title="No resources yet">Add the company's meeting rooms, projectors and pool vehicles so staff can book them.</DocumentEmpty>
        ) : (
          <TableScroll>
            <Table size="small">
              <TableHead><TableRow><TableCell>Resource</TableCell><TableCell>Kind</TableCell><TableCell>Administrator</TableCell><TableCell>Approval</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} hover onClick={() => setOpen(r.id)} sx={{ cursor: 'pointer' }}>
                    <TableCell><Typography fontWeight={800}>{r.name}</Typography><Typography variant="caption" color="text.secondary">{r.location || '—'}{r.capacity ? ` · ${r.capacity} people` : ''}</Typography></TableCell>
                    <TableCell>{KIND[r.kind]}</TableCell>
                    <TableCell>{r.admin?.name || '—'}</TableCell>
                    <TableCell>{r.needsApproval ? 'Needed' : 'No'}</TableCell>
                    <TableCell><TonePill style={r.active ? { label: 'Bookable', color: 'success' } : { label: 'Switched off', color: 'secondary' }} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableScroll>
        )}
      </TableCard>

      <SidePanel open={!!current} onClose={() => setOpen(null)} title={current?.name || ''} width={560}
        actions={current?.can?.manage ? (
          <Stack direction="row" spacing={1}>
            <Button variant="contained" disableElevation onClick={() => setEditing(current)}>Change</Button>
            <Button color="warning" variant="outlined" onClick={() => setBlocking(true)}>Mark unavailable</Button>
          </Stack>
        ) : null}>
        {current && (
          <Stack spacing={2}>
            <Facts rows={[
              ['Kind', KIND[current.kind]], ['Location', current.location || '—'], ['Capacity', current.capacity || '—'],
              current.vehicle && ['Fleet vehicle', `${current.vehicle.registrationNumber} (${String(current.vehicle.status).toLowerCase().replace(/_/g, ' ')})`],
              ['Bookable', `${(current.openDays || []).map((d) => WEEKDAYS[d]).join(', ')}${current.kind === 'VEHICLE' ? '' : `, ${current.openFrom}–${current.openTo}`}`],
              ['Longest booking', `${current.maxHours} hours`], ['Administrator', current.admin?.name || '—'], ['Approval', current.needsApproval ? 'Needed' : 'Not needed'],
              ['Facilities', (current.facilities || []).join(', ') || '—'],
            ]} />
            <Divider />
            <Box>
              <Typography fontWeight={800} gutterBottom>Unavailable</Typography>
              {!current.blackouts?.length ? <Typography variant="body2" color="text.secondary">No unavailable periods coming up.</Typography> : current.blackouts.map((b) => (
                <Stack key={b.id} direction="row" alignItems="center" spacing={1}>
                  <Typography variant="body2" sx={{ flex: 1 }}>{stamp(b.startsAt)} – {stamp(b.endsAt)}: {b.reason}</Typography>
                  {current.can?.manage && <Tooltip title="Bookable again"><IconButton size="small" onClick={() => unblock(b)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>}
                </Stack>
              ))}
            </Box>
            <Divider />
            <Box>
              <Typography fontWeight={800} gutterBottom>Bookings (last week and next two months)</Typography>
              {!bookings ? <CircularProgress size={18} /> : !bookings.length ? <Typography variant="body2" color="text.secondary">Nothing booked.</Typography> : (
                <Stack spacing={0.75}>
                  {bookings.map((b) => (
                    <Stack key={b.id} direction="row" spacing={1} alignItems="center">
                      <Typography variant="body2" sx={{ flex: 1 }}>{dayTime(b.startsAt)} · {b.title} · {b.by?.name}</Typography>
                      <ReservationStatusPill status={b.status} />
                    </Stack>
                  ))}
                </Stack>
              )}
            </Box>
          </Stack>
        )}
      </SidePanel>
      <ResourceDialog open={!!editing} resource={editing === 'new' ? null : editing} options={options} onClose={() => setEditing(null)} onDone={(r) => { load(); setOpen(r.id); }} />
      <UnavailableDialog resource={current} open={blocking} onClose={() => setBlocking(false)} onDone={() => { load(); setOpen((x) => x); }} />
    </Stack>
  );
}

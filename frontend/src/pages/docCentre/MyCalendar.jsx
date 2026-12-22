/*
 * My Calendar: my appointments (confirmed and waiting), the due dates of tasks
 * given to me, and my own to-do reminders, month by month. Tap an entry to
 * open it.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Box, Button, Card, IconButton, LinearProgress, Stack, Typography, useMediaQuery } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import PrevIcon from '@mui/icons-material/ChevronLeftRounded';
import NextIcon from '@mui/icons-material/ChevronRightRounded';
import { api } from '../../api/client.js';
import { PageHero } from '../../components/design/index.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';

const KIND = {
  APPOINTMENT: { tone: 'primary', label: 'Appointment' },
  TASK: { tone: 'warning', label: 'Task due' },
  TODO: { tone: 'success', label: 'To-do' },
  RESERVATION: { tone: 'info', label: 'Booking' },
  MEETING: { tone: 'secondary', label: 'Meeting' },
};
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const time = (d) => new Date(d).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

export default function MyCalendar() {
  const theme = useTheme();
  const small = useMediaQuery(theme.breakpoints.down('md'));
  const navigate = useNavigate();
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [events, setEvents] = useState(null);
  const [error, setError] = useState('');

  const grid = useMemo(() => {
    const first = new Date(month);
    const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7)); // weeks start on Monday
    return Array.from({ length: 42 }, (_x, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  }, [month]);

  useEffect(() => {
    setEvents(null);
    api.get('/doc-centre/calendar', { params: { from: iso(grid[0]), to: iso(grid[41]) }, _silent: true })
      .then((r) => setEvents(r.data.data.events)).catch((e) => { setEvents([]); setError(errorText(e, 'Could not load your calendar.')); });
  }, [grid]);

  const byDay = useMemo(() => {
    const m = new Map();
    for (const e of events || []) { const k = iso(new Date(e.start)); if (!m.has(k)) m.set(k, []); m.get(k).push(e); }
    return m;
  }, [events]);
  const open = (e) => navigate(e.kind === 'APPOINTMENT' ? `/doc-centre/appointments?box=${e.appointment.status === 'PENDING' && e.appointment.role === 'HOST' ? 'incoming' : 'upcoming'}&open=${e.id}`
    : e.kind === 'TASK' ? `/doc-centre/tasks?open=${e.id}`
    : e.kind === 'RESERVATION' ? `/doc-centre/reservations?open=${e.id}`
    : e.kind === 'MEETING' ? `/doc-centre/meetings?open=${e.id}` : '/doc-centre/tasks?tab=own');
  const today = iso(new Date());
  const shift = (n) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));

  const chip = (e) => {
    if (!KIND[e.kind]) return null;
    const c = theme.palette[KIND[e.kind].tone].main;
    const faded = (e.kind === 'APPOINTMENT' && e.status !== 'ACCEPTED' && e.status !== 'COMPLETED') || (e.kind === 'RESERVATION' && e.status === 'PENDING');
    return (
      <Box key={`${e.kind}${e.id}`} role="button" tabIndex={0} onClick={() => open(e)} onKeyDown={(k) => { if (k.key === 'Enter') open(e); }}
        title={`${KIND[e.kind].label}: ${e.title}`}
        sx={{ px: 0.75, py: 0.25, borderRadius: '7px', fontSize: 12, fontWeight: 700, cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          bgcolor: alpha(c, faded ? 0.06 : 0.14), color: theme.palette.mode === 'dark' ? theme.palette[KIND[e.kind].tone].light : theme.palette[KIND[e.kind].tone].dark,
          border: faded ? `1px dashed ${alpha(c, 0.5)}` : '1px solid transparent' }}>
        {['APPOINTMENT', 'RESERVATION', 'MEETING'].includes(e.kind) ? `${time(e.start)} ` : ''}{e.title}
      </Box>
    );
  };

  return (
    <Stack spacing={2.5}>
      <PageHero icon={CalendarIcon} title="My Calendar" subtitle="Appointments, task due dates and your to-do reminders." art="calendar" compact
        actions={<Button variant="outlined" onClick={() => navigate('/doc-centre/appointments')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '14px' }}>Book appointment</Button>} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Card variant="outlined" sx={{ borderRadius: '20px', p: { xs: 1.5, md: 2 } }}>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
          <IconButton aria-label="Previous month" onClick={() => shift(-1)}><PrevIcon /></IconButton>
          <Typography sx={{ fontWeight: 900, fontSize: 19, minWidth: 170, textAlign: 'center' }}>{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</Typography>
          <IconButton aria-label="Next month" onClick={() => shift(1)}><NextIcon /></IconButton>
          <Button size="small" onClick={() => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); }}>Today</Button>
          <Box sx={{ flex: 1 }} />
          <Stack direction="row" spacing={1.5} sx={{ display: { xs: 'none', sm: 'flex' } }}>
            {Object.entries(KIND).map(([k, v]) => <Stack key={k} direction="row" spacing={0.5} alignItems="center"><Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: `${v.tone}.main` }} /><Typography variant="caption" fontWeight={700}>{v.label}</Typography></Stack>)}
          </Stack>
        </Stack>
        {!events && <LinearProgress sx={{ mb: 1 }} />}
        {small ? (
          <Stack spacing={1.5}>
            {grid.filter((d) => d.getMonth() === month.getMonth() && byDay.has(iso(d))).map((d) => (
              <Box key={iso(d)}>
                <Typography fontWeight={800} color={iso(d) === today ? 'primary.main' : 'text.primary'}>{d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })}</Typography>
                <Stack spacing={0.5} sx={{ mt: 0.5 }}>{byDay.get(iso(d)).map(chip)}</Stack>
              </Box>
            ))}
            {events && ![...byDay.keys()].some((k) => k.startsWith(iso(month).slice(0, 7))) && <Typography color="text.secondary">Nothing this month.</Typography>}
          </Stack>
        ) : (
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', border: 1, borderColor: 'divider', borderRadius: '14px', overflow: 'hidden' }}>
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <Box key={d} sx={{ p: 1, fontSize: 12, fontWeight: 800, color: 'text.secondary', textTransform: 'uppercase', bgcolor: 'action.hover' }}>{d}</Box>)}
            {grid.map((d) => {
              const k = iso(d);
              const list = byDay.get(k) || [];
              const inMonth = d.getMonth() === month.getMonth();
              return (
                <Box key={k} sx={{ minHeight: 112, p: 0.75, borderTop: 1, borderLeft: d.getDay() === 1 ? 0 : 1, borderColor: 'divider', bgcolor: inMonth ? 'background.paper' : 'action.hover', opacity: inMonth ? 1 : 0.6 }}>
                  <Typography sx={{ fontSize: 13, fontWeight: 800, mb: 0.5, width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', ...(k === today ? { bgcolor: 'primary.main', color: 'primary.contrastText' } : {}) }}>{d.getDate()}</Typography>
                  <Stack spacing={0.4}>{list.slice(0, 3).map(chip)}{list.length > 3 && <Typography variant="caption" color="text.secondary">+{list.length - 3} more</Typography>}</Stack>
                </Box>
              );
            })}
          </Box>
        )}
      </Card>
    </Stack>
  );
}

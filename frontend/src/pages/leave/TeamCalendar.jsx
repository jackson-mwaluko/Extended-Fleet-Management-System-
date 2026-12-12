/*
 * Team Leave Calendar: a month grid of who is off each day, with figure cards
 * for the month (people off, requests, days booked, the busiest day) counted
 * from the same calendar data.
 *
 * Every text size is a plain number from the shared TYPE scale, so the page
 * follows the person's Text size setting.
 */
import { useEffect, useState, useCallback } from 'react';
import { Box, Typography, IconButton, Stack, CircularProgress, Tooltip } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import RequestIcon from '@mui/icons-material/EventNoteOutlined';
import DaysIcon from '@mui/icons-material/BeachAccessOutlined';
import PeakIcon from '@mui/icons-material/TrendingUpRounded';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';
import {
  Foot, HR, HrPageHeader, HrPanel, Kpi, fit,
} from '../../components/hr/hrUi.jsx';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const ymd = (d) => d.toISOString().slice(0, 10);
const monthName = (d) => d.toLocaleString('default', { month: 'long', year: 'numeric' });

// ISO Monday-first grid for a month.
function monthGrid(year, month) {
  const first = new Date(Date.UTC(year, month, 1));
  const startWd = (first.getUTCDay() + 6) % 7; // 0 = Monday
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells = [];
  for (let i = 0; i < startWd; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(Date.UTC(year, month, d)));
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export default function TeamCalendar() {
  const { toast } = useToast();
  const [cursor, setCursor] = useState(() => { const n = new Date(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 1)); });
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  const year = cursor.getUTCFullYear();
  const month = cursor.getUTCMonth();

  const load = useCallback(async () => {
    setLoading(true);
    const from = new Date(Date.UTC(year, month, 1));
    const to = new Date(Date.UTC(year, month + 1, 0));
    try { setItems((await api.get('/leave/calendar', { params: { from: from.toISOString(), to: to.toISOString() } })).data.data || []); }
    catch { toast.error('Could not load calendar'); }
    finally { setLoading(false); }
  }, [year, month, toast]);
  useEffect(() => { load(); }, [load]);

  // Map each day-string → list of {name, color, status}.
  const byDay = {};
  for (const r of items) {
    const s = new Date(r.startDate); const e = new Date(r.endDate);
    const cur = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate()));
    const last = new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate()));
    while (cur <= last) {
      if (cur.getUTCMonth() === month && cur.getUTCFullYear() === year) {
        const key = ymd(cur);
        (byDay[key] = byDay[key] || []).push({ name: `${r.employee?.firstName} ${r.employee?.lastName}`, color: r.leaveType?.colorHex, status: r.status, type: r.leaveType?.name });
      }
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
  }

  const cells = monthGrid(year, month);
  const todayKey = ymd(new Date());
  const people = new Set(items.map((r) => r.employee?.id || `${r.employee?.firstName} ${r.employee?.lastName}`)).size;
  const booked = Object.values(byDay).reduce((n, list) => n + list.length, 0);
  const [peakKey, peakList] = Object.entries(byDay).sort((a, b) => b[1].length - a[1].length)[0] || [];
  const peakText = peakKey ? new Date(`${peakKey}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '—';

  return (
    <Box>
      <HrPageHeader icon={CalendarIcon} title="Team Leave Calendar" subtitle="Who is off, and when" />

      <Box sx={fit(220)}>
        <Kpi icon={PeopleIcon} color={HR.primary} label="People Off" value={loading ? '…' : people}><Foot>{monthName(cursor)}</Foot></Kpi>
        <Kpi icon={RequestIcon} color={HR.blue} label="Leave Requests" value={loading ? '…' : items.length}><Foot>Touching this month</Foot></Kpi>
        <Kpi icon={DaysIcon} color={HR.green} label="Person-Days Off" value={loading ? '…' : booked}><Foot>Calendar days in this month</Foot></Kpi>
        <Kpi icon={PeakIcon} color={HR.orange} label="Busiest Day" value={loading ? '…' : peakText}>
          <Foot>{peakList ? `${peakList.length} off that day` : 'No one off'}</Foot>
        </Kpi>
      </Box>

      <HrPanel sx={{ height: 'auto' }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
            <IconButton aria-label="Previous month" onClick={() => setCursor(new Date(Date.UTC(year, month - 1, 1)))} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '10px' }}><ChevronLeftIcon /></IconButton>
            <Typography component="h2" sx={{ fontSize: TYPE.section, fontWeight: 850 }}>{monthName(cursor)}</Typography>
            <IconButton aria-label="Next month" onClick={() => setCursor(new Date(Date.UTC(year, month + 1, 1)))} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '10px' }}><ChevronRightIcon /></IconButton>
          </Stack>

          {loading ? <Box sx={{ display: 'grid', placeItems: 'center', height: 300 }}><CircularProgress /></Box> : (
            <Box sx={{ overflowX: 'auto' }}>
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(84px, 1fr))', gap: 0.75, minWidth: 620 }}>
              {WEEKDAYS.map((w) => <Box key={w} sx={{ textAlign: 'center', fontSize: TYPE.tiny, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'text.secondary', py: 0.75, borderRadius: '8px', bgcolor: (t) => alpha(t.palette.primary.main, 0.06) }}>{w}</Box>)}
              {cells.map((d, i) => {
                const key = d ? ymd(d) : null;
                const entries = key ? (byDay[key] || []) : [];
                return (
                  <Box key={i} sx={{ minHeight: 92, border: '1px solid', borderColor: key === todayKey ? 'primary.main' : 'divider', borderRadius: '10px', p: 0.75, bgcolor: d ? (key === todayKey ? (t) => alpha(t.palette.primary.main, 0.05) : 'background.paper') : 'action.disabledBackground', opacity: d ? 1 : 0.4 }}>
                    {d && <Typography color={key === todayKey ? 'primary.main' : 'text.secondary'} sx={{ fontSize: TYPE.small, fontWeight: key === todayKey ? 850 : 650 }}>{d.getUTCDate()}</Typography>}
                    <Stack spacing={0.25} sx={{ mt: 0.25 }}>
                      {entries.slice(0, 3).map((en, idx) => (
                        <Tooltip key={idx} title={`${en.name} · ${en.type} · ${en.status}`}>
                          <Box component="span" sx={{ display: 'block', px: 0.75, py: 0.15, borderRadius: '6px', fontSize: TYPE.tiny, fontWeight: 750, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: en.color || HR.primary, bgcolor: alpha(en.color || HR.primary, 0.14) }}>{en.name.split(' ')[0]}</Box>
                        </Tooltip>
                      ))}
                      {entries.length > 3 && <Typography color="text.secondary" sx={{ fontSize: TYPE.tiny, fontWeight: 700 }}>+{entries.length - 3} more</Typography>}
                    </Stack>
                  </Box>
                );
              })}
            </Box>
            </Box>
          )}
      </HrPanel>
    </Box>
  );
}

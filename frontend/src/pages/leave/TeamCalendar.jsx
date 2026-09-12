import { useEffect, useState, useCallback } from 'react';
import { Box, Card, CardContent, Typography, IconButton, Stack, Chip, CircularProgress, Tooltip } from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { api } from '../../api/client.js';
import { PageHeader } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';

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

  return (
    <Box>
      <PageHeader title="Team Leave Calendar" subtitle="Who is off, and when" />
      <Card>
        <CardContent>
          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
            <IconButton onClick={() => setCursor(new Date(Date.UTC(year, month - 1, 1)))}><ChevronLeftIcon /></IconButton>
            <Typography variant="h6">{monthName(cursor)}</Typography>
            <IconButton onClick={() => setCursor(new Date(Date.UTC(year, month + 1, 1)))}><ChevronRightIcon /></IconButton>
          </Stack>

          {loading ? <Box sx={{ display: 'grid', placeItems: 'center', height: 300 }}><CircularProgress /></Box> : (
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 0.5 }}>
              {WEEKDAYS.map((w) => <Box key={w} sx={{ textAlign: 'center', fontSize: 12, fontWeight: 600, color: 'text.secondary', pb: 0.5 }}>{w}</Box>)}
              {cells.map((d, i) => {
                const key = d ? ymd(d) : null;
                const entries = key ? (byDay[key] || []) : [];
                return (
                  <Box key={i} sx={{ minHeight: 92, border: '1px solid', borderColor: 'divider', borderRadius: 1, p: 0.5, bgcolor: d ? (key === todayKey ? 'action.hover' : 'background.paper') : 'action.disabledBackground', opacity: d ? 1 : 0.4 }}>
                    {d && <Typography variant="caption" color="text.secondary">{d.getUTCDate()}</Typography>}
                    <Stack spacing={0.25} sx={{ mt: 0.25 }}>
                      {entries.slice(0, 3).map((en, idx) => (
                        <Tooltip key={idx} title={`${en.name} · ${en.type} · ${en.status}`}>
                          <Chip size="small" label={en.name.split(' ')[0]} sx={{ height: 18, fontSize: 10, bgcolor: en.color || 'primary.light', color: '#fff', '& .MuiChip-label': { px: 0.75 } }} />
                        </Tooltip>
                      ))}
                      {entries.length > 3 && <Typography variant="caption" color="text.secondary">+{entries.length - 3} more</Typography>}
                    </Stack>
                  </Box>
                );
              })}
            </Box>
          )}
        </CardContent>
      </Card>
    </Box>
  );
}

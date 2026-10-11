import { useEffect, useMemo, useState } from 'react';
import {
  Box, Grid, Card, CardContent, Typography, Skeleton, Chip, Stack, TextField, InputAdornment,
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Divider,
} from '@mui/material';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import PendingActionsIcon from '@mui/icons-material/PendingActionsOutlined';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import TimerIcon from '@mui/icons-material/TimerOutlined';
import QueryStatsIcon from '@mui/icons-material/QueryStatsOutlined';
import SearchIcon from '@mui/icons-material/Search';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { api } from '../../api/client.js';
import { Stat, StatusPill } from '../../components/dashboard/commandUi.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { pretty } from '../fleet/_shared.js';
import { WorkshopShell, WorkshopSection, WorkshopRegisterTable, workshopDialogTitleSx } from './_ui.jsx';

const dueColor = (s) => ({ OK: 'success', DUE_SOON: 'info', DUE: 'warning', OVERDUE: 'error' }[s] || 'default');
const money = (n) => (n == null ? '—' : Number(n).toLocaleString());
const hoursLabel = (h) => (h == null ? 'n/a' : h < 24 ? `${h} h` : `${Math.round(h / 24 * 10) / 10} d`);

export default function WorkshopAnalytics() {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [v360, setV360] = useState(null);
  const [vehicleSearch, setVehicleSearch] = useState('');

  useEffect(() => { api.get('/workshop/analytics').then((r) => setData(r.data?.data || null)).catch(() => setData(null)).finally(() => setLoading(false)); }, []);

  const open360 = async (vehicleId) => {
    try { const { data } = await api.get(`/workshop/vehicles/${vehicleId}/360`); setV360(data.data); }
    catch (e) { toast.error(e.response?.data?.message || 'Could not load vehicle'); }
  };

  const vehicleCosts = useMemo(() => {
    const rows = data?.vehicleCosts || [];
    const q = vehicleSearch.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((v) => [v.registrationNumber, v.make, v.model].some((x) => String(x || '').toLowerCase().includes(q)));
  }, [data, vehicleSearch]);

  if (loading) return (
    <WorkshopShell icon={QueryStatsIcon} title="Workshop Analytics" subtitle="Cost, downtime and repair performance.">
      <Grid container spacing={2}>{Array.from({ length: 4 }).map((_, i) => <Grid item xs={6} md={3} key={i}><Skeleton variant="rounded" height={130} sx={{ borderRadius: 3 }} /></Grid>)}</Grid>
    </WorkshopShell>
  );

  const k = data?.kpis || {};
  const openJobs = Number(k.openJobs || 0);

  return (
    <WorkshopShell
      title="Workshop analytics"
      subtitle="Cost and repair performance."
      status={<StatusPill label={openJobs ? 'Needs a look' : 'All clear'} tone={openJobs ? 'warning' : 'success'} pulse={openJobs > 0} />}
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 1.5 }}>
        <Stat icon={PendingActionsIcon} tone={openJobs ? 'warning' : 'info'} label="Open jobs" value={openJobs} />
        <Stat icon={BuildIcon} tone="info" label="Released" value={k.releasedJobs ?? 0} />
        <Stat icon={TimerIcon} tone="info" label="Mean repair time" value={hoursLabel(k.mttrHours)} />
        <Stat icon={PaidIcon} tone="info" label="Cost this month" value={money(k.costThisMonth)} />
      </Box>

      <Grid container spacing={2.5}>
        <Grid item xs={12} md={5}>
          <WorkshopSection title="Jobs by status">
            <CardContent sx={{ pt: 1.5 }}>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={(data?.byStatus || []).map((s) => ({ status: pretty(s.status), count: s.count }))}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                  <XAxis dataKey="status" fontSize={10} interval={0} angle={-25} textAnchor="end" height={70} /><YAxis allowDecimals={false} fontSize={12} /><Tooltip />
                  <Bar dataKey="count" fill="#2563eb" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </WorkshopSection>
        </Grid>
        <Grid item xs={12} md={7}>
          <WorkshopSection
            title="Cost by vehicle"
            dense
            action={
              <TextField
                size="small" placeholder="Search truck…" value={vehicleSearch} onChange={(e) => setVehicleSearch(e.target.value)}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
                sx={{ width: 190 }}
              />
            }
          >
            <WorkshopRegisterTable
              headers={['Vehicle', 'Jobs', 'Cost', 'Downtime']}
              rows={vehicleCosts.map((v) => ({ ...v, id: v.vehicleId }))}
              maxHeight={420}
              emptyMessage={vehicleSearch ? 'No truck matches this search.' : 'No trucks found for this company.'}
              renderRow={(v) => [
                <Box component="span" onClick={() => open360(v.vehicleId)} sx={{ cursor: 'pointer', fontWeight: 700, color: 'primary.main' }}>{v.registrationNumber}</Box>,
                v.jobs,
                <Typography fontWeight={v.cost ? 750 : 400} color={v.cost ? 'text.primary' : 'text.disabled'}>{money(v.cost)}</Typography>,
                v.downtimeDays ? `${v.downtimeDays} d` : '—',
              ]}
            />
          </WorkshopSection>
        </Grid>
      </Grid>

      <Dialog open={!!v360} onClose={() => setV360(null)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        {v360 && (<>
          <DialogTitle sx={workshopDialogTitleSx}>
            {v360.vehicle.registrationNumber}
            <Chip size="small" sx={{ ml: 1 }} label={pretty(v360.vehicle.status)} />
          </DialogTitle>
          <DialogContent dividers>
            <Grid container spacing={1} sx={{ mb: 1 }}>
              <Grid item xs={4}><Typography variant="caption" color="text.secondary">Total jobs</Typography><Typography fontWeight={700}>{v360.summary.totalJobs}</Typography></Grid>
              <Grid item xs={4}><Typography variant="caption" color="text.secondary">Open</Typography><Typography fontWeight={700}>{v360.summary.openJobs}</Typography></Grid>
              <Grid item xs={4}><Typography variant="caption" color="text.secondary">Total spend</Typography><Typography fontWeight={700}>{money(v360.summary.totalSpend)}</Typography></Grid>
            </Grid>
            <Divider sx={{ my: 1 }} />
            <Typography variant="caption" color="text.secondary" fontWeight={700}>Maintenance</Typography>
            {(v360.maintenance || []).map((p) => (
              <Stack key={p.id} direction="row" spacing={1} alignItems="center" sx={{ py: 0.25 }}>
                <Typography variant="body2" sx={{ flex: 1 }}>{p.taskName}</Typography>
                <Chip size="small" color={dueColor(p.due?.status)} label={pretty(p.due?.status || 'OK')} />
              </Stack>
            ))}
            {!(v360.maintenance || []).length && <Typography variant="caption" color="text.disabled" display="block">No maintenance plans.</Typography>}
            <Divider sx={{ my: 1 }} />
            <Typography variant="caption" color="text.secondary" fontWeight={700}>Recent job cards</Typography>
            {(v360.recentJobs || []).slice(0, 8).map((j) => (
              <Stack key={j.id} direction="row" spacing={1} alignItems="center" sx={{ py: 0.25 }}>
                <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>{j.jobNumber} · {j.description?.slice(0, 40)}</Typography>
                <Chip size="small" label={pretty(j.status)} />
              </Stack>
            ))}
            {!(v360.recentJobs || []).length && <Typography variant="caption" color="text.disabled" display="block">No job cards.</Typography>}
          </DialogContent>
          <DialogActions><Button onClick={() => setV360(null)}>Close</Button></DialogActions>
        </>)}
      </Dialog>
    </WorkshopShell>
  );
}

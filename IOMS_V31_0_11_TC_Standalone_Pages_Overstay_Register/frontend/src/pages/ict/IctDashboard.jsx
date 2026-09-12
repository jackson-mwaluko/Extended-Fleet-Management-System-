import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Grid, Card, CardContent, Typography, Box, Stack, Avatar, Skeleton, Chip, Button,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ConfirmationNumberIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import PlayCircleIcon from '@mui/icons-material/PlayCircleOutline';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import ReportProblemIcon from '@mui/icons-material/ReportProblemOutlined';
import DevicesIcon from '@mui/icons-material/DevicesOutlined';
import CardMembershipIcon from '@mui/icons-material/CardMembershipOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import InboxIcon from '@mui/icons-material/MoveToInboxOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import AlarmIcon from '@mui/icons-material/AlarmOutlined';
import ComputerIcon from '@mui/icons-material/ComputerOutlined';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
  PieChart, Pie, Cell,
} from 'recharts';
import { api } from '../../api/client.js';
import { SlaBadge } from '../../components/common/SlaBadge.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { IctShell, IctMiniCard, IctSectionLabel, IctChartPanel, useIctCharts, ictActionBtnSx, ictPanelSx } from './_ui.jsx';

const PIE_COLORS = ['#6366f1', '#0ea5e9', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#0891b2', '#65a30d'];
const pretty = (s) => String(s).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

export default function IctDashboard() {
  const charts = useIctCharts();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [recent, setRecent] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const [stats, rec] = await Promise.all([
          api.get('/dashboard/stats'),
          api.get('/dashboard/recent'),
        ]);
        setData(stats.data.data);
        setRecent(rec.data.data);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const c = data?.cards || {};
  const chartData = data?.charts || {};
  const recentRequests = data?.recentRequests || [];
  const atRiskTickets = data?.atRiskTickets || [];

  const issueCards = [
    { label: 'Open Issues', value: c.openTickets, icon: ConfirmationNumberIcon, color: 'info', alert: !!c.openTickets, onClick: () => navigate('/ict/issues?status=OPEN') },
    { label: 'In Progress', value: c.inProgressTickets, icon: PlayCircleIcon, color: 'warning', onClick: () => navigate('/ict/issues?status=IN_PROGRESS') },
    { label: 'Resolved Today', value: c.resolvedToday, icon: TaskAltIcon, color: 'success' },
    { label: 'SLA Breaches', value: c.slaBreached, icon: ReportProblemIcon, color: 'error', alert: !!c.slaBreached, onClick: () => navigate('/ict/issues') },
  ];

  const assetCards = [
    { label: 'Total Assets', value: c.totalAssets, icon: DevicesIcon, color: 'primary', onClick: () => navigate('/assets') },
    { label: 'Expiring Licenses', value: c.expiringSubs, icon: CardMembershipIcon, color: 'warning', alert: !!c.expiringSubs, onClick: () => navigate('/subscriptions') },
    { label: 'Overdue Maintenance', value: c.overdueMaintenance, icon: BuildIcon, color: 'error', alert: !!c.overdueMaintenance, onClick: () => navigate('/maintenance') },
    { label: 'Low Stock', value: c.lowStock, icon: Inventory2Icon, color: 'secondary', alert: !!c.lowStock, onClick: () => navigate('/inventory') },
    { label: 'Pending Requests', value: c.pendingRequests, icon: InboxIcon, color: 'info', alert: !!c.pendingRequests, onClick: () => navigate('/requests') },
  ];

  const priorityData = (chartData.ticketsByPriority || []).map((d) => ({ ...d, name: pretty(d.name) }));

  if (loading) {
    return (
      <IctShell icon={ComputerIcon} title="ICT Dashboard">
        <Grid container spacing={1.25}>{Array.from({ length: 8 }).map((_, i) => <Grid item xs={6} md={3} key={i}><Skeleton variant="rounded" height={72} sx={{ borderRadius: 2 }} /></Grid>)}</Grid>
      </IctShell>
    );
  }

  return (
    <IctShell
      icon={ComputerIcon}
      title="ICT Dashboard"
      action={(
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
          <Button size="small" variant="outlined" onClick={() => navigate('/ict/issues')} sx={ictActionBtnSx}>Issue Queue</Button>
          <Button size="small" variant="contained" disableElevation onClick={() => navigate('/report')} sx={ictActionBtnSx}>Report Issue</Button>
        </Stack>
      )}
    >
      <Chip size="small" label={`Welcome, ${user?.firstName || 'there'}`} sx={{ mb: 1.25, fontWeight: 700, borderRadius: '4px', bgcolor: (t) => alpha(t.palette.primary.main, 0.08), color: 'primary.main' }} />

      <IctSectionLabel>Issues</IctSectionLabel>
      <Grid container spacing={1.25} sx={{ mb: 0.5 }}>
        {issueCards.map((card) => <Grid item xs={6} sm={3} key={card.label}><IctMiniCard {...card} /></Grid>)}
      </Grid>

      <IctSectionLabel>Assets & inventory</IctSectionLabel>
      <Grid container spacing={1.25} sx={{ mb: 0.5 }}>
        {assetCards.map((card) => (
          <Grid item xs={6} sm={4} md={3} key={card.label}>
            <IctMiniCard {...card} />
          </Grid>
        ))}
      </Grid>

      {(recentRequests.length > 0 || atRiskTickets.length > 0) && (
        <Grid container spacing={1.5} sx={{ mt: 0.5, mb: 0.5 }}>
          {recentRequests.length > 0 && (
            <Grid item xs={12} md={6}>
              <Box sx={{ ...ictPanelSx, borderColor: (t) => alpha(t.palette.warning.main, 0.35) }}>
                <Box sx={{ px: 1.75, py: 1.1, borderBottom: 1, borderColor: 'divider', bgcolor: (t) => alpha(t.palette.warning.main, 0.06) }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography variant="subtitle2" fontWeight={850}>Pending asset requests</Typography>
                      <Chip size="small" label={c.pendingRequests} sx={{ fontWeight: 800, borderRadius: '4px', height: 20 }} />
                    </Stack>
                    <Button size="small" endIcon={<ArrowForwardIcon sx={{ fontSize: 16 }} />} onClick={() => navigate('/requests')} sx={ictActionBtnSx}>Review</Button>
                  </Stack>
                </Box>
                <Stack spacing={0.5} sx={{ p: 1.25 }}>
                  {recentRequests.slice(0, 4).map((r) => (
                    <Stack key={r.id} direction="row" spacing={1} alignItems="center" onClick={() => navigate('/requests')} sx={{ p: 0.85, borderRadius: 1, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}>
                      <Avatar sx={{ width: 30, height: 30, fontSize: 12, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}><DevicesIcon sx={{ fontSize: 16 }} /></Avatar>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={700} sx={{ fontSize: 12.5, lineHeight: 1.4, wordBreak: 'break-word' }}>{r.asset?.name || 'Asset'}</Typography>
                        <Typography variant="caption" color="text.secondary">{r.requester ? `${r.requester.firstName} ${r.requester.lastName}` : ''}</Typography>
                      </Box>
                    </Stack>
                  ))}
                </Stack>
              </Box>
            </Grid>
          )}
          {atRiskTickets.length > 0 && (
            <Grid item xs={12} md={6}>
              <Box sx={{ ...ictPanelSx, borderColor: (t) => alpha(t.palette.error.main, 0.35) }}>
                <Box sx={{ px: 1.75, py: 1.1, borderBottom: 1, borderColor: 'divider', bgcolor: (t) => alpha(t.palette.error.main, 0.06) }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography variant="subtitle2" fontWeight={850}>Nearing SLA breach</Typography>
                      <Chip size="small" label={atRiskTickets.length} color="error" sx={{ fontWeight: 800, borderRadius: '4px', height: 20 }} />
                    </Stack>
                    <Button size="small" endIcon={<ArrowForwardIcon sx={{ fontSize: 16 }} />} onClick={() => navigate('/ict/issues')} sx={ictActionBtnSx}>View queue</Button>
                  </Stack>
                </Box>
                <Stack spacing={0.5} sx={{ p: 1.25 }}>
                  {atRiskTickets.slice(0, 4).map((t) => (
                    <Stack key={t.id} direction="row" spacing={1} alignItems="center" onClick={() => navigate(`/ict/issues/${t.id}`)} sx={{ p: 0.85, borderRadius: 1, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}>
                      <Avatar sx={{ width: 30, height: 30, color: 'error.main', bgcolor: (t) => alpha(t.palette.error.main, 0.12) }}><AlarmIcon sx={{ fontSize: 16 }} /></Avatar>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={700} sx={{ fontSize: 12.5, lineHeight: 1.4, wordBreak: 'break-word' }}>{t.subject}</Typography>
                        <Typography variant="caption" color="text.secondary">{t.ticketNo}{t.assignee ? ` · ${t.assignee.firstName} ${t.assignee.lastName}` : ' · Unassigned'}</Typography>
                      </Box>
                      <SlaBadge resolutionDueAt={t.resolutionDueAt} slaBreached={t.slaBreached} status="OPEN" />
                    </Stack>
                  ))}
                </Stack>
              </Box>
            </Grid>
          )}
        </Grid>
      )}

      <Grid container spacing={1.5} sx={{ mt: 0.5 }}>
        <Grid item xs={12} md={7}>
          <IctChartPanel title="Issues by category" height={280}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={(chartData.ticketsByCategory || []).map((d) => ({ ...d, name: pretty(d.name) }))} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={charts.gridStroke} vertical={false} />
                <XAxis dataKey="name" tick={charts.tick} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={charts.tick} tickLine={false} axisLine={false} width={32} />
                <Tooltip contentStyle={charts.tooltipStyle} cursor={{ fill: alpha(charts.barFill, 0.08) }} />
                <Bar dataKey="value" fill={charts.primary} radius={[4, 4, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>
          </IctChartPanel>
        </Grid>

        <Grid item xs={12} md={5}>
          <IctChartPanel title="Issues by priority" height={280}>
            {priorityData.length ? (
              <Grid container alignItems="center" sx={{ height: '100%' }}>
                <Grid item xs={7}>
                  <Box sx={{ height: 220 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={priorityData} dataKey="value" nameKey="name" innerRadius={48} outerRadius={76} paddingAngle={3} stroke="none">
                          {priorityData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                        </Pie>
                        <Tooltip contentStyle={charts.tooltipStyle} />
                      </PieChart>
                    </ResponsiveContainer>
                  </Box>
                </Grid>
                <Grid item xs={5}>
                  <Stack spacing={0.5}>
                    {priorityData.map((x, i) => (
                      <Stack key={x.name} direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 0.75, py: 0.5, borderRadius: 1, bgcolor: (t) => alpha(PIE_COLORS[i % PIE_COLORS.length], t.palette.mode === 'light' ? 0.1 : 0.18) }}>
                        <Stack direction="row" spacing={0.5} alignItems="center" sx={{ minWidth: 0 }}>
                          <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: PIE_COLORS[i % PIE_COLORS.length], flexShrink: 0 }} />
                          <Typography variant="caption" sx={{ fontSize: 11.5 }}>{x.name}</Typography>
                        </Stack>
                        <Typography variant="caption" fontWeight={800}>{x.value}</Typography>
                      </Stack>
                    ))}
                  </Stack>
                </Grid>
              </Grid>
            ) : (
              <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>No priority data yet.</Typography>
            )}
          </IctChartPanel>
        </Grid>

        <Grid item xs={12} md={7}>
          <IctChartPanel title="Assets by type" height={260}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart layout="vertical" data={(chartData.assetsByType || []).map((d) => ({ ...d, name: pretty(d.name) }))} margin={{ top: 4, right: 8, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={charts.gridStroke} horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={charts.tick} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="name" width={100} tick={charts.tick} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={charts.tooltipStyle} />
                <Bar dataKey="value" fill={charts.warning} radius={[0, 4, 4, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </IctChartPanel>
        </Grid>

        <Grid item xs={12} md={5}>
          <IctChartPanel title="Recent activity" action={<Button size="small" onClick={() => navigate('/activity')} sx={ictActionBtnSx}>All</Button>} height={260}>
            <Stack spacing={0.5}>
              {!recent.length && <Typography variant="body2" color="text.secondary">No activity yet.</Typography>}
              {recent.slice(0, 6).map((log) => (
                <Stack key={log.id} direction="row" spacing={1} alignItems="center" sx={{ p: 0.75, borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } }}>
                  <Avatar sx={{ width: 28, height: 28, fontSize: 11, fontWeight: 800, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }}>{log.user?.firstName?.[0] || 'S'}</Avatar>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={600} sx={{ fontSize: 12, lineHeight: 1.4, wordBreak: 'break-word' }}>{log.entity}{log.user ? ` · ${log.user.firstName} ${log.user.lastName}` : ''}</Typography>
                    <Typography variant="caption" color="text.secondary">{new Date(log.createdAt).toLocaleString()}</Typography>
                  </Box>
                  <Chip size="small" label={log.action} variant="outlined" sx={{ borderRadius: '4px', height: 22, fontSize: 10.5 }} />
                </Stack>
              ))}
            </Stack>
          </IctChartPanel>
        </Grid>
      </Grid>
    </IctShell>
  );
}

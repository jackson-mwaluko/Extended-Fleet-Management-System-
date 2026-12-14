/*
 * ICT Dashboard: ICT operations at a glance, from both kinds of ICT issue (the
 * legacy tickets and the unified issues, SR-…), as the issue queue lists them.
 *   banner        ICT Operations, with Raise IT request and the issue queue
 *   key figures   open issues, resolved this month, assets, active users, licences
 *   tickets       opened and resolved per day (7, 30 or 90 days)
 *   by category   Hardware, Software, Network, Access & accounts, Other
 *   asset status  laptops, desktops, printers, mobiles, network devices
 *   recent        the latest issues, and quick actions
 * API: GET /dashboard/ict?days= (backend services/ict/dashboard.service.js).
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, ButtonBase, Button, Chip, LinearProgress, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import ComputerIcon from '@mui/icons-material/DesktopWindowsOutlined';
import TicketIcon from '@mui/icons-material/ConfirmationNumberOutlined';
import TaskAltIcon from '@mui/icons-material/TaskAltOutlined';
import DevicesIcon from '@mui/icons-material/DevicesOtherOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import ShowChartIcon from '@mui/icons-material/ShowChartRounded';
import DonutIcon from '@mui/icons-material/DonutLargeOutlined';
import LaptopIcon from '@mui/icons-material/LaptopMacOutlined';
import DesktopIcon from '@mui/icons-material/DesktopMacOutlined';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import PhoneIcon from '@mui/icons-material/PhoneIphoneOutlined';
import RouterIcon from '@mui/icons-material/RouterOutlined';
import MemoryIcon from '@mui/icons-material/MemoryOutlined';
import BoltIcon from '@mui/icons-material/BoltOutlined';
import AddIcon from '@mui/icons-material/AddRounded';
import ArrowIcon from '@mui/icons-material/ArrowForwardRounded';
import PersonAddIcon from '@mui/icons-material/PersonAddAltOutlined';
import AddToQueueIcon from '@mui/icons-material/AddToQueueOutlined';
import KeyIcon from '@mui/icons-material/VpnKeyOutlined';
import ShieldIcon from '@mui/icons-material/ShieldOutlined';
import BarChartIcon from '@mui/icons-material/BarChartRounded';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useApiData } from '../../api/useApiData.js';
import { usePermissions } from '../../utils/permissions.js';
import { Delta, SERIES, Stat, StoresCard, useTextScale } from '../workshop/StoresDashboard.jsx';
import { IctBanner } from './_ui.jsx';
import { TYPE } from '../../theme/typeScale.js';

const fmt = (v) => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 0 });
const dayLabel = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
const when = (d) => (d ? new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export const PRIORITY = { CRITICAL: ['Critical', 'error'], HIGH: ['High', 'error'], MEDIUM: ['Medium', 'warning'], LOW: ['Low', 'default'] };
export const STATUS = { OPEN: ['Open', 'info'], IN_PROGRESS: ['In progress', 'primary'], RESOLVED: ['Resolved', 'success'], CLOSED: ['Closed', 'default'] };
const ASSET_ICON = { LAPTOP: LaptopIcon, DESKTOP: DesktopIcon, PRINTER: PrintIcon, MOBILE: PhoneIcon, NETWORK: RouterIcon, OTHER: MemoryIcon };
// Categorical slots from the validated palette, in fixed order per category.
const CATEGORY_SLOT = { HARDWARE: 5, SOFTWARE: 0, NETWORK: 2, ACCESS: 3, OTHER: 4 };
const ASSET_SLOT = { LAPTOP: 2, DESKTOP: 0, PRINTER: 1, MOBILE: 5, NETWORK: 3, OTHER: 4 };

/** Each half of the trend's tick labels (pure): about six labels whatever the range. */
export const tickEvery = (n) => Math.max(1, Math.ceil(n / 6));

function TicketsOverview({ data, days, setDays, palette }) {
  const theme = useTheme();
  const ts = useTextScale();
  const opened = palette[5];
  const resolved = palette[2];
  const rows = data?.trend || [];
  const tick = { fontSize: TYPE.small * ts, fill: theme.palette.text.secondary };
  return (
    <StoresCard icon={ShowChartIcon} title="Tickets overview" hint="Issues opened and resolved each day"
      action={(
        <TextField select size="small" value={days} onChange={(e) => setDays(Number(e.target.value))} inputProps={{ 'aria-label': 'Period' }}
          sx={{ minWidth: 150, '& .MuiInputBase-input': { fontSize: TYPE.body }, '& .MuiOutlinedInput-root': { borderRadius: '10px' } }}>
          {[[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days']].map(([v, l]) => <MenuItem key={v} value={v} sx={{ fontSize: TYPE.body }}>{l}</MenuItem>)}
        </TextField>
      )}>
      <Box sx={{ height: 240 }} role="img" aria-label={`Issues opened and resolved over the last ${days} days`}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={rows} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
            <defs>
              <linearGradient id="ictOpened" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={opened} stopOpacity={0.28} /><stop offset="100%" stopColor={opened} stopOpacity={0.02} /></linearGradient>
              <linearGradient id="ictResolved" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={resolved} stopOpacity={0.22} /><stop offset="100%" stopColor={resolved} stopOpacity={0.02} /></linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
            <XAxis dataKey="day" tickFormatter={dayLabel} interval={tickEvery(rows.length) - 1} tick={tick} tickLine={false} axisLine={false} />
            <YAxis allowDecimals={false} tick={tick} tickLine={false} axisLine={false} width={36} />
            <Tooltip labelFormatter={dayLabel} contentStyle={{ borderRadius: 10, fontSize: TYPE.small * ts }} />
            <Area type="monotone" dataKey="opened" name="Opened" stroke={opened} strokeWidth={2} fill="url(#ictOpened)" dot={rows.length <= 31 ? { r: 3, strokeWidth: 2, fill: theme.palette.background.paper } : false} activeDot={{ r: 5 }} />
            <Area type="monotone" dataKey="resolved" name="Resolved" stroke={resolved} strokeWidth={2} fill="url(#ictResolved)" dot={rows.length <= 31 ? { r: 3, strokeWidth: 2, fill: theme.palette.background.paper } : false} activeDot={{ r: 5 }} />
          </AreaChart>
        </ResponsiveContainer>
      </Box>
      <Stack direction="row" spacing={2.5} justifyContent="center" sx={{ mt: 1 }}>
        {[['Opened', opened], ['Resolved', resolved]].map(([l, c]) => (
          <Stack key={l} direction="row" spacing={0.75} alignItems="center">
            <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: c }} />
            <Typography sx={{ fontSize: TYPE.small }}>{`${l} · ${fmt(rows.reduce((t, r) => t + (l === 'Opened' ? r.opened : r.resolved), 0))}`}</Typography>
          </Stack>
        ))}
      </Stack>
    </StoresCard>
  );
}

function ByCategory({ data, palette }) {
  const theme = useTheme();
  const rows = data?.byCategory || [];
  const total = rows.reduce((t, r) => t + r.value, 0);
  return (
    <StoresCard icon={DonutIcon} title="Tickets by category" hint={`Raised in the last ${data?.range || 30} days`}>
      {!total ? <Typography sx={{ fontSize: TYPE.body, py: 6, textAlign: 'center' }} color="text.secondary">No issues raised in this period.</Typography> : (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
          <Box sx={{ position: 'relative', width: 190, height: 190, flexShrink: 0 }} role="img" aria-label={rows.map((r) => `${r.label} ${r.sharePct}%`).join(', ')}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={rows} dataKey="value" nameKey="label" innerRadius={62} outerRadius={90} paddingAngle={2} stroke={theme.palette.background.paper} strokeWidth={2}>
                  {rows.map((r) => <Cell key={r.key} fill={palette[CATEGORY_SLOT[r.key] ?? 4]} />)}
                </Pie>
                <Tooltip contentStyle={{ borderRadius: 10, fontSize: TYPE.small }} />
              </PieChart>
            </ResponsiveContainer>
            <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>
              <Box sx={{ textAlign: 'center' }}>
                <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, lineHeight: 1 }}>{fmt(total)}</Typography>
                <Typography sx={{ fontSize: TYPE.small }} color="text.secondary">Total tickets</Typography>
              </Box>
            </Box>
          </Box>
          <Stack spacing={1} sx={{ flex: 1, width: '100%' }}>
            {rows.map((r) => (
              <Stack key={r.key} direction="row" spacing={1} alignItems="center">
                <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: palette[CATEGORY_SLOT[r.key] ?? 4], flexShrink: 0 }} />
                <Typography sx={{ fontSize: TYPE.body, flex: 1 }}>{r.label}</Typography>
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 800 }}>{`${r.sharePct}%`}</Typography>
              </Stack>
            ))}
          </Stack>
        </Stack>
      )}
    </StoresCard>
  );
}

function AssetStatus({ data, palette, onOpen }) {
  const rows = data?.assetStatus || [];
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <StoresCard icon={DevicesIcon} title="Asset status" hint={`${fmt(data?.cards?.totalAssets)} assets · ${fmt(data?.cards?.assignedAssets)} assigned`}>
      <Stack spacing={1.25}>
        {rows.map((r) => {
          const Icon = ASSET_ICON[r.key] || MemoryIcon;
          const c = palette[ASSET_SLOT[r.key] ?? 4];
          return (
            <ButtonBase key={r.key} onClick={() => onOpen(r)} aria-label={`${r.label}: ${r.value}`} sx={{ borderRadius: '10px', p: 0.5, justifyContent: 'stretch', textAlign: 'left' }}>
              <Stack direction="row" spacing={1.25} alignItems="center" sx={{ width: '100%' }}>
                <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: alpha(c, 0.12), color: c, flexShrink: 0 }}><Icon fontSize="small" /></Box>
                <Typography sx={{ fontSize: TYPE.body, width: 130, flexShrink: 0 }} noWrap>{r.label}</Typography>
                <LinearProgress variant="determinate" value={(r.value / max) * 100} sx={{ flex: 1, height: 8, borderRadius: 4, bgcolor: alpha(c, 0.12), '& .MuiLinearProgress-bar': { bgcolor: c, borderRadius: 4 } }} />
                <Typography sx={{ fontSize: TYPE.section, fontWeight: 900, width: 44, textAlign: 'right' }}>{fmt(r.value)}</Typography>
              </Stack>
            </ButtonBase>
          );
        })}
      </Stack>
    </StoresCard>
  );
}

function RecentTickets({ data, onOpen, onAll }) {
  const rows = data?.recent || [];
  const head = { fontSize: TYPE.small, fontWeight: 800, color: 'text.secondary', textAlign: 'left', px: 1, py: 0.9 };
  return (
    <StoresCard icon={TicketIcon} title="Recent tickets" action={<Button size="small" endIcon={<ArrowIcon />} onClick={onAll} sx={{ textTransform: 'none', fontWeight: 800, fontSize: TYPE.body }}>View all</Button>}>
      {!rows.length ? <Typography sx={{ fontSize: TYPE.body, py: 4, textAlign: 'center' }} color="text.secondary">No ICT issues yet.</Typography> : (
        <Box sx={{ overflowX: 'auto' }}>
          <Box component="table" sx={{ width: '100%', minWidth: 640, borderCollapse: 'collapse', '& td': { fontSize: TYPE.body, px: 1, py: 1, borderTop: 1, borderColor: 'divider' } }}>
            <thead><tr>{['#', 'Subject', 'Requested by', 'Priority', 'Status', 'Created'].map((h) => <Box component="th" key={h} sx={head}>{h}</Box>)}</tr></thead>
            <tbody>
              {rows.map((r) => {
                const [pl, pt] = PRIORITY[r.priority] || [r.priority, 'default'];
                const [sl, st] = STATUS[r.status] || [r.status, 'default'];
                return (
                  <Box component="tr" key={r.id} onClick={() => onOpen(r)} sx={{ cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}>
                    <td style={{ whiteSpace: 'nowrap', fontWeight: 700 }}>{r.number}</td>
                    <td><Typography sx={{ fontSize: TYPE.body, maxWidth: 260 }} noWrap>{r.subject || '—'}</Typography></td>
                    <td>{r.requestedBy || '—'}</td>
                    <td><Chip size="small" color={pt} variant="outlined" label={pl} sx={{ fontWeight: 800, fontSize: TYPE.tiny }} /></td>
                    <td><Chip size="small" color={st} label={sl} sx={{ fontWeight: 800, fontSize: TYPE.tiny }} /></td>
                    <td style={{ whiteSpace: 'nowrap' }}>{when(r.createdAt)}</td>
                  </Box>
                );
              })}
            </tbody>
          </Box>
        </Box>
      )}
    </StoresCard>
  );
}

function QuickActions({ actions, palette }) {
  return (
    <StoresCard icon={BoltIcon} title="Quick actions">
      <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)' } }}>
        {actions.map((a, i) => {
          const c = palette[a.slot ?? i % palette.length];
          return (
            <ButtonBase key={a.label} onClick={a.onClick} sx={{ borderRadius: '16px', p: 1.75, minHeight: 104, flexDirection: 'column', gap: 1, bgcolor: alpha(c, 0.08), border: 1, borderColor: alpha(c, 0.18), color: 'text.primary', transition: 'box-shadow 150ms', '&:hover': { boxShadow: `0 6px 18px ${alpha(c, 0.2)}` } }}>
              <a.icon sx={{ color: c, fontSize: 30 }} />
              <Typography sx={{ fontSize: TYPE.body, fontWeight: 800, textAlign: 'center', lineHeight: 1.25 }}>{a.label}</Typography>
            </ButtonBase>
          );
        })}
      </Box>
    </StoresCard>
  );
}

export default function IctDashboard() {
  const navigate = useNavigate();
  const theme = useTheme();
  const { can } = usePermissions();
  const palette = SERIES[theme.palette.mode] || SERIES.light;
  const [days, setDays] = useState(30);
  const res = useApiData('/dashboard/ict', { params: { days } });
  const d = res.data;
  const c = d?.cards || {};

  const actions = useMemo(() => [
    { label: 'Raise IT request', icon: AddToQueueIcon, slot: 5, onClick: () => navigate('/report?serviceArea=ICT') },
    can('access.user.manage') && { label: 'Create user account', icon: PersonAddIcon, slot: 0, onClick: () => navigate('/users?new=1') },
    can('ict.asset.manage') && { label: 'Register new asset', icon: DevicesIcon, slot: 2, onClick: () => navigate('/assets?new=1') },
    can('ict.dashboard.view') && { label: 'Manage licences', icon: KeyIcon, slot: 3, onClick: () => navigate('/subscriptions') },
    can('access.user.view') && { label: 'Security & access', icon: ShieldIcon, slot: 4, onClick: () => navigate('/users') },
    can('ict.dashboard.view') && { label: 'View ICT reports', icon: BarChartIcon, slot: 1, onClick: () => navigate('/reports') },
  ].filter(Boolean), [can, navigate]);

  return (
    <Box sx={{ display: 'grid', gap: 1.5 }}>
      <IctBanner icon={ComputerIcon} title="ICT Operations" subtitle="Support · Infrastructure · Assets · Security · Innovation"
        actions={(
          <Stack direction="row" spacing={1}>
            <Button variant="contained" disableElevation startIcon={<AddIcon />} onClick={() => navigate('/report?serviceArea=ICT')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px', fontSize: TYPE.body }}>New request</Button>
            <Button variant="outlined" onClick={() => navigate('/ict/issues')} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '12px', fontSize: TYPE.body }}>Issue queue</Button>
          </Stack>
        )} />
      {res.error && <Alert severity="error">{res.error}</Alert>}
      {res.loading && !d && <LinearProgress />}
      {(c.slaBreached > 0 || c.expiringLicences > 0) && (
        <Alert severity="warning" icon={<WarningIcon />} sx={{ borderRadius: '14px', '& .MuiAlert-message': { fontSize: TYPE.body } }}
          action={<Button size="small" onClick={() => navigate(c.slaBreached ? '/ict/issues' : '/subscriptions')} sx={{ textTransform: 'none', fontWeight: 800 }}>Open</Button>}>
          {[c.slaBreached > 0 && `${c.slaBreached} issue${c.slaBreached === 1 ? '' : 's'} past the SLA`, c.expiringLicences > 0 && `${c.expiringLicences} licence${c.expiringLicences === 1 ? '' : 's'} expiring`].filter(Boolean).join(' · ')}
        </Alert>
      )}

      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(3, 1fr)', lg: 'repeat(5, 1fr)' } }}>
        <Stat icon={TicketIcon} tone="error" label="Open tickets" value={fmt(c.openIssues)} onClick={() => navigate('/ict/issues')}
          foot={<Delta value={c.raisedChangePct} suffix={`${fmt(c.raised)} raised · ${d?.range || days} days`} />} />
        <Stat icon={TaskAltIcon} tone="success" label="Resolved (this month)" value={fmt(c.resolvedThisMonth)} foot={<Delta value={c.resolvedChangePct} suffix="vs last month" />} />
        <Stat icon={DevicesIcon} tone="primary" label="Total assets" value={fmt(c.totalAssets)} onClick={() => navigate('/assets')}
          foot={<Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{`${fmt(c.assignedAssets)} assigned`}</Typography>} />
        <Stat icon={PeopleIcon} tone="warning" label="Active users" value={fmt(c.activeUsers)} onClick={can('access.user.view') ? () => navigate('/users') : undefined} />
        <Stat icon={LayersIcon} tone="info" label="Active licences" value={fmt(c.activeLicences)} onClick={() => navigate('/subscriptions')}
          foot={<Typography sx={{ fontSize: TYPE.small }} color="text.secondary">{c.licenceSeats ? `${fmt(c.licenceSeats)} seats` : ' '}</Typography>} />
      </Box>

      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', lg: '1.35fr 1fr 1fr' } }}>
        <TicketsOverview data={d} days={days} setDays={setDays} palette={palette} />
        <ByCategory data={d} palette={palette} />
        <AssetStatus data={d} palette={palette} onOpen={(r) => navigate(`/assets?type=${r.types?.[0] || ''}`)} />
      </Box>

      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', lg: '1.6fr 1fr' } }}>
        <RecentTickets data={d} onOpen={(r) => navigate(r.link)} onAll={() => navigate('/ict/issues')} />
        <QuickActions actions={actions} palette={palette} />
      </Box>
    </Box>
  );
}

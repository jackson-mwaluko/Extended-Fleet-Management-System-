/*
 * Super Admin dashboard — the platform at a glance.
 *
 * Every other dashboard looks at one company. This one looks at the whole
 * installation: how much fleet it carries, how many journeys are live, who is
 * using it and what they have been doing. It reads /dashboard/super-admin,
 * which counts across all companies and is restricted to SUPER_ADMIN.
 *
 * Three things the platform does not record yet — truck positions, storage
 * quota and month-by-month history — hold their place as "Coming soon"
 * panels rather than showing figures nobody can stand behind.
 */
import { useNavigate } from 'react-router-dom';
import { Box, Button, Skeleton, Stack, Typography, alpha } from '@mui/material';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import RouteIcon from '@mui/icons-material/RouteOutlined';
import GroupIcon from '@mui/icons-material/GroupOutlined';
import BusinessIcon from '@mui/icons-material/BusinessOutlined';
import ShieldIcon from '@mui/icons-material/VerifiedUserOutlined';
import StorageIcon from '@mui/icons-material/StorageOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberOutlined';
import AssignmentIcon from '@mui/icons-material/AssignmentOutlined';
import MonitorHeartIcon from '@mui/icons-material/MonitorHeartOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAltOutlined';
import AddBusinessIcon from '@mui/icons-material/AddBusinessOutlined';
import SettingsIcon from '@mui/icons-material/SettingsOutlined';
import BarChartIcon from '@mui/icons-material/BarChartOutlined';
import AdminPanelIcon from '@mui/icons-material/AdminPanelSettingsOutlined';
import HealthIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import BuildIcon from '@mui/icons-material/BuildOutlined';
import LoginIcon from '@mui/icons-material/LoginOutlined';
import DnsIcon from '@mui/icons-material/DnsOutlined';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '../context/AuthContext.jsx';
import { useApiData } from '../api/useApiData.js';
import { Deck, Glass, SlimHeader, StatusPill, useDeck } from '../components/dashboard/commandUi.jsx';
import {
  LiveTrackingSoon, MetricTile, MonthPerformance, MoreLink, QuickActions, SectionTitle, UtilizationDonut,
} from '../components/dashboard/journeyDeck.jsx';
import { ComplianceTrendSoon, PercentBars } from '../components/dashboard/complianceDeck.jsx';
import { Chip, RowList } from '../components/dashboard/sheqCommandDeck.jsx';

const HERO_IMAGE = '/images/super-admin-hero.png';

export function greeting(date = new Date()) {
  const hour = date.getHours();
  return hour < 12 ? 'Good Morning' : hour < 17 ? 'Good Afternoon' : 'Good Evening';
}

export function formatBytes(bytes) {
  if (bytes == null || !Number.isFinite(Number(bytes))) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = Number(bytes); let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function timeAgo(value, now = Date.now()) {
  if (!value) return '';
  const minutes = Math.max(0, Math.round((now - new Date(value).getTime()) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  return `${Math.round(hours / 24)} d ago`;
}

const sentence = (text) => String(text || '').replace(/[_-]+/g, ' ').toLowerCase();
const sentenceCase = (text) => sentence(text).replace(/^./, (c) => c.toUpperCase());

export default function SuperAdminDashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data, loading, refreshing, error, refresh } = useApiData('/dashboard/super-admin');
  // SHEQ and Compliance keep their own dashboards; the Super Admin only needs
  // the headline of each, so these read the summaries those pages already use.
  const sheq = useApiData('/sheq/dashboard');
  const compliance = useApiData('/fleet/compliance/dashboard');
  const kpis = sheq.data?.kpis;
  const comp = compliance.data?.summary;
  const share = (o) => (o?.total ? `${o.compliantPercent}%` : '—');
  const totals = data?.totals || {};
  const alerts = data?.alerts || {};
  const calm = Boolean(data) && !alerts.openAlerts && !alerts.pendingActions && !alerts.openTickets;
  const go = (path) => () => navigate(path);

  const quickActions = [
    { label: 'Add User', icon: PersonAddIcon, onClick: go('/users') },
    { label: 'Add Company', icon: AddBusinessIcon, tone: 'info', onClick: go('/companies') },
    { label: 'Assign Fleet', icon: LocalShippingIcon, tone: 'secondary', onClick: go('/fleet/handovers') },
    { label: 'System Settings', icon: SettingsIcon, tone: 'warning', onClick: go('/settings') },
    { label: 'View Reports', icon: BarChartIcon, tone: 'success', onClick: go('/fleet/reports') },
  ];

  return (
    <Deck label="Super Admin dashboard">
      <SlimHeader
        icon={AdminPanelIcon}
        title={`${greeting()}, ${user?.firstName || 'Super Admin'} 👋`}
        lede="System-wide overview, performance and platform health"
        status={data && <StatusPill label={calm ? 'All systems normal' : 'Needs a look'} tone={calm ? 'success' : 'warning'} pulse={!calm} />}
        refreshing={refreshing}
        onRefresh={() => refresh({ fresh: 1 })}
        refreshLabel="Refresh the platform overview"
        actions={(
          <Button size="small" onClick={go('/?view=executive')} sx={{ borderRadius: 999, textTransform: 'none', fontWeight: 700, fontSize: 12.5 }}>
            Executive overview
          </Button>
        )}
      />

      {error && !data && (
        <Glass sx={{ p: 2.2, mb: 2 }}>
          <Typography sx={{ fontWeight: 700 }}>The platform overview could not be loaded.</Typography>
          <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{error}</Typography>
        </Glass>
      )}

      {loading && !data ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', lg: 'repeat(6, 1fr)' }, gap: 1.25 }}>
          {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} variant="rounded" height={88} sx={{ borderRadius: '14px' }} />)}
        </Box>
      ) : data && (
        <Stack spacing={2}>
          {/* ── The platform in six numbers ─────────────────────────────── */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)', lg: 'repeat(6, minmax(0, 1fr))' }, gap: 1.25 }}>
            <MetricTile icon={LocalShippingIcon} tone="primary" label="Total Fleet" value={totals.trucks ?? 0} detail={data.assets?.trailers == null ? 'trucks across all companies' : `trucks · ${data.assets.trailers} trailers · ${data.assets.drivers ?? 0} drivers`} onClick={go('/fleet/vehicles')} />
            <MetricTile icon={RouteIcon} tone="success" label="Active Journeys" value={totals.activeJourneys ?? 0} detail={`${alerts.delayedJourneys ?? 0} delayed`} onClick={go('/fleet/trips')} />
            <MetricTile
              icon={GroupIcon} tone="info" label="Total Users" value={totals.users ?? 0}
              chip={totals.usersNew30 ? `+${totals.usersNew30}` : null}
              detail={totals.usersActive30 == null ? 'active accounts' : `${totals.usersActive30} signed in this month`} onClick={go('/users')}
            />
            <MetricTile icon={BusinessIcon} tone="secondary" label="Companies / Tenants" value={totals.companies ?? 0} detail="on this installation" onClick={go('/companies')} />
            <MetricTile icon={ShieldIcon} tone="success" label="System Uptime" value={data.system?.uptimeLabel || '—'} detail="since the last restart" />
            <MetricTile icon={StorageIcon} tone="primary" label="Data Storage" value={formatBytes(data.system?.databaseBytes)} detail="database size" />
          </Box>

          {/* ── Banner, fleet status, the month ─────────────────────────── */}
          <Box sx={{
            display: 'grid', gap: 2, alignItems: 'stretch',
            gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
            '& > :first-of-type': { gridColumn: { md: '1 / -1' } },
            '@media (min-width: 1200px)': {
              gridTemplateColumns: 'minmax(0, 1.35fr) minmax(0, 1fr) minmax(0, 1.15fr)',
              '& > :first-of-type': { gridColumn: 'auto' },
            },
          }}
          >
            <HeroBanner />
            <UtilizationDonut
              title="Fleet Status"
              mix={(data.fleetStatus?.parts || []).filter((part) => part.value > 0)}
              colors={['#22c55e', '#38bdf8', '#f59e0b']}
              centreValue={data.fleetStatus?.total ?? 0}
              centreCaption="Trucks"
              empty="No trucks are registered yet."
              onSlice={go('/fleet/vehicles')}
            />
            <MonthPerformance month={data.month} onOpen={go('/fleet/turnaround')} />
          </Box>

          {/* ── Map, usage, alerts, activity ────────────────────────────── */}
          <Box sx={{
            display: 'grid', gap: 2,
            gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
            '@media (min-width: 1200px)': { gridTemplateColumns: 'minmax(0, 1.25fr) minmax(0, 1fr) minmax(0, 0.75fr) minmax(0, 1.1fr)' },
          }}
          >
            <LiveTrackingSoon title="Active Journeys Map" />
            <PercentBars
              neutral
              title="System Modules Usage"
              note="(30 days)"
              rows={(data.moduleUsage || []).slice(0, 6).map((row) => ({
                label: row.module, percent: row.percent, valueLabel: row.actions.toLocaleString(),
                detail: `${row.module} · ${row.actions.toLocaleString()} recorded actions in the last 30 days`,
              }))}
              empty="No activity has been recorded in the last 30 days."
            />
            <TasksAndAlerts alerts={alerts} onNavigate={navigate} />
            <RecentActivities rows={data.recent || []} onViewAll={go('/activity')} />
          </Box>

          {/* ── Who is using it, and is it healthy ── */}
          <Box sx={{
            display: 'grid', gap: 2,
            gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
            '& > :first-of-type': { gridColumn: { md: '1 / -1' } },
            '@media (min-width: 1200px)': {
              gridTemplateColumns: 'minmax(0, 1.5fr) minmax(0, 1fr) minmax(0, 1fr)',
              '& > :first-of-type': { gridColumn: 'auto' },
            },
          }}
          >
            <ActivityChart days={data.activity || []} />
            <PercentBars
              neutral
              title="Users by Role"
              action={<MoreLink label="Users" onClick={go('/users')} />}
              rows={(() => {
                const roles = (data.usersByRole || []).slice(0, 7);
                const max = Math.max(1, ...roles.map((r) => r.count));
                return roles.map((r) => ({ label: sentenceCase(r.role), percent: Math.round((r.count / max) * 100), valueLabel: r.count, detail: `${sentenceCase(r.role)} · ${r.count} active` }));
              })()}
              empty="No active users."
            />
            <SystemHealth health={data.health} system={data.system} />
          </Box>

          {/* ── The companies, and who signed in last ── */}
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1.7fr) minmax(0, 1fr)' } }}>
            <TenantsTable rows={data.tenants || []} onOpen={go('/companies')} />
            <RowList
              title="Recent Sign-ins"
              onViewAll={go('/users')}
              viewAllLabel="Users"
              empty="Nobody has signed in yet."
              rows={(data.recentSignIns || []).map((u) => ({
                key: u.id, icon: LoginIcon, lead: u.name || 'User', sub: sentenceCase(u.role), aside: timeAgo(u.at),
              }))}
            />
          </Box>

          {/* ── The other modules, in brief ── */}
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr', xl: 'repeat(3, minmax(0, 1fr))' }, '& > :last-child': { gridColumn: { md: '1 / -1', xl: 'auto' } } }}>
            <ModuleSnapshot
              title="SHEQ"
              icon={HealthIcon}
              onOpen={go('/sheq')}
              state={sheq}
              figures={kpis ? [
                { label: 'Open cases', value: kpis.open ?? 0 },
                { label: 'Critical', value: kpis.critical ?? 0, tone: 'error' },
                { label: 'Overdue actions', value: kpis.correctiveOverdue ?? 0, tone: 'warning' },
                { label: 'Trucks on hold', value: kpis.trucksOnHold ?? 0, tone: 'warning' },
              ] : null}
            />
            <ModuleSnapshot
              title="Compliance"
              icon={ShieldIcon}
              onOpen={go('/compliance')}
              state={compliance}
              figures={comp && !compliance.data?.needsCompany ? [
                { label: 'Overall', value: comp.assets ? `${comp.compliantPercent}%` : '—' },
                { label: 'Trucks', value: share(comp.byOwner?.trucks) },
                { label: 'Trailers', value: share(comp.byOwner?.trailers) },
                { label: 'Drivers', value: share(comp.byOwner?.drivers) },
                { label: 'Expiring ≤ 30d', value: (comp.due7 || 0) + (comp.due14 || 0) + (comp.due30 || 0), tone: 'warning' },
                { label: 'Blocked', value: comp.blocked ?? 0, tone: 'error' },
              ] : null}
            />
            <ModuleSnapshot
              title="Workshop"
              icon={BuildIcon}
              onOpen={go('/workshop')}
              state={{ loading: false, error: '' }}
              figures={data.workshop?.open == null ? null : [
                { label: 'Open jobs', value: data.workshop.open },
                { label: 'Waiting for parts', value: data.workshop.waitingParts ?? 0, tone: 'warning' },
                { label: 'Trucks in maintenance', value: data.fleetStatus?.parts?.find((p) => p.key === 'MAINTENANCE')?.value ?? 0, tone: 'warning' },
              ]}
            />
          </Box>

          {/* ── Trend, journeys, actions ────────────────────────────────── */}
          <Box sx={{
            display: 'grid', gap: 2,
            gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
            '& > :last-child': { gridColumn: { md: '1 / -1' } },
            '@media (min-width: 1200px)': {
              gridTemplateColumns: 'minmax(0, 1.25fr) minmax(0, 1fr) minmax(0, 1.25fr)',
              '& > :last-child': { gridColumn: 'auto' },
            },
          }}
          >
            <ComplianceTrendSoon
              title="Fleet Utilization Trend"
              message="Month-by-month utilization will appear here once history is recorded."
              standing="Right now the share of trucks on a trip is"
              currentPercent={data.fleetStatus?.total ? data.fleetStatus.parts?.[0]?.percent : null}
            />
            <UtilizationDonut
              title="Journey Status Breakdown"
              mix={(data.journeys?.parts || []).filter((part) => part.value > 0)}
              colors={['#22c55e', '#f59e0b', '#ef4444', '#94a3b8']}
              centreValue={data.journeys?.open ?? 0}
              centreCaption="Journeys"
              empty="No journeys are open and none finished this month."
              onSlice={go('/fleet/trips')}
            />
            <QuickActions actions={quickActions} />
          </Box>
        </Stack>
      )}
    </Deck>
  );
}

/* The banner is the artwork supplied for this page; its wording is part of
 * the picture, so the same wording is given to screen readers as alt text. */
function HeroBanner() {
  const d = useDeck();
  return (
    <Box sx={{
      ...d.card, p: 0, overflow: 'hidden', position: 'relative', minHeight: 170,
      animation: 'deckFade .4s ease both', bgcolor: '#5b21b6',
    }}
    >
      <Box
        component="img"
        src={HERO_IMAGE}
        alt="FleetOps — Fleet, Transport, SHEQ, Compliance and Operations in One Platform. Super Admin Command Centre."
        sx={{
          position: 'absolute', inset: 0, width: '100%', height: '100%',
          objectFit: 'cover', objectPosition: 'left center', transform: 'scale(1.035)',
        }}
      />
    </Box>
  );
}

/**
 * A module's headline figures, small. A figure is only coloured when it is
 * above zero — a red "0" would read as a problem that is not there.
 */
function ModuleSnapshot({ title, icon: Icon, onOpen, state, figures }) {
  const d = useDeck();
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle action={<MoreLink label="Open" onClick={onOpen} />}>
        <Stack direction="row" alignItems="center" spacing={0.8} component="span">
          <Icon sx={{ fontSize: 18, color: 'primary.main' }} />
          <span>{title}</span>
        </Stack>
      </SectionTitle>
      {!figures ? (
        <Typography sx={{ color: 'text.secondary', fontWeight: 600, fontSize: d.fs(12.5) }}>
          {state.loading ? 'Loading…' : state.error ? `${title} figures are not available right now.` : `No ${title} figures for the company in focus.`}
        </Typography>
      ) : (
        <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: `repeat(${Math.min(figures.length, 3)}, minmax(0, 1fr))`, '@media (min-width: 900px)': { gridTemplateColumns: `repeat(${figures.length}, minmax(0, 1fr))` } }}>
          {figures.map((figure) => {
            const raised = figure.tone && Number(figure.value) > 0;
            return (
              <Box key={figure.label} sx={{ p: 1, borderRadius: '12px', bgcolor: alpha(d.t.palette.text.primary, 0.035), minWidth: 0 }}>
                <Typography sx={{ fontSize: d.fs(18), fontWeight: 800, letterSpacing: '-0.03em', lineHeight: 1.15, color: raised ? `${figure.tone}.main` : 'text.primary' }}>
                  {figure.value}
                </Typography>
                <Typography sx={{ fontSize: d.fs(10.5), color: 'text.secondary' }} noWrap title={figure.label}>{figure.label}</Typography>
              </Box>
            );
          })}
        </Box>
      )}
    </Glass>
  );
}

/* Recorded actions and sign-ins per day. This one is a real trend: the audit
 * log keeps every entry with its time, so the last fortnight can be drawn. */
function ActivityChart({ days }) {
  const d = useDeck();
  const total = days.reduce((sum, day) => sum + day.actions + day.signIns, 0);
  const tick = { fill: d.t.palette.text.secondary, fontSize: 11 };
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle action={<Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }}>{total.toLocaleString()} entries</Typography>}>
        Platform Activity
        <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600, ml: 0.6, fontSize: d.fs(12.5) }}>(14 days)</Box>
      </SectionTitle>
      {!total ? (
        <Typography sx={{ color: 'text.secondary', fontWeight: 600, fontSize: d.fs(13), py: 4 }}>Nothing has been recorded in the last 14 days.</Typography>
      ) : (
        <Box sx={{ height: 190 }}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={days} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
              <defs>
                <linearGradient id="adminActions" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={d.navy} stopOpacity={0.35} />
                  <stop offset="100%" stopColor={d.navy} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 6" stroke={alpha(d.t.palette.text.primary, 0.1)} vertical={false} />
              <XAxis dataKey="day" tick={tick} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={24} />
              <YAxis allowDecimals={false} tick={tick} tickLine={false} axisLine={false} width={44} />
              <ChartTooltip contentStyle={{ borderRadius: 12, border: 'none', boxShadow: '0 8px 24px -8px rgba(0,0,0,.25)' }} />
              <Area type="monotone" dataKey="actions" name="Recorded actions" stroke={d.navy} strokeWidth={2.5} fill="url(#adminActions)" dot={false} />
              <Area type="monotone" dataKey="signIns" name="Sign-ins" stroke={d.tone('success')} strokeWidth={2.5} fill="none" dot={false} />
            </AreaChart>
          </ResponsiveContainer>
        </Box>
      )}
    </Glass>
  );
}

function SystemHealth({ health, system }) {
  const d = useDeck();
  const up = health?.database === 'UP';
  const rows = [
    { key: 'db', lead: 'Database', chip: <Chip color={d.tone(up ? 'success' : 'error')}>{up ? 'Up' : 'Down'}</Chip> },
    { key: 'latency', lead: 'Database response', chip: <Chip color={d.tone(health?.dbLatencyMs == null ? 'info' : health.dbLatencyMs > 1500 ? 'warning' : 'success')}>{health?.dbLatencyMs == null ? '—' : `${health.dbLatencyMs} ms`}</Chip> },
    { key: 'uptime', lead: 'API running for', chip: <Chip color={d.tone('info')}>{system?.uptimeLabel || '—'}</Chip> },
    { key: 'memory', lead: 'API memory in use', chip: <Chip color={d.tone('info')}>{health?.memoryMb == null ? '—' : `${health.memoryMb} MB`}</Chip> },
    { key: 'env', lead: 'Environment', sub: health?.node ? `Node ${health.node}` : undefined, chip: <Chip color={d.tone(health?.environment === 'production' ? 'success' : 'warning')}>{health?.environment || '—'}</Chip> },
  ].map((row) => ({ ...row, icon: DnsIcon }));
  return <RowList title="System Health" rows={rows} empty="Health is not available." />;
}

function TenantsTable({ rows, onOpen }) {
  const d = useDeck();
  const columns = [['Company', 'name'], ['Trucks', 'trucks'], ['Trailers', 'trailers'], ['Drivers', 'drivers'], ['Users', 'users'], ['Open journeys', 'openJourneys']];
  const template = 'minmax(0, 1.6fr) repeat(5, minmax(0, 1fr))';
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle action={<MoreLink label="Manage" onClick={onOpen} />}>
        Companies / Tenants
        <Box component="span" sx={{ color: 'text.secondary', fontWeight: 600, ml: 0.6, fontSize: d.fs(12.5) }}>({rows.length})</Box>
      </SectionTitle>
      <Box sx={{ display: 'grid', gridTemplateColumns: template, columnGap: 1, pb: 0.6, borderBottom: `1px solid ${d.border}` }}>
        {columns.map(([header], i) => (
          <Typography key={header} sx={{ fontSize: d.fs(11), fontWeight: 700, color: 'text.secondary', textAlign: i ? 'right' : 'left' }} noWrap>{header}</Typography>
        ))}
      </Box>
      {!rows.length ? (
        <Typography sx={{ py: 2.5, color: 'text.secondary', fontWeight: 600, fontSize: d.fs(12.5) }}>No companies are registered yet.</Typography>
      ) : rows.slice(0, 8).map((row) => (
        <Box key={row.id} sx={{ display: 'grid', gridTemplateColumns: template, columnGap: 1, alignItems: 'center', py: 0.8, borderBottom: `1px dashed ${alpha(d.t.palette.text.primary, 0.07)}` }}>
          {columns.map(([header, field], i) => (
            <Typography key={header} sx={{ fontSize: d.fs(12.5), fontWeight: i ? 600 : 700, textAlign: i ? 'right' : 'left', fontVariantNumeric: 'tabular-nums' }} noWrap title={String(row[field])}>
              {i ? Number(row[field]).toLocaleString() : row[field]}
            </Typography>
          ))}
        </Box>
      ))}
    </Glass>
  );
}

function TasksAndAlerts({ alerts, onNavigate }) {
  const d = useDeck();
  // Pending Actions: approvals (the Approvals page's inbox) and trips waiting for approval or a driver.
  const { data: inbox } = useApiData('/approvals/inbox');
  const mine = inbox?.mine?.length || 0;
  const withOthers = inbox?.others?.length || 0;
  const trips = alerts.pendingActions ?? 0;
  const rows = [
    {
      icon: WarningIcon, tone: 'error', value: alerts.openAlerts ?? 0, label: 'Open Alerts',
      hint: `${alerts.emergencies ?? 0} emergencies · ${alerts.safetyBlocked ?? 0} safety blocks · ${alerts.delayedJourneys ?? 0} delayed`,
      to: '/fleet/operations-control-tower',
    },
    {
      icon: AssignmentIcon, tone: 'warning', value: mine + withOthers + trips, label: 'Pending Actions',
      hint: `${mine} approvals waiting for you · ${withOthers} with others · ${trips} trips awaiting approval or a driver`,
      to: mine + withOthers ? '/approvals' : '/fleet/trips',
    },
    { icon: MonitorHeartIcon, tone: 'info', value: alerts.openTickets ?? '—', label: 'System Issues', hint: 'Open ICT tickets', to: '/ict/issues' },
  ];
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle>Task &amp; Alerts</SectionTitle>
      <Stack spacing={1}>
        {rows.map((row) => {
          const color = d.tone(Number(row.value) > 0 ? row.tone : 'info');
          return (
            <Box
              key={row.label}
              component="button"
              type="button"
              title={row.hint}
              onClick={() => onNavigate(row.to)}
              sx={{
                all: 'unset', boxSizing: 'border-box', width: '100%', cursor: 'pointer',
                display: 'flex', alignItems: 'center', gap: 1.2, p: 1, borderRadius: '14px',
                bgcolor: alpha(d.t.palette.text.primary, 0.035),
                '&:hover': { bgcolor: alpha(color, 0.1) }, ...d.focus,
              }}
            >
              <Box sx={{ width: 36, height: 36, borderRadius: '11px', flexShrink: 0, display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, d.dark ? 0.22 : 0.12) }}>
                <row.icon sx={{ fontSize: 19 }} />
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: d.fs(19), fontWeight: 800, lineHeight: 1.1, letterSpacing: '-0.03em' }}>{row.value}</Typography>
                <Typography sx={{ fontSize: d.fs(11.5), color: 'text.secondary' }} noWrap>{row.label}</Typography>
              </Box>
            </Box>
          );
        })}
      </Stack>
    </Glass>
  );
}

function RecentActivities({ rows, onViewAll }) {
  const d = useDeck();
  return (
    <Glass sx={{ p: { xs: 1.8, md: 2.2 }, height: '100%' }}>
      <SectionTitle action={<MoreLink label="View All" onClick={onViewAll} />}>Recent Activities</SectionTitle>
      {!rows.length ? (
        <Typography sx={{ color: 'text.secondary', fontWeight: 600, fontSize: d.fs(13) }}>Nothing has been recorded yet.</Typography>
      ) : (
        <Stack spacing={1.1}>
          {rows.map((row) => (
            <Stack key={row.id} direction="row" spacing={1} alignItems="flex-start">
              <Box sx={{ width: 8, height: 8, mt: 0.7, borderRadius: '50%', flexShrink: 0, bgcolor: 'primary.main' }} />
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography sx={{ fontSize: d.fs(12), fontWeight: 600, lineHeight: 1.3 }}>
                  {row.who} · {sentence(row.action)} {sentence(row.entity)}
                </Typography>
              </Box>
              <Typography sx={{ fontSize: d.fs(10.5), color: 'text.secondary', flexShrink: 0 }}>{timeAgo(row.at)}</Typography>
            </Stack>
          ))}
        </Stack>
      )}
    </Glass>
  );
}

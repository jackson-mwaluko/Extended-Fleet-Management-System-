/*
 * E-Office Executive Dashboard (spec §13): how the office is doing — what
 * waits for approval and signature, processing time, correspondence, tasks,
 * meeting action points, service levels and policy acknowledgement — for a
 * period, company, department or person. Every figure opens the records behind
 * it. Department managers see their own departments (the backend decides).
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Box, CircularProgress, Grid, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import ApprovalIcon from '@mui/icons-material/FactCheckOutlined';
import DrawIcon from '@mui/icons-material/DrawOutlined';
import ClockIcon from '@mui/icons-material/ScheduleOutlined';
import MailIcon from '@mui/icons-material/MailOutline';
import AlarmIcon from '@mui/icons-material/AlarmOutlined';
import TaskIcon from '@mui/icons-material/TaskAltOutlined';
import DoneIcon from '@mui/icons-material/DoneAllRounded';
import ListIcon from '@mui/icons-material/ChecklistRounded';
import SupportIcon from '@mui/icons-material/SupportAgentOutlined';
import SpeedIcon from '@mui/icons-material/SpeedOutlined';
import EventIcon from '@mui/icons-material/EventOutlined';
import PolicyIcon from '@mui/icons-material/PolicyOutlined';
import ApartmentIcon from '@mui/icons-material/ApartmentOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import TrendIcon from '@mui/icons-material/ShowChartRounded';
import BottleneckIcon from '@mui/icons-material/HourglassBottomRounded';
import { api } from '../../api/client.js';
import { PageHero, Panel, Picker, SidePanel, StatCard, TableCard, TableScroll, TonePill } from '../../components/design/index.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { day } from '../../components/docCentre/officeShared.jsx';

const iso = (d) => d.toISOString().slice(0, 10);
const hoursText = (h) => (h == null ? '—' : h >= 48 ? `${Math.round(h / 24)} days` : `${h} h`);
const pctText = (v) => (v == null ? '—' : `${v}%`);

export const CARDS = [
  { key: 'awaitingApproval', icon: ApprovalIcon, tone: 'warning' },
  { key: 'awaitingSignature', icon: DrawIcon, tone: 'primary' },
  { key: 'processingHours', icon: ClockIcon, tone: 'info', format: hoursText, drill: false },
  { key: 'openCorrespondence', icon: MailIcon, tone: 'primary' },
  { key: 'overdueCorrespondence', icon: AlarmIcon, tone: 'error' },
  { key: 'activeTasks', icon: TaskIcon, tone: 'info' },
  { key: 'overdueTasks', icon: AlarmIcon, tone: 'error' },
  { key: 'completionRate', icon: DoneIcon, tone: 'success', format: pctText },
  { key: 'actionPoints', icon: ListIcon, tone: 'warning' },
  { key: 'openRequests', icon: SupportIcon, tone: 'info' },
  { key: 'slaCompliance', icon: SpeedIcon, tone: 'success', format: pctText },
  { key: 'upcomingMeetings', icon: EventIcon, tone: 'secondary' },
  { key: 'ackRate', icon: PolicyIcon, tone: 'success', format: pctText },
];

const hint = (key, d) => ({
  processingHours: d.processed ? `${d.processed} documents finished in the period` : 'No documents finished in the period',
  completionRate: d.tasksDue ? `${d.tasksDone} of ${d.tasksDue} tasks due were done` : 'No tasks were due in the period',
  slaCompliance: d.resolved ? `${d.resolvedOnTime} of ${d.resolved} resolved on time` : 'No requests resolved in the period',
  ackRate: d.ackNeeded ? `${d.acknowledged} of ${d.ackNeeded} acknowledgements` : 'No policies need acknowledging',
  upcomingMeetings: 'In the next seven days',
}[key]);

export default function ExecutiveDashboard() {
  const theme = useTheme();
  const navigate = useNavigate();
  const [filters, setFilters] = useState(() => ({ from: iso(new Date(Date.now() - 30 * 86400000)), to: iso(new Date()), companyId: '', departmentId: '', userId: '' }));
  const [options, setOptions] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [drill, setDrill] = useState(null);

  const params = useCallback((extra = {}) => Object.fromEntries(Object.entries({ ...filters, ...extra }).filter(([, v]) => v)), [filters]);

  useEffect(() => {
    api.get('/doc-centre/executive/options', { params: { companyId: filters.companyId || undefined, departmentId: filters.departmentId || undefined }, _silent: true })
      .then((r) => setOptions(r.data.data)).catch(() => setOptions((o) => o || { companies: [], departments: [], people: [] }));
  }, [filters.companyId, filters.departmentId]);

  useEffect(() => {
    setData(null);
    api.get('/doc-centre/executive', { params: params(), _silent: true })
      .then((r) => { setData(r.data.data); setError(''); })
      .catch((e) => { setError(errorText(e, 'Could not load the dashboard.')); setData({ failed: true }); });
  }, [params]);

  const openDrill = (key) => {
    setDrill({ key, label: data.labels[key], rows: null });
    api.get('/doc-centre/executive/records', { params: params({ kpi: key }), _silent: true })
      .then((r) => setDrill((d) => (d?.key === key ? { ...d, rows: r.data.data.rows } : d)))
      .catch((e) => setDrill((d) => (d?.key === key ? { ...d, rows: [], error: errorText(e, 'Could not load the records.') } : d)));
  };

  const set = (k) => (v) => setFilters((f) => ({ ...f, [k]: v, ...(k === 'companyId' ? { departmentId: '', userId: '' } : k === 'departmentId' ? { userId: '' } : {}) }));
  const trend = data?.trend ? data.trend.weeks.map((w, i) => ({
    week: day(`${w}T12:00:00`), signed: data.trend.documentsSigned[i], tasks: data.trend.tasksDone[i], requests: data.trend.requestsResolved[i], letters: data.trend.correspondenceRegistered[i],
  })) : [];
  const P = theme.palette;

  return (
    <Stack spacing={2.5}>
      <PageHero icon={InsightsIcon} title="Executive Dashboard" subtitle={data?.scope?.departments ? `Your departments: ${data.scope.departments.map((d) => d.name).join(', ')}` : 'How the office is doing, across companies and departments.'} art="growth" />
      {error && <Alert severity="error">{error}</Alert>}

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap">
        <TextField size="small" type="date" label="From" value={filters.from} onChange={(e) => set('from')(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField size="small" type="date" label="To" value={filters.to} onChange={(e) => set('to')(e.target.value)} InputLabelProps={{ shrink: true }} />
        {options?.companies?.length > 1 && (
          <Picker label="Company" value={filters.companyId} onChange={set('companyId')} options={{ '': 'All companies', ...Object.fromEntries(options.companies.map((c) => [c.id, c.name])) }} />
        )}
        {options?.departments?.length > 0 && (
          <Picker label="Department" value={filters.departmentId} onChange={set('departmentId')} options={{ '': data?.scope?.departments ? 'My departments' : 'All departments', ...Object.fromEntries(options.departments.map((d) => [d.id, d.name])) }} />
        )}
        {options?.people?.length > 0 && (
          <Picker label="Person" value={filters.userId} onChange={set('userId')} options={{ '': 'Everyone', ...Object.fromEntries(options.people.map((p) => [p.id, p.name])) }} />
        )}
      </Stack>

      {!data ? <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box> : data.failed ? null : (
        <>
          <Grid container spacing={2}>
            {CARDS.map((c) => (
              <Grid item xs={6} sm={4} lg={3} key={c.key}>
                <StatCard icon={c.icon} tone={c.tone} label={data.labels[c.key]} value={(c.format || ((v) => v ?? '—'))(data.kpis[c.key])}
                  hint={hint(c.key, data.detail)} onClick={c.drill === false ? undefined : () => openDrill(c.key)} />
              </Grid>
            ))}
          </Grid>

          <Panel icon={TrendIcon} title="Weekly activity" subtitle={`${day(`${data.period.from}T12:00:00`)} – ${day(`${data.period.to}T12:00:00`)}`}>
            {trend.length ? (
              <Box sx={{ height: 280 }}>
                <ResponsiveContainer>
                  <LineChart data={trend} margin={{ left: 0, right: 12, top: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={P.divider} vertical={false} />
                    <XAxis dataKey="week" tick={{ fontSize: 12, fill: P.text.secondary }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: P.text.secondary }} width={36} />
                    <ChartTooltip />
                    <Legend />
                    <Line dataKey="signed" name="Documents signed" stroke={P.primary.main} strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={false} />
                    <Line dataKey="tasks" name="Tasks done" stroke={P.success.main} strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={false} />
                    <Line dataKey="requests" name="Requests resolved" stroke={P.warning.main} strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={false} />
                    <Line dataKey="letters" name="Letters registered" stroke={P.secondary.main} strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </Box>
            ) : <Typography variant="body2" color="text.secondary">No activity in the period.</Typography>}
          </Panel>

          <TableCard>
            <Box sx={{ px: 2.5, pt: 2 }}><Stack direction="row" spacing={1} alignItems="center"><ApartmentIcon color="primary" /><Typography sx={{ fontWeight: 900, fontSize: 17 }}>Departments</Typography></Stack></Box>
            {data.departments.length ? (
              <TableScroll>
                <Table size="small">
                  <TableHead><TableRow><TableCell>Department</TableCell><TableCell align="right">People with work</TableCell><TableCell align="right">Open</TableCell><TableCell align="right">Overdue</TableCell><TableCell align="right">Tasks</TableCell><TableCell align="right">To sign</TableCell><TableCell align="right">Letters</TableCell><TableCell align="right">Requests</TableCell></TableRow></TableHead>
                  <TableBody>
                    {data.departments.map((d) => (
                      <TableRow key={d.departmentId || 'none'} hover sx={{ cursor: d.departmentId ? 'pointer' : 'default' }} onClick={() => d.departmentId && options?.departments?.some((x) => x.id === d.departmentId) && set('departmentId')(d.departmentId)}>
                        <TableCell sx={{ fontWeight: 800 }}>{d.name}</TableCell>
                        <TableCell align="right">{d.people}</TableCell>
                        <TableCell align="right">{d.open}</TableCell>
                        <TableCell align="right">{d.overdue ? <TonePill style={{ label: String(d.overdue), color: 'error' }} /> : 0}</TableCell>
                        <TableCell align="right">{d.tasks}</TableCell>
                        <TableCell align="right">{d.signatures}</TableCell>
                        <TableCell align="right">{d.correspondence}</TableCell>
                        <TableCell align="right">{d.requests}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableScroll>
            ) : <Typography variant="body2" color="text.secondary" sx={{ p: 2.5 }}>No open work.</Typography>}
          </TableCard>

          <Grid container spacing={2}>
            <Grid item xs={12} md={6}>
              <Panel icon={PeopleIcon} title="Busiest people" subtitle="Open tasks, signatures, letters and requests">
                <PeopleTable rows={data.workload.busiest} empty="No open work." />
              </Panel>
            </Grid>
            <Grid item xs={12} md={6}>
              <Panel icon={AlarmIcon} title="Most overdue" subtitle="Overdue tasks, letters and requests">
                <PeopleTable rows={data.workload.overdue} empty="Nothing is overdue." overdue />
              </Panel>
            </Grid>
          </Grid>

          <Panel icon={BottleneckIcon} title="Where documents wait" subtitle="People holding signatures and reviews the longest">
            {data.bottlenecks.length ? (
              <TableScroll>
                <Table size="small">
                  <TableHead><TableRow><TableCell>Person</TableCell><TableCell>Waiting for</TableCell><TableCell align="right">Documents</TableCell><TableCell align="right">Average wait</TableCell><TableCell align="right">Longest wait</TableCell></TableRow></TableHead>
                  <TableBody>
                    {data.bottlenecks.map((b) => (
                      <TableRow key={`${b.userId}${b.kind}`}>
                        <TableCell><Typography fontWeight={800}>{b.name}</Typography>{b.department && <Typography variant="caption" color="text.secondary">{b.department}</Typography>}</TableCell>
                        <TableCell>{b.kind === 'REVIEW' ? 'Review' : 'Signature'}</TableCell>
                        <TableCell align="right">{b.waiting}</TableCell>
                        <TableCell align="right">{hoursText(b.averageHours)}</TableCell>
                        <TableCell align="right"><Typography fontWeight={800} color={b.oldestHours > 72 ? 'error.main' : 'text.primary'}>{hoursText(b.oldestHours)}</Typography></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableScroll>
            ) : <Typography variant="body2" color="text.secondary">No document is waiting on anyone.</Typography>}
          </Panel>
        </>
      )}

      <SidePanel open={!!drill} onClose={() => setDrill(null)} title={drill?.label || ''} width={620}>
        {drill && (!drill.rows ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : drill.error ? <Alert severity="error">{drill.error}</Alert> : !drill.rows.length ? (
          <Typography color="text.secondary">No records.</Typography>
        ) : (
          <Stack spacing={1}>
            <Typography variant="caption" color="text.secondary">{drill.rows.length === 200 ? 'The first 200 records.' : `${drill.rows.length} record${drill.rows.length === 1 ? '' : 's'}.`}</Typography>
            {drill.rows.map((r) => (
              <Box key={`${r.kind}${r.id}`} onClick={() => r.link && navigate(r.link)} sx={{ p: 1.25, border: 1, borderColor: 'divider', borderRadius: 2, cursor: r.link ? 'pointer' : 'default', '&:hover': r.link ? { borderColor: 'primary.main' } : {} }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography fontWeight={800} sx={{ flex: 1 }} noWrap>{r.title}</Typography>
                  <TonePill style={{ label: r.kind, color: 'info' }} />
                </Stack>
                <Typography variant="caption" color="text.secondary">
                  {[r.ref, r.person, r.status && r.status.replace(/_/g, ' ').toLowerCase(), r.due && `due ${day(r.due)}`, r.since && `since ${day(r.since)}`].filter(Boolean).join(' · ')}
                </Typography>
              </Box>
            ))}
          </Stack>
        ))}
      </SidePanel>
    </Stack>
  );
}

function PeopleTable({ rows, empty, overdue = false }) {
  if (!rows.length) return <Typography variant="body2" color="text.secondary">{empty}</Typography>;
  return (
    <TableScroll>
      <Table size="small">
        <TableHead><TableRow><TableCell>Person</TableCell><TableCell align="right">{overdue ? 'Overdue' : 'Open'}</TableCell><TableCell align="right">Tasks</TableCell><TableCell align="right">To sign</TableCell><TableCell align="right">Letters</TableCell><TableCell align="right">Requests</TableCell></TableRow></TableHead>
        <TableBody>
          {rows.map((p) => (
            <TableRow key={p.userId}>
              <TableCell><Typography fontWeight={800} noWrap>{p.name}</Typography><Typography variant="caption" color="text.secondary">{[p.jobTitle, p.department].filter(Boolean).join(' · ')}</Typography></TableCell>
              <TableCell align="right"><Typography fontWeight={900} color={overdue ? 'error.main' : 'text.primary'}>{overdue ? p.overdue : p.open}</Typography></TableCell>
              <TableCell align="right">{overdue ? p.overdueTasks : p.tasks}</TableCell>
              <TableCell align="right">{p.signatures}</TableCell>
              <TableCell align="right">{overdue ? p.overdueCorrespondence : p.correspondence}</TableCell>
              <TableCell align="right">{overdue ? p.overdueRequests : p.requests}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableScroll>
  );
}

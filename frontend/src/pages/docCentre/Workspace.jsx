/*
 * My Workspace (E-Office spec §14): one page for my day — what waits for me,
 * documents to sign, my tasks, deadlines, appointments and meetings, notices,
 * my service requests and the documents I wrote last — with quick actions that
 * open the real pages. Parts switched off for my company are left out.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Box, Button, CircularProgress, Grid, List, ListItemButton, ListItemText, Stack, Typography } from '@mui/material';
import WorkspaceIcon from '@mui/icons-material/SpaceDashboardOutlined';
import BoltIcon from '@mui/icons-material/BoltRounded';
import AlarmIcon from '@mui/icons-material/AlarmOutlined';
import DrawIcon from '@mui/icons-material/DrawOutlined';
import TaskIcon from '@mui/icons-material/TaskAltOutlined';
import TodayIcon from '@mui/icons-material/TodayOutlined';
import EventIcon from '@mui/icons-material/EventOutlined';
import CampaignIcon from '@mui/icons-material/CampaignOutlined';
import SupportIcon from '@mui/icons-material/SupportAgentOutlined';
import ArticleIcon from '@mui/icons-material/ArticleOutlined';
import AddIcon from '@mui/icons-material/Add';
import UploadIcon from '@mui/icons-material/UploadFileOutlined';
import GroupIcon from '@mui/icons-material/GroupsOutlined';
import RoomIcon from '@mui/icons-material/MeetingRoomOutlined';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import { api } from '../../api/client.js';
import { PageHero, Panel, StatCard, TonePill } from '../../components/design/index.jsx';
import { errorText, pretty } from '../../components/docCentre/docUi.jsx';
import { day, dayTime } from '../../components/docCentre/officeShared.jsx';
import { CATEGORY } from './ActionCentre.jsx';

const EVENT = { APPOINTMENT: 'Appointment', MEETING: 'Meeting', RESERVATION: 'Booking', TASK: 'Task due', TODO: 'Reminder' };
const time = (d) => (d ? new Date(d).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '');

export const eventLink = (e) => (e.kind === 'APPOINTMENT' ? `/doc-centre/appointments?box=upcoming&open=${e.id}`
  : e.kind === 'TASK' ? `/doc-centre/tasks?open=${e.id}`
  : e.kind === 'RESERVATION' ? `/doc-centre/reservations?open=${e.id}`
  : e.kind === 'MEETING' ? `/doc-centre/meetings?open=${e.id}` : '/doc-centre/tasks?tab=own');

function Rows({ rows, empty, render }) {
  if (!rows?.length) return <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>{empty}</Typography>;
  return <List dense disablePadding>{rows.map(render)}</List>;
}

function Row({ onClick, primary, secondary, right }) {
  return (
    <ListItemButton onClick={onClick} sx={{ borderRadius: 2, px: 1 }}>
      <ListItemText primary={primary} secondary={secondary} primaryTypographyProps={{ fontWeight: 700, noWrap: true }} secondaryTypographyProps={{ noWrap: true }} />
      {right && <Box sx={{ ml: 1, flexShrink: 0 }}>{right}</Box>}
    </ListItemButton>
  );
}

export default function Workspace() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api.get('/doc-centre/workspace', { _silent: true })
      .then((r) => setData(r.data.data))
      .catch((e) => setError(errorText(e, 'Could not load your workspace.')));
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!data) {
    return (
      <Stack spacing={2.5}>
        <PageHero icon={WorkspaceIcon} title="My Workspace" subtitle="Your day in E-Office." art="document" />
        {error ? <Alert severity="error">{error}</Alert> : <Box sx={{ py: 8, textAlign: 'center' }}><CircularProgress /></Box>}
      </Stack>
    );
  }

  const f = data.features || {};
  const counts = data.counts || {};
  const go = (link) => () => navigate(link);
  const quick = [
    { label: 'Write a document', icon: AddIcon, link: '/doc-centre/compose?new=1' },
    { label: 'Send a document for signing', icon: UploadIcon, link: '/doc-centre?new=1' },
    f.tasks !== false && { label: 'Give a task', icon: GroupIcon, link: '/doc-centre/team-tasks?new=1' },
    f.appointments !== false && { label: 'Request an appointment', icon: EventIcon, link: '/doc-centre/appointments?new=1' },
    f.serviceDesk !== false && { label: 'Raise a service request', icon: SupportIcon, link: '/doc-centre/service-requests?new=1' },
    f.resources !== false && { label: 'Book a room', icon: RoomIcon, link: '/doc-centre/resources?kind=MEETING_ROOM' },
    { label: 'My calendar', icon: CalendarIcon, link: '/doc-centre/calendar' },
  ].filter(Boolean);

  return (
    <Stack spacing={2.5}>
      <PageHero icon={WorkspaceIcon} title={data.greeting} subtitle={`${day(`${data.date}T12:00:00`)} · here is your day in E-Office.`} art="document" />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}

      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
        {quick.map((q) => (
          <Button key={q.label} variant="outlined" startIcon={<q.icon />} onClick={go(q.link)} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '14px' }}>{q.label}</Button>
        ))}
      </Stack>

      <Grid container spacing={2}>
        <Grid item xs={6} md={3}><StatCard icon={BoltIcon} label="Waiting for me" value={counts.total ?? 0} onClick={go('/doc-centre/action-centre')} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={AlarmIcon} tone="error" label="Overdue" value={counts.overdue ?? 0} onClick={go('/doc-centre/action-centre')} /></Grid>
        <Grid item xs={6} md={3}><StatCard icon={DrawIcon} tone="warning" label="To sign" value={data.signing?.total ?? 0} onClick={go('/doc-centre?box=awaiting')} /></Grid>
        {data.tasks && <Grid item xs={6} md={3}><StatCard icon={TaskIcon} tone="info" label="My open tasks" value={data.tasks.rows.length} onClick={go('/doc-centre/tasks')} /></Grid>}
      </Grid>

      <Grid container spacing={2}>
        <Grid item xs={12} md={6}>
          <Panel icon={BoltIcon} title="Waiting for me" action="Action Centre" onAction={go('/doc-centre/action-centre')}>
            <Rows rows={data.actions} empty="Nothing is waiting for you." render={(it) => (
              <Row key={it.key} onClick={go(it.link)} primary={it.title} secondary={it.what}
                right={it.overdue ? <TonePill style={{ label: 'Overdue', color: 'error' }} /> : <TonePill style={CATEGORY[it.category] || CATEGORY.SIGNING} />} />
            )} />
          </Panel>
        </Grid>
        <Grid item xs={12} md={6}>
          <Panel icon={TodayIcon} title="Today" action="Calendar" onAction={go('/doc-centre/calendar')}>
            <Rows rows={data.today} empty="Nothing in your calendar today." render={(e) => (
              <Row key={`${e.kind}${e.id}`} onClick={go(eventLink(e))} primary={e.title} secondary={[EVENT[e.kind] || pretty(e.kind), e.location].filter(Boolean).join(' · ')}
                right={<Typography variant="body2" fontWeight={800}>{time(e.start)}</Typography>} />
            )} />
          </Panel>
        </Grid>

        <Grid item xs={12} md={6}>
          <Panel icon={DrawIcon} title="Documents to sign" action="Signing" onAction={go('/doc-centre?box=awaiting')}>
            <Rows rows={data.signing?.rows} empty="No documents wait for your signature." render={(d) => (
              <Row key={d.id} onClick={go(`/doc-centre/documents/${d.id}`)} primary={d.title} secondary={[d.number, d.requester].filter(Boolean).join(' · ')}
                right={d.deadline ? <Typography variant="caption" color={new Date(d.deadline) < new Date() ? 'error.main' : 'text.secondary'} fontWeight={800}>{day(d.deadline)}</Typography> : null} />
            )} />
          </Panel>
        </Grid>
        <Grid item xs={12} md={6}>
          <Panel icon={AlarmIcon} title="Deadlines this week">
            <Rows rows={data.deadlines} empty="No deadlines in the next seven days." render={(it) => (
              <Row key={it.key} onClick={go(it.link)} primary={it.title} secondary={it.what}
                right={<Typography variant="caption" color={it.overdue ? 'error.main' : 'text.secondary'} fontWeight={800}>{day(it.dueAt)}</Typography>} />
            )} />
          </Panel>
        </Grid>

        {data.tasks && (
          <Grid item xs={12} md={6}>
            <Panel icon={TaskIcon} title="My tasks" action="My To-Do" onAction={go('/doc-centre/tasks')}>
              <Rows rows={data.tasks.rows} empty="No open tasks." render={(t) => (
                <Row key={t.id} onClick={go(`/doc-centre/tasks?open=${t.id}`)} primary={t.title} secondary={[t.number, t.assignedBy?.name && `from ${t.assignedBy.name}`].filter(Boolean).join(' · ')}
                  right={t.dueDate ? <Typography variant="caption" color={t.overdue ? 'error.main' : 'text.secondary'} fontWeight={800}>{day(t.dueDate)}</Typography> : null} />
              )} />
            </Panel>
          </Grid>
        )}
        <Grid item xs={12} md={6}>
          <Panel icon={EventIcon} title="Coming up" subtitle="Appointments, meetings and bookings this week">
            <Rows rows={data.upcoming} empty="Nothing booked for the coming week." render={(e) => (
              <Row key={`${e.kind}${e.id}`} onClick={go(eventLink(e))} primary={e.title} secondary={EVENT[e.kind] || pretty(e.kind)}
                right={<Typography variant="caption" fontWeight={800}>{dayTime(e.start)}</Typography>} />
            )} />
          </Panel>
        </Grid>

        {data.notices && (
          <Grid item xs={12} md={6}>
            <Panel icon={CampaignIcon} title="Notices" action="All notices" onAction={go('/doc-centre/notices')}>
              <Rows rows={data.notices.rows} empty="No notices for you." render={(n) => (
                <Row key={n.id} onClick={go(`/doc-centre/notices?open=${n.id}`)} primary={n.title} secondary={[pretty(n.kind), day(n.publishedAt)].join(' · ')}
                  right={n.requiresAck && !n.mine?.acknowledgedAt ? <TonePill style={{ label: 'Acknowledge', color: 'warning' }} /> : !n.mine?.readAt ? <TonePill style={{ label: 'New', color: 'info' }} /> : null} />
              )} />
            </Panel>
          </Grid>
        )}
        {data.requests && (
          <Grid item xs={12} md={6}>
            <Panel icon={SupportIcon} title="My service requests" action="Service requests" onAction={go('/doc-centre/service-requests')}>
              <Rows rows={data.requests.rows} empty="No open requests." render={(r) => (
                <Row key={r.id} onClick={go(`/doc-centre/service-requests?open=${r.id}`)} primary={r.subject} secondary={[r.number, r.departmentLabel].filter(Boolean).join(' · ')}
                  right={<TonePill style={{ label: pretty(r.status), color: r.overdue ? 'error' : 'info' }} />} />
              )} />
            </Panel>
          </Grid>
        )}
        <Grid item xs={12} md={6}>
          <Panel icon={ArticleIcon} title="Documents I wrote" action="Write" onAction={go('/doc-centre/compose')}>
            <Rows rows={data.recent} empty="You have not written a document yet." render={(d) => (
              <Row key={d.id} onClick={go(`/doc-centre/compose/${d.id}`)} primary={d.title} secondary={[d.reference, pretty(d.status)].filter(Boolean).join(' · ')}
                right={<Typography variant="caption" color="text.secondary">{day(d.updatedAt)}</Typography>} />
            )} />
          </Panel>
        </Grid>
      </Grid>
    </Stack>
  );
}

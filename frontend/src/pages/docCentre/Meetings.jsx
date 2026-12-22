/*
 * Meetings: what is coming up, past meetings and their minutes, the meetings I
 * run, and the action points from them (each one a task in someone's To-Do).
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Box, CircularProgress, Grid, LinearProgress, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import AddIcon from '@mui/icons-material/AddRounded';
import MailIcon from '@mui/icons-material/MarkEmailUnreadOutlined';
import RateIcon from '@mui/icons-material/RateReviewOutlined';
import { api } from '../../api/client.js';
import { ActionButton, PageHero, Paging, PillTabs, SearchField, StatCard, TableCard, TableScroll, TonePill } from '../../components/design/index.jsx';
import { DocumentEmpty } from '../../components/docCentre/documentLayout.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { MeetingDialog, MeetingPanel, MeetingStatusPill, MinutesPill, ResponsePill } from '../../components/docCentre/officeMeetings.jsx';
import { TASK_STATUS } from '../../components/docCentre/officeTasks.jsx';
import { day, dayTime } from '../../components/docCentre/officeShared.jsx';

const PAGE = 25;
const BOXES = { upcoming: 'Coming up', past: 'Past', organised: 'I run', actions: 'Action points' };

function ActionPoints({ onOpenTask }) {
  const [scope, setScope] = useState('mine');
  const [open, setOpen] = useState(true);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setRows(null);
    api.get('/doc-centre/meetings/action-points', { params: { box: scope, open }, _silent: true }).then((r) => setRows(r.data.data.rows)).catch((e) => { setRows([]); setError(errorText(e, 'Could not load the action points.')); });
  }, [scope, open]);
  return (
    <Stack spacing={1.5}>
      {error && <Alert severity="error">{error}</Alert>}
      <PillTabs value={`${scope}:${open}`} onChange={(k) => { const [s, o] = k.split(':'); setScope(s); setOpen(o === 'true'); }}
        tabs={[{ key: 'mine:true', label: 'Mine to do' }, { key: 'meetings:true', label: 'Outstanding from my meetings' }, { key: 'meetings:false', label: 'All from my meetings' }]} />
      <TableCard>
        {!rows ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !rows.length ? (
          <DocumentEmpty icon={GroupsIcon} title="No action points">When minutes are approved, each action point becomes a task for the person who must do it.</DocumentEmpty>
        ) : (
          <TableScroll>
            <Table size="small">
              <TableHead><TableRow><TableCell>Action</TableCell><TableCell>Meeting</TableCell><TableCell>By</TableCell><TableCell>Due</TableCell><TableCell>Progress</TableCell></TableRow></TableHead>
              <TableBody>
                {rows.map((t) => (
                  <TableRow key={t.id} hover onClick={() => onOpenTask(t.id)} sx={{ cursor: 'pointer' }}>
                    <TableCell sx={{ maxWidth: 300 }}><Typography noWrap fontWeight={800}>{t.title}</Typography><Typography variant="caption" color="text.secondary">{t.number}</Typography></TableCell>
                    <TableCell sx={{ maxWidth: 220 }}><Typography noWrap variant="body2">{t.meeting?.title || '—'}</Typography><Typography variant="caption" color="text.secondary">{t.meeting ? day(t.meeting.start) : ''}</Typography></TableCell>
                    <TableCell>{t.assignee?.name || '—'}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{t.overdue ? <TonePill style={{ label: `Overdue · ${day(t.dueDate)}`, color: 'error' }} /> : day(t.dueDate)}</TableCell>
                    <TableCell sx={{ minWidth: 150 }}>
                      <Stack direction="row" spacing={1} alignItems="center"><LinearProgress variant="determinate" value={t.progress} sx={{ flex: 1, height: 6, borderRadius: 3 }} /><TonePill style={TASK_STATUS[t.status] || TASK_STATUS.TODO} /></Stack>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableScroll>
        )}
      </TableCard>
    </Stack>
  );
}

export default function Meetings() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const box = params.get('box') || 'upcoming';
  const openId = params.get('open');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [scheduling, setScheduling] = useState(false);

  const load = useCallback(() => {
    if (box === 'actions') return;
    api.get('/doc-centre/meetings', { params: { box, q: q || undefined, page, pageSize: PAGE }, _silent: true })
      .then((r) => setData(r.data.data)).catch((e) => { setData({ rows: [], total: 0, counts: {} }); setError(errorText(e, 'Could not load the meetings.')); });
  }, [box, q, page]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);
  const setBox = (b) => { setPage(1); setData(null); setParams({ box: b }, { replace: true }); };
  const setOpen = (id) => { const next = new URLSearchParams(params); if (id) next.set('open', id); else next.delete('open'); setParams(next, { replace: true }); };
  const counts = data?.counts || {};

  return (
    <Stack spacing={2.5}>
      <PageHero icon={GroupsIcon} title="Meetings" subtitle="Schedule meetings, share the agenda, write and approve minutes, and follow the action points." art="calendar"
        actions={<ActionButton startIcon={<AddIcon />} onClick={() => setScheduling(true)}>Schedule a meeting</ActionButton>} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} sm={6}><StatCard icon={MailIcon} tone="warning" label="Invitations to answer" value={counts.invitations ?? '—'} onClick={() => setBox('upcoming')} /></Grid>
        <Grid item xs={12} sm={6}><StatCard icon={RateIcon} tone="info" label="Minutes to review" value={counts.minutesToReview ?? '—'} onClick={() => setBox('past')} /></Grid>
      </Grid>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
        <PillTabs value={box} onChange={setBox} tabs={Object.entries(BOXES).map(([key, label]) => ({ key, label }))} />
        {box !== 'actions' && <SearchField value={q} onChange={(v) => { setPage(1); setQ(v); }} placeholder="Search by title or number" />}
      </Stack>
      {box === 'actions' ? <ActionPoints onOpenTask={(id) => navigate(`/doc-centre/tasks?open=${id}`)} /> : (
        <TableCard>
          {!data ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !data.rows.length ? (
            <DocumentEmpty icon={GroupsIcon} title="No meetings here">{box === 'upcoming' ? 'Meetings you are invited to or organise appear here.' : 'Meetings that have taken place appear here with their minutes.'}</DocumentEmpty>
          ) : (
            <>
              <TableScroll>
                <Table size="small">
                  <TableHead><TableRow><TableCell>When</TableCell><TableCell>Meeting</TableCell><TableCell>Organiser</TableCell><TableCell>My reply</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                  <TableBody>
                    {data.rows.map((m) => (
                      <TableRow key={m.id} hover onClick={() => setOpen(m.id)} sx={{ cursor: 'pointer' }}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}><Typography fontWeight={800}>{dayTime(m.start)}</Typography><Typography variant="caption" color="text.secondary">{m.number}</Typography></TableCell>
                        <TableCell sx={{ maxWidth: 300 }}><Typography noWrap fontWeight={700}>{m.title}</Typography><Typography variant="caption" color="text.secondary" noWrap>{m.location || (m.onlineLink ? 'Online' : '')}</Typography></TableCell>
                        <TableCell>{m.organizer?.name || '—'}</TableCell>
                        <TableCell>{m.myResponse ? <ResponsePill value={m.myResponse} /> : '—'}</TableCell>
                        <TableCell><Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap><MeetingStatusPill m={m} />{m.minutesStatus !== 'NONE' && <MinutesPill value={m.minutesStatus} />}</Stack></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableScroll>
              <Paging page={page} total={data.total} pageSize={PAGE} onChange={setPage} noun="meeting" />
            </>
          )}
        </TableCard>
      )}
      <MeetingPanel id={openId} onClose={() => setOpen(null)} onChanged={load} />
      <MeetingDialog open={scheduling} onClose={() => setScheduling(false)} onDone={(m) => { setPage(1); setParams({ box: 'upcoming', ...(m?.id ? { open: m.id } : {}) }, { replace: true }); if (box === 'upcoming') load(); }} />
    </Stack>
  );
}

/*
 * Action Centre: everything waiting for me across E-Office — documents to sign,
 * tasks, appointment requests, correspondence, notices, service requests and
 * meetings — in one list, most urgent first. Each row opens the page where it
 * is done. "For information" shows unread E-Office notifications.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Box, CircularProgress, Grid, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import BoltIcon from '@mui/icons-material/BoltRounded';
import AlarmIcon from '@mui/icons-material/AlarmOutlined';
import PriorityIcon from '@mui/icons-material/PriorityHighRounded';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import { api } from '../../api/client.js';
import { PageHero, Picker, PillTabs, SearchField, StatCard, TableCard, TableScroll, TonePill } from '../../components/design/index.jsx';
import { DocumentEmpty } from '../../components/docCentre/documentLayout.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { PriorityPill } from '../../components/docCentre/officeTasks.jsx';
import { day, stamp } from '../../components/docCentre/officeShared.jsx';

export const CATEGORY = {
  SIGNING: { label: 'Signing', color: 'primary' },
  TASK: { label: 'Tasks', color: 'info' },
  APPOINTMENT: { label: 'Appointments', color: 'secondary' },
  CORRESPONDENCE: { label: 'Correspondence', color: 'warning' },
  NOTICE: { label: 'Notices', color: 'success' },
  SERVICE: { label: 'Service requests', color: 'info' },
  MEETING: { label: 'Meetings', color: 'secondary' },
  KNOWLEDGE: { label: 'Policies & SOPs', color: 'success' },
  RESOURCE: { label: 'Bookings', color: 'primary' },
  REVIEW: { label: 'Document reviews', color: 'warning' },
  VISITOR: { label: 'Visitors', color: 'error' },
  OPERATIONS: { label: 'Operations', color: 'warning' },
};
const KINDS = { ACTION: 'Needs action', INFO: 'For information' };

export default function ActionCentre() {
  const navigate = useNavigate();
  const [kind, setKind] = useState('ACTION');
  const [category, setCategory] = useState('ALL');
  const [overdue, setOverdue] = useState(false);
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setData(null);
    api.get('/doc-centre/action-centre', { params: { kind, category: category === 'ALL' ? undefined : category, overdue: overdue || undefined }, _silent: true })
      .then((r) => setData(r.data.data)).catch((e) => { setData({ items: [], counts: {} }); setError(errorText(e, 'Could not load the Action Centre.')); });
  }, [kind, category, overdue]);
  useEffect(() => { load(); }, [load]);

  const open = async (it) => {
    if (it.notificationId) await api.patch(`/notifications/${it.notificationId}`, { isRead: true }, { _silent: true }).catch(() => null);
    navigate(it.link);
  };
  const counts = data?.counts || {};
  const search = q.trim().toLowerCase();
  const items = (data?.items || []).filter((x) => !search || `${x.title} ${x.reference || ''} ${x.what || ''}`.toLowerCase().includes(search));

  return (
    <Stack spacing={2.5}>
      <PageHero icon={BoltIcon} title="Action Centre" subtitle="Everything waiting for you in E-Office, most urgent first." art="document" />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} sm={4}><StatCard icon={BoltIcon} label="Waiting for me" value={counts.total ?? '—'} onClick={() => { setKind('ACTION'); setOverdue(false); setCategory('ALL'); }} /></Grid>
        <Grid item xs={12} sm={4}><StatCard icon={AlarmIcon} tone="error" label="Overdue" value={counts.overdue ?? '—'} onClick={() => { setKind('ACTION'); setOverdue(true); }} /></Grid>
        <Grid item xs={12} sm={4}><StatCard icon={PriorityIcon} tone="warning" label="Urgent" value={counts.urgent ?? '—'} /></Grid>
      </Grid>
      <PillTabs value={kind} onChange={(k) => { setKind(k); setOverdue(false); }} tabs={Object.entries(KINDS).map(([key, label]) => ({ key, label, icon: key === 'INFO' ? InfoIcon : BoltIcon }))} />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        <SearchField value={q} onChange={setQ} placeholder="Search what is waiting" />
        <Picker label="Where from" value={category} onChange={setCategory}
          options={{ ALL: 'Everywhere', ...Object.fromEntries(Object.entries(CATEGORY).map(([k, c]) => [k, kind === 'ACTION' && counts[k] != null ? `${c.label} (${counts[k]})` : c.label])) }} />
      </Stack>
      {overdue && <Alert severity="warning" onClose={() => setOverdue(false)}>Showing overdue items only.</Alert>}
      <TableCard>
        {!data ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !items.length ? (
          <DocumentEmpty icon={BoltIcon} title={kind === 'ACTION' ? 'Nothing is waiting for you' : 'No unread updates'}>
            {kind === 'ACTION' ? 'Documents to sign, tasks, requests and meetings that need you will appear here.' : 'Updates from E-Office that you have not opened appear here.'}
          </DocumentEmpty>
        ) : (
          <TableScroll>
            <Table size="small">
              <TableHead><TableRow><TableCell>What</TableCell><TableCell>To do</TableCell><TableCell>From</TableCell><TableCell>Priority</TableCell><TableCell>Due</TableCell></TableRow></TableHead>
              <TableBody>
                {items.map((it) => (
                  <TableRow key={it.key} hover onClick={() => open(it)} sx={{ cursor: 'pointer' }}>
                    <TableCell sx={{ maxWidth: 340 }}>
                      <Typography noWrap fontWeight={800}>{it.title}</Typography>
                      <Typography variant="caption" color="text.secondary">{it.reference || stamp(it.at)}</Typography>
                    </TableCell>
                    <TableCell sx={{ maxWidth: 260 }}><Typography variant="body2" noWrap={it.kind === 'ACTION'}>{it.what}</Typography>{it.forUser && <Typography variant="caption" color="warning.main" fontWeight={800}>For {it.forUser} (you act for them)</Typography>}</TableCell>
                    <TableCell><TonePill style={CATEGORY[it.category] || CATEGORY.SIGNING} /></TableCell>
                    <TableCell><PriorityPill value={it.priority} /></TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {it.overdue ? <TonePill style={{ label: `Overdue · ${day(it.dueAt)}`, color: 'error' }} /> : it.dueAt ? day(it.dueAt) : <Typography variant="body2" color="text.secondary">—</Typography>}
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

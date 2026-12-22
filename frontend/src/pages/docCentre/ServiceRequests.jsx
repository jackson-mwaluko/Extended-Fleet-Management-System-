/*
 * My service requests: what I asked ICT, Administration, HR, Finance or Legal
 * for, and (for managers) requests waiting for my approval.
 */
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, CircularProgress, Grid, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import SupportIcon from '@mui/icons-material/SupportAgentOutlined';
import AddIcon from '@mui/icons-material/AddRounded';
import OpenIcon from '@mui/icons-material/PendingActionsOutlined';
import ReplyIcon from '@mui/icons-material/ReplyRounded';
import AlarmIcon from '@mui/icons-material/AlarmOutlined';
import { api } from '../../api/client.js';
import { ActionButton, PageHero, Paging, PillTabs, StatCard, TableCard, TableScroll } from '../../components/design/index.jsx';
import { DocumentEmpty } from '../../components/docCentre/documentLayout.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { PriorityPill } from '../../components/docCentre/officeTasks.jsx';
import { NewRequestDialog, RequestPanel, RequestStatusPill } from '../../components/docCentre/officeService.jsx';
import { stamp } from '../../components/docCentre/officeShared.jsx';

const PAGE = 25;
const BOXES = { mine: 'My requests', approve: 'To approve' };

export default function ServiceRequests() {
  const [params, setParams] = useSearchParams();
  const box = params.get('box') || 'mine';
  const openId = params.get('open');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(params.get('new') === '1');

  const load = useCallback(() => {
    setData(null);
    api.get('/doc-centre/service-requests', { params: { box, status: status || undefined, page, pageSize: PAGE }, _silent: true })
      .then((r) => setData(r.data.data)).catch((e) => { setData({ rows: [], total: 0, counts: {} }); setError(errorText(e, 'Could not load the requests.')); });
  }, [box, status, page]);
  useEffect(() => { load(); }, [load]);
  const setBox = (b) => { setPage(1); setStatus(''); setParams({ box: b }, { replace: true }); };
  const setOpen = (id) => { const next = new URLSearchParams(params); next.delete('new'); if (id) next.set('open', id); else next.delete('open'); setParams(next, { replace: true }); };
  const counts = data?.counts || {};

  return (
    <Stack spacing={2.5}>
      <PageHero icon={SupportIcon} title="Service requests" subtitle="Ask ICT, Administration, HR, Finance or Legal for what you need, and follow it to the end." art="document"
        actions={<ActionButton startIcon={<AddIcon />} onClick={() => setAsking(true)}>New request</ActionButton>} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      {box === 'mine' && (
        <Grid container spacing={2}>
          <Grid item xs={12} sm={4}><StatCard icon={OpenIcon} label="Open" value={counts.open ?? '—'} onClick={() => { setPage(1); setStatus('OPEN'); }} /></Grid>
          <Grid item xs={12} sm={4}><StatCard icon={ReplyIcon} tone="warning" label="Need my answer or check" value={counts.awaitingMe ?? '—'} /></Grid>
          <Grid item xs={12} sm={4}><StatCard icon={AlarmIcon} tone="error" label="Past their due time" value={counts.overdue ?? '—'} /></Grid>
        </Grid>
      )}
      <PillTabs value={box} onChange={setBox} tabs={Object.entries(BOXES).map(([key, label]) => ({ key, label }))} />
      <TableCard>
        {!data ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !data.rows.length ? (
          <DocumentEmpty icon={SupportIcon} title="No requests here">{box === 'approve' ? 'Requests from your team that need your approval appear here.' : 'Ask for an account, a letter, office supplies or legal advice with New request.'}</DocumentEmpty>
        ) : (
          <>
            <TableScroll>
              <Table size="small">
                <TableHead><TableRow><TableCell>Request</TableCell><TableCell>Department</TableCell>{box === 'approve' && <TableCell>From</TableCell>}<TableCell>Priority</TableCell><TableCell>Status</TableCell><TableCell>Handled by</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.rows.map((r) => (
                    <TableRow key={r.id} hover onClick={() => setOpen(r.id)} sx={{ cursor: 'pointer' }}>
                      <TableCell sx={{ maxWidth: 300 }}><Typography noWrap fontWeight={800}>{r.subject}</Typography><Typography variant="caption" color="text.secondary">{r.number} · {stamp(r.createdAt)}</Typography></TableCell>
                      <TableCell><Typography variant="body2">{r.departmentLabel}</Typography><Typography variant="caption" color="text.secondary">{r.categoryName}</Typography></TableCell>
                      {box === 'approve' && <TableCell>{r.requester?.name}</TableCell>}
                      <TableCell><PriorityPill value={r.priority} /></TableCell>
                      <TableCell><RequestStatusPill r={r} /></TableCell>
                      <TableCell>{r.assignee?.name || '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableScroll>
            <Paging page={page} total={data.total} pageSize={PAGE} onChange={setPage} noun="request" />
          </>
        )}
      </TableCard>
      <RequestPanel id={openId} onClose={() => setOpen(null)} onChanged={load} />
      <NewRequestDialog open={asking} onClose={() => setAsking(false)} onDone={(r) => { setPage(1); setStatus(''); setParams({ box: 'mine', open: r.id }, { replace: true }); if (box === 'mine') load(); }} />
    </Stack>
  );
}

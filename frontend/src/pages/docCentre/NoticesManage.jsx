/*
 * Write and manage notices: my drafts and sent notices, those waiting for my
 * approval and, for publishers, every notice in the company with reading and
 * acknowledgement statistics.
 */
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, CircularProgress, Grid, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import CampaignIcon from '@mui/icons-material/CampaignOutlined';
import AddIcon from '@mui/icons-material/AddRounded';
import SendIcon from '@mui/icons-material/SendOutlined';
import ReadIcon from '@mui/icons-material/DraftsOutlined';
import TaskIcon from '@mui/icons-material/TaskAltRounded';
import PendingIcon from '@mui/icons-material/PendingActionsOutlined';
import { api } from '../../api/client.js';
import { ActionButton, PageHero, Paging, PillTabs, StatCard, TableCard, TableScroll } from '../../components/design/index.jsx';
import { DocumentEmpty } from '../../components/docCentre/documentLayout.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { KindPill, NoticeDialog, NoticePanel, NoticeStatusPill } from '../../components/docCentre/officeNotices.jsx';
import { stamp } from '../../components/docCentre/officeShared.jsx';

const PAGE = 25;

export default function NoticesManage() {
  const [params, setParams] = useSearchParams();
  const box = params.get('box') || 'mine';
  const openId = params.get('open');
  const [opts, setOpts] = useState(null);
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');
  const [writing, setWriting] = useState(false);

  useEffect(() => { api.get('/doc-centre/notices/options', { _silent: true }).then((r) => setOpts(r.data.data)).catch(() => setOpts({})); }, []);
  const load = useCallback(() => {
    setData(null);
    api.get('/doc-centre/notices/manage', { params: { box, page, pageSize: PAGE }, _silent: true })
      .then((r) => setData(r.data.data)).catch((e) => { setData({ rows: [], total: 0 }); setError(errorText(e, 'Could not load the list.')); });
  }, [box, page]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (opts?.isPublisher) api.get('/doc-centre/notices/stats', { _silent: true }).then((r) => setStats(r.data.data)).catch(() => null);
  }, [opts]);
  const setBox = (b) => { setPage(1); setParams({ box: b }, { replace: true }); };
  const setOpen = (id) => { const next = new URLSearchParams(params); if (id) next.set('open', id); else next.delete('open'); setParams(next, { replace: true }); };
  const tabs = [{ key: 'mine', label: 'Written by me' }, { key: 'approve', label: 'To approve' }, ...(opts?.isPublisher ? [{ key: 'company', label: 'All in the company' }] : [])];

  return (
    <Stack spacing={2.5}>
      <PageHero icon={CampaignIcon} title="Memos & circulars" subtitle="Write a memo, directive, circular or announcement, follow its approval and see who has read it." art="document"
        actions={<ActionButton startIcon={<AddIcon />} onClick={() => setWriting(true)}>Write</ActionButton>} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      {stats && (
        <Grid container spacing={2}>
          <Grid item xs={6} md={3}><StatCard icon={SendIcon} label="Published (90 days)" value={stats.published} /></Grid>
          <Grid item xs={6} md={3}><StatCard icon={ReadIcon} tone="info" label="Read rate" value={stats.readRate == null ? '—' : `${stats.readRate}%`} /></Grid>
          <Grid item xs={6} md={3}><StatCard icon={TaskIcon} tone="success" label="Acknowledged" value={stats.acknowledgementRate == null ? '—' : `${stats.acknowledgementRate}%`} /></Grid>
          <Grid item xs={6} md={3}><StatCard icon={PendingIcon} tone="warning" label="Acknowledgements outstanding" value={stats.pendingAcknowledgements} /></Grid>
        </Grid>
      )}
      <PillTabs value={box} onChange={setBox} tabs={tabs} />
      <TableCard>
        {!data ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !data.rows.length ? (
          <DocumentEmpty icon={CampaignIcon} title="Nothing here">{box === 'approve' ? 'Notices sent to you for approval appear here.' : 'Write a memo or circular to start.'}</DocumentEmpty>
        ) : (
          <>
            <TableScroll>
              <Table size="small">
                <TableHead><TableRow><TableCell>Notice</TableCell><TableCell>Kind</TableCell><TableCell>Status</TableCell><TableCell>{box === 'mine' ? 'Approver' : 'Writer'}</TableCell><TableCell align="right">Read</TableCell><TableCell align="right">Acknowledged</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.rows.map((n) => (
                    <TableRow key={n.id} hover onClick={() => setOpen(n.id)} sx={{ cursor: 'pointer' }}>
                      <TableCell sx={{ maxWidth: 320 }}><Typography noWrap fontWeight={800}>{n.title}</Typography><Typography variant="caption" color="text.secondary">{n.number} · {stamp(n.publishedAt || n.publishAt)}</Typography></TableCell>
                      <TableCell><KindPill kind={n.kind} /></TableCell>
                      <TableCell><NoticeStatusPill status={n.status} expired={n.expired} /></TableCell>
                      <TableCell>{(box === 'mine' ? n.approver?.name : n.author?.name) || '—'}</TableCell>
                      <TableCell align="right">{n.reached ? `${n.read} / ${n.reached}` : '—'}</TableCell>
                      <TableCell align="right">{n.requiresAck && n.reached ? `${n.acknowledged} / ${n.reached}` : '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableScroll>
            <Paging page={page} total={data.total} pageSize={PAGE} onChange={setPage} noun="notice" />
          </>
        )}
      </TableCard>
      <NoticePanel id={openId} onClose={() => setOpen(null)} onChanged={load} />
      <NoticeDialog open={writing} onClose={() => setWriting(false)} onDone={(n) => { setPage(1); setParams({ box: 'mine', ...(n?.id ? { open: n.id } : {}) }, { replace: true }); if (box === 'mine') load(); }} />
    </Stack>
  );
}

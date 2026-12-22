/*
 * Notices: the memos, circulars, directives and announcements published to me,
 * newest first. Those that ask for it are acknowledged here.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Box, Card, CircularProgress, Grid, Stack, Typography } from '@mui/material';
import CampaignIcon from '@mui/icons-material/CampaignOutlined';
import MarkIcon from '@mui/icons-material/MarkEmailUnreadOutlined';
import TaskIcon from '@mui/icons-material/TaskAltRounded';
import EditIcon from '@mui/icons-material/EditNoteRounded';
import { api } from '../../api/client.js';
import { ActionButton, PageHero, Paging, PillTabs, SearchField, StatCard, TonePill } from '../../components/design/index.jsx';
import { DocumentEmpty } from '../../components/docCentre/documentLayout.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { KindPill, NoticePanel } from '../../components/docCentre/officeNotices.jsx';
import { stamp } from '../../components/docCentre/officeShared.jsx';

const PAGE = 20;
const BOXES = { all: 'All', unread: 'Unread', pending: 'To acknowledge' };

export default function Notices() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const box = params.get('box') || 'all';
  const openId = params.get('open');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api.get('/doc-centre/notices', { params: { box, q: q || undefined, page, pageSize: PAGE }, _silent: true })
      .then((r) => setData(r.data.data)).catch((e) => { setData({ rows: [], total: 0, counts: {} }); setError(errorText(e, 'Could not load the notices.')); });
  }, [box, q, page]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);
  const setBox = (b) => { setPage(1); setParams({ box: b }, { replace: true }); };
  const setOpen = (id) => { const next = new URLSearchParams(params); if (id) next.set('open', id); else next.delete('open'); setParams(next, { replace: true }); };
  const counts = data?.counts || {};

  return (
    <Stack spacing={2.5}>
      <PageHero icon={CampaignIcon} title="Notices" subtitle="Memos, circulars, directives and announcements for you." art="document"
        actions={<ActionButton startIcon={<EditIcon />} onClick={() => navigate('/doc-centre/notices/manage')}>Write or manage</ActionButton>} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} sm={6}><StatCard icon={MarkIcon} tone="info" label="Unread" value={counts.unread ?? '—'} onClick={() => setBox('unread')} /></Grid>
        <Grid item xs={12} sm={6}><StatCard icon={TaskIcon} tone="warning" label="Waiting for my acknowledgement" value={counts.pending ?? '—'} onClick={() => setBox('pending')} /></Grid>
      </Grid>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
        <PillTabs value={box} onChange={setBox} tabs={Object.entries(BOXES).map(([key, label]) => ({ key, label, count: key === 'unread' ? counts.unread ?? null : key === 'pending' ? counts.pending ?? null : null }))} />
        <SearchField value={q} onChange={(v) => { setPage(1); setQ(v); }} placeholder="Search by title or number" />
      </Stack>
      {!data ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !data.rows.length ? (
        <Card variant="outlined" sx={{ borderRadius: '18px' }}><DocumentEmpty icon={CampaignIcon} title="No notices here">When management publishes a memo or announcement for you, it appears here.</DocumentEmpty></Card>
      ) : (
        <Stack spacing={1.25}>
          {data.rows.map((n) => (
            <Card key={n.id} variant="outlined" onClick={() => setOpen(n.id)} sx={{ p: 2, borderRadius: '16px', cursor: 'pointer', borderLeft: 4, borderLeftColor: n.mine?.readAt ? 'divider' : 'primary.main', '&:hover': { bgcolor: 'action.hover' } }}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 0.5 }}>
                <KindPill kind={n.kind} />
                {n.requiresAck && !n.mine?.acknowledgedAt && <TonePill style={{ label: 'Acknowledge', color: 'warning' }} />}
                {n.requiresAck && n.mine?.acknowledgedAt && <TonePill style={{ label: 'Acknowledged', color: 'success' }} />}
                <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>{n.number} · {stamp(n.publishedAt)}</Typography>
              </Stack>
              <Typography fontWeight={n.mine?.readAt ? 700 : 900} sx={{ fontSize: 17 }}>{n.title}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{n.body}</Typography>
              <Typography variant="caption" color="text.secondary">From {n.author?.name || '—'}</Typography>
            </Card>
          ))}
          <Paging page={page} total={data.total} pageSize={PAGE} onChange={setPage} noun="notice" />
        </Stack>
      )}
      <NoticePanel id={openId} onClose={() => setOpen(null)} onChanged={load} />
    </Stack>
  );
}

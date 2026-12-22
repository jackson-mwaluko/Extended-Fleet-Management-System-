/*
 * Knowledge centre library: the company's policies, SOPs, handbook,
 * guidelines, training material, forms, templates, directives and FAQs that
 * are for me, searchable, with what I still have to acknowledge.
 * ?category=POLICY narrows it (the menu's Company Policies, SOPs …).
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Box, CircularProgress, Grid, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import BookIcon from '@mui/icons-material/MenuBookOutlined';
import TaskIcon from '@mui/icons-material/TaskAltOutlined';
import EditIcon from '@mui/icons-material/EditNoteOutlined';
import { api } from '../../api/client.js';
import { ActionButton, PageHero, Picker, PillTabs, SearchField, StatCard, TableCard, TableScroll, TonePill } from '../../components/design/index.jsx';
import { DocumentEmpty } from '../../components/docCentre/documentLayout.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { KB_CATEGORY, KnowledgePanel } from '../../components/docCentre/officeKnowledge.jsx';
import { day } from '../../components/docCentre/officeShared.jsx';

export default function Knowledge() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const category = params.get('category') || '';
  const pending = params.get('pending') === 'true';
  const openId = params.get('open');
  const [q, setQ] = useState('');
  const [tag, setTag] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [canAuthor, setCanAuthor] = useState(false);

  const load = useCallback(() => {
    setData(null);
    api.get('/doc-centre/knowledge', { params: { category: category || undefined, q: q || undefined, pending: pending ? 'true' : undefined, tag: tag || undefined }, _silent: true })
      .then((r) => setData(r.data.data)).catch((e) => { setData({ rows: [], counts: {}, tags: [] }); setError(errorText(e, 'Could not load the library.')); });
  }, [category, q, pending, tag]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);
  useEffect(() => { api.get('/doc-centre/knowledge/options', { _silent: true }).then((r) => setCanAuthor(!!r.data.data.canAuthor)).catch(() => null); }, []);
  const update = (patch) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k); }
    setParams(next, { replace: true });
  };
  const tabs = [{ key: '', label: 'Everything' }, ...Object.entries(KB_CATEGORY).map(([key, label]) => ({ key, label }))];

  return (
    <Stack spacing={2.5}>
      <PageHero icon={BookIcon} title={category ? KB_CATEGORY[category] || 'Knowledge centre' : 'Knowledge centre'} subtitle="Policies, procedures, the employee handbook, forms and guidance that apply to you — always the current version." art="document"
        actions={canAuthor ? <ActionButton startIcon={<EditIcon />} onClick={() => navigate('/doc-centre/knowledge/manage')}>Manage documents</ActionButton> : null} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Grid container spacing={2}>
        <Grid item xs={12} sm={6}><StatCard icon={TaskIcon} tone="warning" label="To read and acknowledge" value={data ? data.pendingAck : '—'} onClick={() => update({ pending: pending ? '' : 'true' })} hint={pending ? 'Showing only these — click to show all' : 'Click to show only these'} /></Grid>
        <Grid item xs={12} sm={6}><StatCard icon={BookIcon} label="Documents for you" value={data ? Object.values(data.counts || {}).reduce((a, b) => a + b, 0) : '—'} /></Grid>
      </Grid>
      <PillTabs value={category} onChange={(c) => update({ category: c })} tabs={tabs} />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        <SearchField value={q} onChange={setQ} placeholder="Search titles and text" sx={{ flex: 1 }} />
        {!!data?.tags?.length && <Picker label="Tag" value={tag} onChange={setTag} options={{ '': 'All tags', ...Object.fromEntries(data.tags.map((t) => [t, t])) }} />}
      </Stack>
      <TableCard>
        {!data ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !data.rows.length ? (
          <DocumentEmpty icon={BookIcon} title={pending ? 'Nothing to acknowledge' : 'Nothing here yet'}>{pending ? 'You have acknowledged everything that asks for it.' : 'Published documents for you appear here.'}</DocumentEmpty>
        ) : (
          <TableScroll>
            <Table size="small">
              <TableHead><TableRow><TableCell>Document</TableCell><TableCell>Kind</TableCell><TableCell>Version</TableCell><TableCell>Takes effect</TableCell><TableCell>You</TableCell></TableRow></TableHead>
              <TableBody>
                {data.rows.map((d) => (
                  <TableRow key={d.id} hover onClick={() => update({ open: d.id })} sx={{ cursor: 'pointer' }}>
                    <TableCell sx={{ maxWidth: 360 }}><Typography noWrap fontWeight={800}>{d.title}</Typography><Typography variant="caption" color="text.secondary" noWrap component="div">{d.number}{d.summary ? ` · ${d.summary}` : ''}</Typography></TableCell>
                    <TableCell>{KB_CATEGORY[d.category]}</TableCell>
                    <TableCell>{d.publishedVersion}</TableCell>
                    <TableCell>{day(d.effectiveDate)}</TableCell>
                    <TableCell>{d.ack ? <TonePill style={d.ack.pending ? { label: 'To acknowledge', color: 'warning' } : { label: 'Acknowledged', color: 'success' }} /> : '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableScroll>
        )}
      </TableCard>
      <KnowledgePanel id={openId} onClose={() => update({ open: '' })} onChanged={load} onOpen={(id) => update({ open: id })} />
    </Stack>
  );
}

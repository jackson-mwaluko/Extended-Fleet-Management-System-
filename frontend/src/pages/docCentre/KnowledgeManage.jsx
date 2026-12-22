/*
 * Managing knowledge documents: mine (owner or writer), those waiting for my
 * publication approval, and (approvers) every document of the company, with
 * reviews coming due.
 */
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, CircularProgress, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import EditIcon from '@mui/icons-material/EditNoteOutlined';
import AddIcon from '@mui/icons-material/AddRounded';
import { api } from '../../api/client.js';
import { ActionButton, PageHero, PillTabs, SearchField, TableCard, TableScroll, TonePill } from '../../components/design/index.jsx';
import { DocumentEmpty } from '../../components/docCentre/documentLayout.jsx';
import { errorText } from '../../components/docCentre/docUi.jsx';
import { KB_CATEGORY, KbStatusPill, KnowledgeDialog, KnowledgePanel, VersionDialog } from '../../components/docCentre/officeKnowledge.jsx';
import { day, stamp } from '../../components/docCentre/officeShared.jsx';

export default function KnowledgeManage() {
  const [params, setParams] = useSearchParams();
  const box = params.get('box') || 'mine';
  const openId = params.get('open');
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const [options, setOptions] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [versioning, setVersioning] = useState(null);
  const [tick, setTick] = useState(0);

  const load = useCallback(() => {
    setData(null);
    api.get('/doc-centre/knowledge/manage', { params: { box, q: q || undefined }, _silent: true })
      .then((r) => setData(r.data.data)).catch((e) => { setData({ rows: [] }); setError(errorText(e, 'Could not load the documents.')); });
  }, [box, q]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);
  useEffect(() => { api.get('/doc-centre/knowledge/options', { _silent: true }).then((r) => setOptions(r.data.data)).catch(() => null); }, [tick]);
  const setOpen = (id) => { const next = new URLSearchParams(params); if (id) next.set('open', id); else next.delete('open'); setParams(next, { replace: true }); };
  const boxes = [{ key: 'mine', label: 'Mine' }, { key: 'approve', label: 'To approve' }, ...(options?.isApprover ? [{ key: 'company', label: 'All documents' }] : [])];
  const changed = () => { load(); setTick((t) => t + 1); };

  return (
    <Stack spacing={2.5}>
      <PageHero icon={EditIcon} title="Manage knowledge documents" subtitle="Write policies, SOPs and guidance, send them for publication approval, publish new versions and see who has acknowledged them." art="document"
        actions={options?.canAuthor ? <ActionButton startIcon={<AddIcon />} onClick={() => setEditing('new')}>New document</ActionButton> : null} />
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} justifyContent="space-between">
        <PillTabs value={box} onChange={(b) => setParams({ box: b }, { replace: true })} tabs={boxes} />
        <SearchField value={q} onChange={setQ} placeholder="Search" sx={{ minWidth: 240 }} />
      </Stack>
      <TableCard>
        {!data ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !data.rows.length ? (
          <DocumentEmpty icon={EditIcon} title="No documents here">{box === 'approve' ? 'Documents sent for your publication approval appear here.' : 'Start a policy, SOP or guideline with New document.'}</DocumentEmpty>
        ) : (
          <TableScroll>
            <Table size="small">
              <TableHead><TableRow><TableCell>Document</TableCell><TableCell>Kind</TableCell><TableCell>Owner</TableCell><TableCell>Status</TableCell><TableCell>Latest version</TableCell><TableCell>Review by</TableCell></TableRow></TableHead>
              <TableBody>
                {data.rows.map((d) => (
                  <TableRow key={d.id} hover onClick={() => setOpen(d.id)} sx={{ cursor: 'pointer' }}>
                    <TableCell sx={{ maxWidth: 320 }}><Typography noWrap fontWeight={800}>{d.title}</Typography><Typography variant="caption" color="text.secondary">{d.number} · changed {stamp(d.updatedAt)}</Typography></TableCell>
                    <TableCell>{KB_CATEGORY[d.category]}</TableCell>
                    <TableCell>{d.owner?.name}</TableCell>
                    <TableCell><KbStatusPill status={d.status} /></TableCell>
                    <TableCell>{d.latest ? <Stack direction="row" spacing={0.75} alignItems="center"><Typography variant="body2">v{d.latest.version}</Typography><KbStatusPill status={d.latest.status} /></Stack> : '—'}</TableCell>
                    <TableCell>{d.reviewDue ? <TonePill style={{ label: day(d.reviewDate), color: 'warning' }} /> : day(d.reviewDate)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableScroll>
        )}
      </TableCard>
      <KnowledgePanel key={`${openId}-${tick}`} id={openId} options={options} onClose={() => setOpen(null)} onChanged={changed} onOpen={setOpen} onEdit={setEditing} onVersion={setVersioning} />
      <KnowledgeDialog open={!!editing} doc={editing === 'new' ? null : editing} options={options} onClose={() => setEditing(null)} onDone={(d) => { changed(); setOpen(d.id); }} />
      <VersionDialog open={!!versioning} doc={versioning} onClose={() => setVersioning(null)} onDone={() => changed()} />
    </Stack>
  );
}

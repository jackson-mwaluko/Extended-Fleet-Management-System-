/*
 * Document Search (E-Office spec §16): one search over documents for signing,
 * letters I wrote, correspondence, memos, meetings, tasks, policies and
 * service requests — only what the person may open, as each page shows it.
 * An exact reference number comes first.
 */
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import SearchIcon from '@mui/icons-material/ManageSearchOutlined';
import { api } from '../../api/client.js';
import { PageHero, Paging, PillTabs, SearchField, TableCard, TonePill } from '../../components/design/index.jsx';
import { errorText, pretty } from '../../components/docCentre/docUi.jsx';
import { DocumentEmpty } from '../../components/docCentre/documentLayout.jsx';
import { day } from '../../components/docCentre/officeShared.jsx';

function Result({ r, label, onOpen }) {
  return (
    <Box onClick={onOpen} sx={{ px: 2.5, py: 1.5, cursor: 'pointer', borderTop: 1, borderColor: 'divider', '&:hover': { bgcolor: 'action.hover' } }}>
      <Stack direction="row" spacing={1} alignItems="center">
        <Typography fontWeight={800} sx={{ flex: 1, minWidth: 0 }} noWrap>{r.title}</Typography>
        {label && <TonePill style={{ label, color: 'info' }} />}
      </Stack>
      <Typography variant="caption" color="text.secondary" component="div" noWrap>
        {[r.ref, r.status && pretty(r.status), r.date && day(r.date)].filter(Boolean).join(' · ')}
      </Typography>
      {r.snippet && <Typography variant="body2" color="text.secondary" noWrap>{r.snippet}</Typography>}
    </Box>
  );
}

export default function Search() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') || '';
  const type = params.get('type') || '';
  const page = Number(params.get('page')) || 1;
  const [text, setText] = useState(q);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const go = (next) => setParams(Object.fromEntries(Object.entries({ q, type, page: '', ...next }).filter(([, v]) => v)), { replace: true });

  useEffect(() => { setText(q); }, [q]);
  useEffect(() => {
    const t = setTimeout(() => { if (text.trim() !== q) go({ q: text.trim(), page: '' }); }, 400);
    return () => clearTimeout(t);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (q.length < 2) { setData(null); setError(''); return; }
    setData('loading');
    api.get('/doc-centre/search', { params: { q, type: type || undefined, page: type ? page : undefined }, _silent: true })
      .then((r) => { setData(r.data.data); setError(''); })
      .catch((e) => { setData(null); setError(errorText(e, 'Could not search.')); });
  }, [q, type, page]);

  const ready = data && data !== 'loading';
  const tabs = ready ? [{ key: '', label: 'Everything' }, ...Object.entries(data.types).map(([key, label]) => ({ key, label }))] : [];
  const group = ready && type ? data.groups[0] : null;

  return (
    <Stack spacing={2.5}>
      <PageHero icon={SearchIcon} title="Document Search" subtitle="Find letters, documents, memos, minutes, tasks, policies and requests by title or reference number." art="document" />
      <SearchField value={text} onChange={setText} placeholder="Title, subject or reference number" sx={{ maxWidth: 640 }} />
      {error && <Alert severity="error">{error}</Alert>}
      {ready && <PillTabs value={type} onChange={(k) => go({ type: k, page: '' })} tabs={tabs} />}

      {q.length < 2 ? (
        <TableCard><DocumentEmpty icon={SearchIcon} title="Search E-Office">Type at least two letters, or a reference number such as a letter or task number.</DocumentEmpty></TableCard>
      ) : data === 'loading' ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !ready ? null : !data.total ? (
        <TableCard><DocumentEmpty icon={SearchIcon} title="Nothing found">Nothing you can open matches “{data.q}”.</DocumentEmpty></TableCard>
      ) : group ? (
        <TableCard>
          <Typography sx={{ px: 2.5, py: 1.5, fontWeight: 900 }}>{group.label}</Typography>
          {group.rows.map((r) => <Result key={r.id} r={r} onOpen={() => navigate(r.link)} />)}
          <Paging page={data.page} total={group.total} pageSize={data.pageSize} onChange={(p) => go({ page: String(p) })} noun="result" />
        </TableCard>
      ) : (
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">{data.total} result{data.total === 1 ? '' : 's'} for “{data.q}”.</Typography>
          {data.groups.filter((g) => g.total).map((g) => (
            <TableCard key={g.type}>
              <Stack direction="row" alignItems="center" sx={{ px: 2.5, py: 1.25 }}>
                <Typography sx={{ fontWeight: 900, flex: 1 }}>{g.label} <Typography component="span" color="text.secondary">({g.total})</Typography></Typography>
                {g.total > g.rows.length && <Button size="small" onClick={() => go({ type: g.type })} sx={{ textTransform: 'none', fontWeight: 800 }}>See all {g.total}</Button>}
              </Stack>
              {g.rows.map((r) => <Result key={r.id} r={r} onOpen={() => navigate(r.link)} />)}
            </TableCard>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

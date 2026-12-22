/*
 * E-Office audit log (spec §2 Administration → Audit Logs): who did what in
 * E-Office and when — signing, letters, correspondence, tasks, appointments,
 * notices, meetings, the service desk, resources, knowledge, visitors and
 * settings — for the viewer's companies. Read only.
 */
import { useEffect, useState } from 'react';
import { Alert, Box, CircularProgress, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import AuditIcon from '@mui/icons-material/FactCheckOutlined';
import { api } from '../../api/client.js';
import { Facts, PageHero, Paging, Picker, SearchField, SidePanel, TableCard, TableScroll, TonePill } from '../../components/design/index.jsx';
import { errorText, pretty } from '../../components/docCentre/docUi.jsx';
import { DocumentEmpty } from '../../components/docCentre/documentLayout.jsx';
import { stamp } from '../../components/docCentre/officeShared.jsx';

const PAGE = 50;
const iso = (d) => d.toISOString().slice(0, 10);

function Detail({ value }) {
  if (!value) return null;
  return (
    <Box component="pre" sx={{ m: 0, p: 1.5, bgcolor: 'action.hover', borderRadius: 2, fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 420, overflow: 'auto' }}>
      {JSON.stringify(value, null, 2)}
    </Box>
  );
}

export default function AuditLog() {
  const [filters, setFilters] = useState(() => ({ from: iso(new Date(Date.now() - 30 * 86400000)), to: iso(new Date()), area: '', q: '' }));
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);

  useEffect(() => { const t = setTimeout(() => { setFilters((f) => ({ ...f, q: q.trim() })); setPage(1); }, 400); return () => clearTimeout(t); }, [q]);
  useEffect(() => {
    setData(null);
    api.get('/doc-centre/audit', { params: { ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), page, pageSize: PAGE }, _silent: true })
      .then((r) => { setData(r.data.data); setError(''); })
      .catch((e) => { setData({ rows: [], total: 0, areas: [] }); setError(errorText(e, 'Could not load the audit log.')); });
  }, [filters, page]);

  const set = (k) => (v) => { setFilters((f) => ({ ...f, [k]: v })); setPage(1); };
  const [areas, setAreas] = useState([]);
  useEffect(() => { if (data?.areas?.length) setAreas(data.areas); }, [data]);

  return (
    <Stack spacing={2.5}>
      <PageHero icon={AuditIcon} title="Audit Logs" subtitle="Who did what in E-Office, and when." art="document" />
      {error && <Alert severity="error">{error}</Alert>}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5}>
        <TextField size="small" type="date" label="From" value={filters.from} onChange={(e) => set('from')(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField size="small" type="date" label="To" value={filters.to} onChange={(e) => set('to')(e.target.value)} InputLabelProps={{ shrink: true }} />
        <Picker label="Area" value={filters.area} onChange={set('area')} options={{ '': 'All areas', ...Object.fromEntries(areas.map((a) => [a, a])) }} />
        <SearchField value={q} onChange={setQ} placeholder="Action or record id" />
      </Stack>
      <TableCard>
        {!data ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : !data.rows.length ? (
          <DocumentEmpty icon={AuditIcon} title="No activity">Nothing was recorded for these filters.</DocumentEmpty>
        ) : (
          <>
            <TableScroll>
              <Table size="small">
                <TableHead><TableRow><TableCell>When</TableCell><TableCell>Who</TableCell><TableCell>What</TableCell><TableCell>Area</TableCell><TableCell>Record</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.rows.map((r) => (
                    <TableRow key={r.id} hover onClick={() => setOpen(r)} sx={{ cursor: 'pointer' }}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{stamp(r.at)}</TableCell>
                      <TableCell><Typography fontWeight={800} noWrap>{r.by?.name || 'System'}</Typography>{r.by?.role && <Typography variant="caption" color="text.secondary">{pretty(r.by.role)}</Typography>}</TableCell>
                      <TableCell>{pretty(r.action)}</TableCell>
                      <TableCell><TonePill style={{ label: r.area, color: 'info' }} /></TableCell>
                      <TableCell sx={{ maxWidth: 200 }}><Typography variant="caption" color="text.secondary" noWrap component="div">{r.entityId || '—'}</Typography></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableScroll>
            <Paging page={page} total={data.total} pageSize={PAGE} onChange={setPage} noun="entry" />
          </>
        )}
      </TableCard>
      <SidePanel open={!!open} onClose={() => setOpen(null)} title={open ? pretty(open.action) : ''}>
        {open && (
          <Stack spacing={2}>
            <Facts rows={[['When', stamp(open.at)], ['Who', open.by ? `${open.by.name} (${pretty(open.by.role)})` : 'System'], ['Area', open.area], ['Record', open.entity], ['Record id', open.entityId], ['IP address', open.ipAddress]]} />
            <Detail value={open.detail} />
          </Stack>
        )}
      </SidePanel>
    </Stack>
  );
}

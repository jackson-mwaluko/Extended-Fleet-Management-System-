/*
 * Finance → Accounting export: map FleetOps postings to the company's GL
 * codes, preview the period's double-entry journal, and export it (Excel or
 * CSV) for the accounting / ERP system. Exported documents are remembered
 * and left out of later exports, so nothing is posted twice.
 */
import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, Grid, IconButton, InputAdornment, LinearProgress, Stack, TextField, Tooltip, Typography, useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import BookIcon from '@mui/icons-material/MenuBookOutlined';
import RefreshIcon from '@mui/icons-material/RefreshRounded';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import CsvIcon from '@mui/icons-material/TextSnippetOutlined';
import ReprintIcon from '@mui/icons-material/PrintOutlined';
import DocIcon from '@mui/icons-material/DescriptionOutlined';
import LinesIcon from '@mui/icons-material/ReorderRounded';
import BalanceIcon from '@mui/icons-material/BalanceRounded';
import DoneIcon from '@mui/icons-material/DoneAllRounded';
import CheckIcon from '@mui/icons-material/CheckCircleRounded';
import WarnIcon from '@mui/icons-material/ErrorOutlineRounded';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import JournalIcon from '@mui/icons-material/ListAltOutlined';
import CodeIcon from '@mui/icons-material/AccountTreeOutlined';
import HistoryIcon from '@mui/icons-material/HistoryRounded';
import SearchIcon from '@mui/icons-material/SearchRounded';
import SaveIcon from '@mui/icons-material/SaveOutlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import {
  errorText, fmt, fmtDate, isoDay, usePeriod,
} from './_ui.jsx';
import {
  CountPills, DateField, KpiCard, ModernTable, PageHeader, PresetPills, SegmentTabs, actionButtonSx, cardSx, iconButtonSx, pageFieldSx,
} from './modernUi.jsx';

const EDIT = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO'];
const DOC_LABEL = {
  INVOICE: 'Invoice', RECEIPT: 'Customer receipt', BILL: 'Supplier bill', SUPPLIER_BILL: 'Supplier bill', PAYMENT: 'Supplier payment', SUPPLIER_PAYMENT: 'Supplier payment',
  EXPENSE: 'Expense', FIN_EXPENSE: 'Expense', TRANSFER: 'Transfer', CASH: 'Cash movement', FUEL: 'Fuel', TRIP_EXPENSE: 'Trip expense', REVERSAL: 'Reversal',
};
const DOC_COLOUR = ['#3b82f6', '#22c55e', '#f97316', '#8b5cf6', '#ef4444', '#14b8a6', '#eab308', '#ec4899', '#64748b'];
const docType = (doc) => String(doc || '').split(':')[0];
const pretty = (k) => DOC_LABEL[k] || k.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (x) => x.toUpperCase());

/** One line of the pre-export checklist. */
function CheckRow({ ok, title, detail }) {
  return (
    <Stack direction="row" spacing={1.25} alignItems="flex-start" sx={{ py: 1 }}>
      {ok ? <CheckIcon sx={{ color: 'success.main', mt: 0.1 }} /> : <WarnIcon sx={{ color: 'warning.main', mt: 0.1 }} />}
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="body2" fontWeight={800}>{title}</Typography>
        {detail && <Typography variant="caption" color="text.secondary" component="div">{detail}</Typography>}
      </Box>
    </Stack>
  );
}

export default function AccountingExport() {
  const { toast } = useToast();
  const { user } = useAuth();
  const theme = useTheme();
  const canEdit = EDIT.includes(user?.role);
  const { period, setPeriod, params } = usePeriod('last');
  const gl = useApiData('/finance/gl-mappings');
  const journal = useApiData('/finance/journal', { params: { from: params.from, to: params.to } });
  const batches = useApiData('/finance/journal/batches');
  const [codes, setCodes] = useState([]);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState('journal');
  const [docView, setDocView] = useState('all');
  const [q, setQ] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(false);
  useEffect(() => { if (gl.data) setCodes(gl.data); }, [gl.data]);
  const j = journal.data;
  const dirty = JSON.stringify(codes) !== JSON.stringify(gl.data || []);

  const saveCodes = async () => {
    setSaving(true);
    try {
      await api.put('/finance/gl-mappings', { mappings: codes }, { _silent: true });
      toast.success('GL codes saved');
      gl.refresh(); journal.refresh();
    } catch (e) { toast.error(errorText(e, 'Could not save')); } finally { setSaving(false); }
  };
  const download = async (format, reprint = false) => {
    try {
      const res = await api.get('/finance/journal/export', { params: { from: params.from, to: params.to, format, ...(reprint ? { includeExported: 'true' } : {}) }, responseType: 'blob', _silent: true });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url; a.download = `journal-${isoDay()}.${format === 'csv' ? 'csv' : 'xlsx'}`;
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
      toast.success(reprint ? 'Journal re-printed (not marked as exported again)' : 'Journal exported; these documents will not be exported again');
      journal.refresh(); batches.refresh();
    } catch (e) {
      // Blob error bodies need reading as text.
      let msg = 'Export failed';
      try { msg = JSON.parse(await e.response.data.text()).message || msg; } catch { /* keep default */ }
      toast.error(msg);
    }
  };

  const lines = (j?.lines || []).map((l, i) => ({ ...l, _k: `${l.doc}-${i}`, type: docType(l.doc) }));
  const missing = j?.missing || [];
  const unbalanced = j?.unbalanced || [];
  const hasLines = lines.length > 0;
  const ready = hasLines && !missing.length && !unbalanced.length;
  const labelOf = new Map((gl.data || []).map((c) => [c.key, c.label]));
  const types = [...new Set(lines.map((l) => l.type))];
  const colourOf = (tp) => DOC_COLOUR[Math.max(0, types.indexOf(tp)) % DOC_COLOUR.length];
  const docsOf = (list) => new Set(list.map((l) => l.doc)).size;
  const docViews = [['all', 'All documents', 'primary', docsOf(lines)], ...types.map((tp) => [tp, pretty(tp), 'primary', docsOf(lines.filter((l) => l.type === tp))])];
  const needle = q.trim().toLowerCase();
  const shownLines = lines.filter((l) => (docView === 'all' || l.type === docView) && (!needle || `${l.memo} ${l.glCode} ${l.glName || ''}`.toLowerCase().includes(needle)));
  const shownTotals = shownLines.reduce((x, l) => ({ debit: x.debit + Number(l.debit || 0), credit: x.credit + Number(l.credit || 0) }), { debit: 0, credit: 0 });
  const unmappedCodes = codes.filter((c) => !String(c.glCode || '').trim()).length;
  const shownCodes = codes.map((c, i) => ({ ...c, _i: i })).filter((c) => (!onlyMissing || !String(c.glCode || '').trim() || missing.includes(c.key)) && (!needle || `${c.label} ${c.key} ${c.glCode} ${c.glName}`.toLowerCase().includes(needle)));
  const setCode = (i, patch) => setCodes((cs) => cs.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const TABS = [
    ['journal', `Journal preview (${fmt(lines.length)})`, JournalIcon],
    ['codes', `GL codes${missing.length ? ` · ${missing.length} missing` : ''}`, CodeIcon],
    ['history', `Export history (${(batches.data || []).length})`, HistoryIcon],
  ];

  return (
    <Deck label="Accounting export">
      <PageHeader
        icon={BookIcon}
        title="Accounting Export"
        subtitle="Double-entry journals for your accounting system, coded to your general ledger."
        actions={(
          <>
            <Tooltip title="Refresh"><IconButton onClick={() => { journal.refresh(); gl.refresh(); batches.refresh(); }} disabled={journal.refreshing} sx={iconButtonSx}><RefreshIcon /></IconButton></Tooltip>
            {canEdit && <Tooltip title="Download again, including documents already exported. They are not marked a second time."><span><IconButton onClick={() => download('xlsx', true)} sx={iconButtonSx} aria-label="Re-print incl. exported"><ReprintIcon /></IconButton></span></Tooltip>}
            {canEdit && <Button variant="outlined" startIcon={<CsvIcon />} disabled={!hasLines} onClick={() => download('csv')} sx={{ ...actionButtonSx, bgcolor: 'background.paper' }}>Export CSV</Button>}
            {canEdit && <Button variant="contained" startIcon={<DownloadIcon />} disabled={!hasLines} onClick={() => download('xlsx')} sx={actionButtonSx}>Export Excel</Button>}
          </>
        )}
      />

      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.5} alignItems={{ lg: 'center' }} sx={{ mb: 1.5 }} useFlexGap flexWrap="wrap">
        <PresetPills period={period} setPeriod={setPeriod} />
        <DateField label="From" value={period.from} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, from: v }))} />
        <DateField label="To" value={period.to} onChange={(v) => setPeriod((x) => ({ ...x, preset: null, to: v }))} />
      </Stack>
      <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 2.5, color: 'text.secondary' }}>
        <InfoIcon sx={{ fontSize: 16 }} />
        <Typography variant="caption">FleetOps keeps the operational records; your accounting system keeps the ledger and statutory reports. Each export leaves out documents already exported, so nothing is posted twice.</Typography>
      </Stack>

      {journal.error && <Alert severity="error" sx={{ mb: 2 }}>{journal.error}</Alert>}
      {journal.loading && <LinearProgress sx={{ mb: 2, borderRadius: 1 }} />}

      {/* KPIs */}
      <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
        {[
          { icon: DocIcon, color: theme.palette.primary.main, label: 'Documents to export', value: fmt(j?.documents), foot: <Typography variant="caption" color="text.secondary">{types.length ? `${types.length} kinds of document` : 'nothing new'}</Typography> },
          { icon: LinesIcon, color: '#8b5cf6', label: 'Journal lines', value: fmt(lines.length), foot: <Typography variant="caption" color="text.secondary">debit and credit entries</Typography> },
          { icon: BalanceIcon, color: unbalanced.length ? theme.palette.error.main : theme.palette.success.main, label: 'Debits = credits', value: j ? `${fmt(j.totals.debit)} = ${fmt(j.totals.credit)}` : '—', foot: <Typography variant="caption" fontWeight={700} color={unbalanced.length ? 'error.main' : 'success.main'}>{unbalanced.length ? `${unbalanced.length} documents unbalanced` : 'journal balances'}</Typography> },
          { icon: DoneIcon, color: theme.palette.info.main, label: 'Already exported', value: fmt(j?.alreadyExported), foot: <Typography variant="caption" color="text.secondary">left out of this export</Typography> },
        ].map((k) => <Grid item xs={12} sm={6} lg={3} key={k.label}><KpiCard {...k} /></Grid>)}
      </Grid>

      {/* Ready to export? */}
      {j && (
        <Card sx={{ ...cardSx, p: 2.25, mb: 2.5, borderColor: (t) => alpha(ready ? t.palette.success.main : hasLines ? t.palette.warning.main : t.palette.text.primary, ready || hasLines ? 0.35 : 0.07) }}>
          <Grid container spacing={2} alignItems="center">
            <Grid item xs={12} md={4}>
              <Stack direction="row" spacing={1.5} alignItems="center">
                <Box sx={{ width: 48, height: 48, borderRadius: '12px', display: 'grid', placeItems: 'center', color: ready ? 'success.main' : hasLines ? 'warning.main' : 'text.secondary', bgcolor: (t) => alpha(ready ? t.palette.success.main : hasLines ? t.palette.warning.main : t.palette.text.primary, 0.12) }}>
                  {ready ? <CheckIcon /> : hasLines ? <WarnIcon /> : <DoneIcon />}
                </Box>
                <Box>
                  <Typography fontWeight={850} sx={{ fontSize: 17 }}>{ready ? 'Ready to export' : hasLines ? 'Needs attention' : 'Nothing new to export'}</Typography>
                  <Typography variant="caption" color="text.secondary">{fmtDate(params.from)} – {fmtDate(params.to)}</Typography>
                </Box>
              </Stack>
            </Grid>
            <Grid item xs={12} md={8}>
              <Grid container spacing={1}>
                <Grid item xs={12} sm={4}>
                  <CheckRow
                    ok={!missing.length}
                    title={missing.length ? `${missing.length} posting type${missing.length === 1 ? '' : 's'} without a GL code` : 'Every posting has a GL code'}
                    detail={missing.length ? <>Map these to GL codes before exporting: {missing.join(', ')}{' '}<Box component="span" onClick={() => { setTab('codes'); setOnlyMissing(true); }} sx={{ color: 'primary.main', fontWeight: 700, cursor: 'pointer' }}>Map now</Box></> : null}
                  />
                </Grid>
                <Grid item xs={12} sm={4}>
                  <CheckRow ok={!unbalanced.length} title={unbalanced.length ? 'Some documents do not balance' : 'Debits equal credits'} detail={unbalanced.length ? `Unbalanced: ${unbalanced.join(', ')}` : null} />
                </Grid>
                <Grid item xs={12} sm={4}>
                  <CheckRow ok={hasLines} title={hasLines ? `${fmt(j.documents)} new documents` : 'No new documents'} detail={j.alreadyExported ? `${fmt(j.alreadyExported)} already exported are left out` : null} />
                </Grid>
              </Grid>
            </Grid>
          </Grid>
        </Card>
      )}

      <SegmentTabs tabs={TABS} value={tab} onChange={(v) => { setTab(v); setQ(''); }} />

      {tab === 'journal' && (
        <Card sx={{ ...cardSx, p: 2.25 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
            <Box sx={{ flex: 1 }}><CountPills items={docViews} value={docView} onChange={setDocView} /></Box>
            <TextField
              size="small" placeholder="Search document or GL code" value={q} onChange={(e) => setQ(e.target.value)} sx={{ ...pageFieldSx, minWidth: 240 }}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" sx={{ color: 'text.secondary' }} /></InputAdornment> }}
            />
          </Stack>
          <ModernTable
            rowKey="_k"
            rows={shownLines}
            noun="lines"
            dense
            defaultPageSize={25}
            empty="Nothing new to export for this period."
            columns={[
              { key: 'date', label: 'Date', render: (r) => fmtDate(r.date) },
              {
                key: 'memo',
                label: 'Document',
                render: (r) => (
                  <Box>
                    <Typography fontSize="inherit" noWrap sx={{ maxWidth: 320 }} title={r.memo}>{r.memo}</Typography>
                    <Box component="span" sx={{ px: 0.75, borderRadius: '6px', fontSize: 11.5, fontWeight: 800, color: colourOf(r.type), bgcolor: alpha(colourOf(r.type), 0.12) }}>{pretty(r.type)}</Box>
                  </Box>
                ),
              },
              {
                key: 'glCode',
                label: 'GL account',
                render: (r) => (String(r.glCode).startsWith('UNMAPPED')
                  ? (
                    <Tooltip title="No GL code yet: map it on the GL codes tab">
                      <Box component="span" sx={{ px: 0.9, py: 0.25, borderRadius: '6px', fontSize: 12, fontWeight: 800, color: 'warning.dark', bgcolor: (t) => alpha(t.palette.warning.main, 0.15) }}>{labelOf.get(r.key) || r.key}</Box>
                    </Tooltip>
                  )
                  : (
                    <Stack direction="row" spacing={1} alignItems="baseline">
                      <Typography fontSize="inherit" fontWeight={800} sx={{ fontFamily: 'ui-monospace, monospace' }}>{r.glCode}</Typography>
                      <Typography variant="caption" color="text.secondary" component="span">{r.glName}</Typography>
                    </Stack>
                  )),
              },
              { key: 'debit', label: 'Debit', align: 'right', render: (r) => (r.debit ? <Typography fontSize="inherit" fontWeight={700}>{fmt(r.debit, 2)}</Typography> : '') },
              { key: 'credit', label: 'Credit', align: 'right', render: (r) => (r.credit ? <Typography fontSize="inherit" fontWeight={700}>{fmt(r.credit, 2)}</Typography> : '') },
              { key: 'currency', label: 'Ccy', render: (r) => <Typography variant="caption" color="text.secondary" fontWeight={700}>{r.currency}</Typography> },
            ]}
          />
          {shownLines.length > 0 && (
            <Stack direction="row" spacing={3} justifyContent="flex-end" sx={{ mt: 1.5, px: 1, py: 1, borderRadius: '8px', bgcolor: (t) => alpha(t.palette.text.primary, 0.035) }}>
              <Typography variant="body2" color="text.secondary">{docView === 'all' && !needle ? 'Journal total' : 'Shown'}</Typography>
              <Typography variant="body2" fontWeight={800}>Debit {fmt(shownTotals.debit, 2)}</Typography>
              <Typography variant="body2" fontWeight={800}>Credit {fmt(shownTotals.credit, 2)}</Typography>
            </Stack>
          )}
          {j && j.lines.length >= 500 && <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>Showing the first 500 lines; the export carries every line.</Typography>}
        </Card>
      )}

      {tab === 'codes' && (
        <Card sx={{ ...cardSx, p: 2.25 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
            <Box sx={{ flex: 1 }}>
              <CountPills
                items={[['all', 'All postings', 'primary', codes.length], ['missing', 'Needs a code', 'warning', Math.max(unmappedCodes, missing.length)]]}
                value={onlyMissing ? 'missing' : 'all'}
                onChange={(v) => setOnlyMissing(v === 'missing')}
              />
            </Box>
            <TextField
              size="small" placeholder="Search postings or codes" value={q} onChange={(e) => setQ(e.target.value)} sx={{ ...pageFieldSx, minWidth: 230 }}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" sx={{ color: 'text.secondary' }} /></InputAdornment> }}
            />
            {canEdit && <Button variant="contained" startIcon={<SaveIcon />} onClick={saveCodes} disabled={saving || !dirty} sx={actionButtonSx}>{saving ? 'Saving…' : 'Save GL codes'}</Button>}
          </Stack>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>Each kind of FleetOps posting goes to one account in your chart of accounts. Use the codes exactly as they appear in your accounting system.</Typography>
          <ModernTable
            rowKey="key"
            rows={shownCodes}
            noun="postings"
            defaultPageSize={25}
            empty={onlyMissing ? 'Every posting has a GL code.' : 'No postings.'}
            columns={[
              {
                key: 'label',
                label: 'FleetOps posting',
                render: (c) => {
                  const need = !String(c.glCode || '').trim() || missing.includes(c.key);
                  return (
                    <Stack direction="row" spacing={1} alignItems="center">
                      {need ? <WarnIcon sx={{ fontSize: 18, color: 'warning.main' }} /> : <CheckIcon sx={{ fontSize: 18, color: 'success.main' }} />}
                      <Box sx={{ minWidth: 0 }}>
                        <Typography fontSize="inherit" fontWeight={700} noWrap sx={{ maxWidth: 300 }} title={c.label}>{c.label}</Typography>
                        <Typography variant="caption" color="text.secondary">{c.key}</Typography>
                      </Box>
                    </Stack>
                  );
                },
              },
              { key: 'glCode', label: 'GL code', render: (c) => <TextField size="small" placeholder="Code" value={c.glCode || ''} disabled={!canEdit} onChange={(e) => setCode(c._i, { glCode: e.target.value })} inputProps={{ 'aria-label': `GL code for ${c.label}` }} sx={{ ...pageFieldSx, width: 120, '& input': { fontFamily: 'ui-monospace, monospace', fontWeight: 700 } }} /> },
              { key: 'glName', label: 'Account name', render: (c) => <TextField size="small" placeholder="Account name" value={c.glName || ''} disabled={!canEdit} onChange={(e) => setCode(c._i, { glName: e.target.value })} sx={{ ...pageFieldSx, minWidth: 220 }} /> },
            ]}
          />
          {dirty && canEdit && (
            <Card sx={{ ...cardSx, position: 'sticky', bottom: 16, mt: 2, p: 1.5, px: 2.25, zIndex: 5, boxShadow: '0 8px 28px rgba(16,24,40,.18)' }}>
              <Stack direction="row" spacing={1.5} alignItems="center">
                <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'warning.main' }} />
                <Typography variant="body2" fontWeight={700} sx={{ flex: 1 }}>GL codes changed</Typography>
                <Button onClick={() => setCodes(gl.data || [])} sx={{ textTransform: 'none', fontWeight: 700 }}>Discard</Button>
                <Button variant="contained" startIcon={<SaveIcon />} onClick={saveCodes} disabled={saving} sx={{ ...actionButtonSx, height: 36 }}>{saving ? 'Saving…' : 'Save GL codes'}</Button>
              </Stack>
            </Card>
          )}
        </Card>
      )}

      {tab === 'history' && (
        <Card sx={{ ...cardSx, p: 2.25 }}>
          <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5 }}>
            <HistoryIcon sx={{ color: 'primary.main' }} />
            <Box sx={{ flex: 1 }}>
              <Typography fontWeight={850} sx={{ fontSize: 16 }}>Export history</Typography>
              <Typography variant="caption" color="text.secondary">Every journal handed to accounting. Documents in these exports are not exported again.</Typography>
            </Box>
          </Stack>
          <ModernTable
            rows={batches.data || []}
            noun="exports"
            empty="Nothing exported yet."
            columns={[
              { key: 'createdAt', label: 'Exported', render: (r) => <Typography fontSize="inherit" fontWeight={700}>{fmtDate(r.createdAt)}</Typography> },
              { key: 'period', label: 'Period covered', render: (r) => `${fmtDate(r.periodFrom)} – ${fmtDate(r.periodTo)}` },
              { key: 'documents', label: 'Documents', align: 'right', render: (r) => fmt(r.documents) },
              { key: 'entries', label: 'Lines', align: 'right', render: (r) => (r.entries != null ? fmt(r.entries) : '—') },
              { key: 'totalDebit', label: 'Debits', align: 'right', render: (r) => <Typography fontSize="inherit" fontWeight={800}>{fmt(r.totalDebit)}</Typography> },
            ]}
          />
        </Card>
      )}
    </Deck>
  );
}

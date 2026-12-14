import { useEffect, useRef, useState } from 'react';
import {
  Button, DialogContent, Stack, Typography, Alert, List, ListItem, ListItemText, Box, LinearProgress, Chip, Card, alpha, Checkbox, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from '../common/ModernDialog.jsx';
import UploadFileIcon from '@mui/icons-material/UploadFileOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import CloudUploadIcon from '@mui/icons-material/CloudUploadOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import { api, baseURL, getAccessToken, getActingCompany, requestRefresh, setAccessToken } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { buildBulkImportSelection, filterBulkImportRows, isBulkImportRowError, isBulkImportRowSelectable } from '../../utils/bulkImport.js';
import { ImportIssuesPanel, ImportRowMessage, importErrorRowSx } from '../common/BulkImportIssues.jsx';
import BulkImportChangeConfirmDialog from './BulkImportChangeConfirmDialog.jsx';

const DEFAULT_STATUS_META = {
  ready: { label: 'Ready', color: 'success' },
  unchanged: { label: 'Unchanged', color: 'default' },
  invalid: { label: 'Invalid row', color: 'error' },
};

// Builds the auth/company headers a plain `fetch` needs, since it bypasses the
// axios instance's request interceptor.
function authHeaders() {
  const headers = { Accept: 'application/x-ndjson, application/json' };
  const token = getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const acting = getActingCompany();
  if (acting && acting !== 'ALL') headers['X-Acting-Company'] = acting;
  return headers;
}

// Uploads via `fetch` (not axios) so the response body can be read as a stream:
// large imports (backend\src\controllers\fleet\importExportController.js
// `importSets`) emit newline-delimited progress events instead of staying
// silent for minutes, which is what was making the dialog look like it had
// "lost" the upload while it kept running server-side. Endpoints that still
// reply with one plain JSON body (`{ success, data }`) work too — the single
// line is parsed the same way, just without intermediate progress events.
async function streamImport(importUrl, file, onProgress, excludeRows, retried = false) {
  const fd = new FormData();
  fd.append('file', file);
  if (excludeRows?.length) fd.append('excludeRows', JSON.stringify(excludeRows));
  const res = await fetch(`${baseURL}${importUrl}`, { method: 'POST', body: fd, headers: authHeaders(), credentials: 'include' });

  if (res.status === 401 && !retried) {
    const newToken = await requestRefresh();
    setAccessToken(newToken);
    return streamImport(importUrl, file, onProgress, excludeRows, true);
  }
  if (!res.ok) {
    let message = `Import failed (${res.status})`;
    try { const body = await res.json(); message = body?.message || message; } catch { /* not JSON */ }
    throw new Error(message);
  }

  let finalData = null;
  let finalError = null;
  const applyLine = (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.type === 'start' || msg.type === 'progress') {
      onProgress({
        processed: msg.processed || 0,
        total: msg.total || 0,
        phase: msg.phase,
        phaseProcessed: msg.processed,
        phaseTotal: msg.total,
      });
    }
    else if (msg.type === 'done') finalData = msg.data;
    else if (msg.type === 'error') { finalData = msg.data || null; finalError = msg.message; }
    else if (msg.success !== undefined) finalData = msg.data; // non-streaming endpoints
  };

  if (res.body?.getReader) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        applyLine(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 1);
      }
    }
    applyLine(buffer);
  } else {
    applyLine(await res.text());
  }

  if (finalError) throw Object.assign(new Error(finalError), { data: finalData });
  return finalData;
}

async function downloadBlob(url, fallbackName) {
  const res = await api.get(url, { responseType: 'blob' });
  const cd = res.headers?.['content-disposition'] || '';
  const m = /filename="?([^"]+)"?/.exec(cd);
  const name = m ? m[1] : fallbackName;
  const href = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = href; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(href);
}

function downloadImportSummary(result, title) {
  const xml = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  const cell = (value) => `<Cell><Data ss:Type="String">${xml(value)}</Data></Cell>`;
  const table = (rows) => `<Table>${rows.map((row) => `<Row>${row.map(cell).join('')}</Row>`).join('')}</Table>`;
  const totals = Object.entries(result || {}).filter(([key]) => !['warnings', 'errors'].includes(key));
  const issues = [
    ...(result?.warnings || []).map((message) => ['Warning', message]),
    ...(result?.errors || []).map((message) => ['Error', typeof message === 'string' ? message : JSON.stringify(message)]),
  ];
  const sheets = [
    `<Worksheet ss:Name="Summary">${table([[`${title || 'Import'} summary`, ''], ...totals.map(([key, value]) => [RESULT_LABELS[key] || key, value])])}</Worksheet>`,
    `<Worksheet ss:Name="Warnings and errors">${table([['Type', 'Details'], ...(issues.length ? issues : [['Info', 'No warnings or errors']])])}</Worksheet>`,
  ].join('');
  const workbook = `<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${sheets}</Workbook>`;
  const blob = new Blob(['\uFEFF', workbook], { type: 'application/vnd.ms-excel;charset=utf-8' });
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = `${String(title || 'bulk-import').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-summary.xls`;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(href);
}

// Human labels for the numeric fields the fleet importers can return.
const RESULT_LABELS = {
  created: 'created', updated: 'updated', trips: 'trips created', trucks: 'trucks added', trailers: 'trailers added',
  drivers: 'drivers linked', hooked: 'trailers hooked', documents: 'compliance records updated', unchanged: 'rows unchanged', skipped: 'skipped',
  assigned: 'trucks assigned', coordinatorsCreated: 'TC accounts created', rowsProcessed: 'rows processed',
  trucksCreated: 'trucks created', trucksMatched: 'trucks matched', trucksUpdated: 'trucks updated', truckFieldsUpdated: 'truck fields filled',
  trailersCreated: 'trailers created', trailersMatched: 'trailers matched', trailersUpdated: 'trailers updated', trailerFieldsUpdated: 'trailer fields filled',
  driversCreated: 'drivers created', driversMatched: 'drivers matched', driversUpdated: 'drivers updated', driverFieldsUpdated: 'driver fields filled',
  setsCreated: 'complete sets created', setsUpdated: 'complete sets updated', trailersHooked: 'trailers hooked', trailersReassigned: 'trailers reassigned',
  driverAssignments: 'driver assignments updated', driversReassigned: 'drivers reassigned', documentsCreated: 'documents added', documentsUpdated: 'documents updated',
};
const RESULT_COLORS = {
  created: 'success', updated: 'info', trucks: 'success', trailers: 'success', drivers: 'primary', hooked: 'secondary', documents: 'info', unchanged: 'default', skipped: 'warning', assigned: 'success', coordinatorsCreated: 'primary',
  rowsProcessed: 'default', trucksCreated: 'success', trucksMatched: 'info', trucksUpdated: 'info', truckFieldsUpdated: 'info', trailersCreated: 'success', trailersMatched: 'info', trailersUpdated: 'info', trailerFieldsUpdated: 'info',
  driversCreated: 'success', driversMatched: 'info', driversUpdated: 'info', driverFieldsUpdated: 'info', setsCreated: 'success', setsUpdated: 'primary', trailersHooked: 'secondary', trailersReassigned: 'warning', driverAssignments: 'primary', driversReassigned: 'warning', documentsCreated: 'success', documentsUpdated: 'info',
};

// Percentage + row count shown above/inside the progress bar, for both the
// preview pass and the real commit pass.
function ProgressStatus({ progress }) {
  if (!progress?.total) return <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.75 }}>Large files can take a few minutes — please keep this window open.</Typography>;
  const pct = Math.min(100, Math.round((progress.processed / progress.total) * 100));
  return (
    <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.75 }}>
      {pct}% · {progress.processed} of {progress.total} rows processed. Large files can take a few minutes — please keep this window open.
    </Typography>
  );
}

/**
 * Fleet bulk-import UI. Renders either a compact button (variant="button", for
 * the Vehicles/Trailers list headers) or a full tile (variant="card", for the
 * dedicated Bulk Import hub). Uploads a spreadsheet to `importUrl` and shows a
 * rich, colour-coded summary of what happened.
 *
 * When `previewUrl` is passed, the upload goes there first for a zero-write
 * review step (a preview table with checkboxes) before a second, explicit
 * "Import" click commits via `importUrl` with `excludeRows` — both passes
 * stream progress. Omit `previewUrl` to keep the original upload-and-commit-
 * immediately behavior unchanged (every other current consumer).
 */
export default function FleetBulkImport({
  title, description, icon: Icon = CloudUploadIcon, color = 'primary',
  templateUrl, previewUrl, importUrl, columns = [], statusMeta = DEFAULT_STATUS_META,
  helpLines = [], variant = 'button', buttonLabel = 'Bulk import', buttonVariant = 'outlined', buttonSx, onDone,
  // Opened from elsewhere (a menu): bump openRequest to open; hideTrigger drops the button.
  openRequest = 0, hideTrigger = false,
}) {
  const { toast } = useToast();
  const fileRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState('upload');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState([]);
  const [rowFilter, setRowFilter] = useState('all');
  const tableRef = useRef(null);
  const [parseErrors, setParseErrors] = useState([]);
  const [summary, setSummary] = useState(null);
  const [included, setIncluded] = useState({});
  const [confirmOpen, setConfirmOpen] = useState(false);

  // Large imports can run for minutes — warn before an accidental tab close.
  useEffect(() => {
    if (!busy) return;
    const onBeforeUnload = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [busy]);

  const grab = async (url, name) => { try { await downloadBlob(url, name); } catch { toast.error('Download failed'); } };

  const doCommit = async (uploadFile, excludeRows) => {
    setBusy(true); setResult(null); setProgress(null);
    try {
      const data = await streamImport(importUrl, uploadFile, setProgress, excludeRows);
      setResult(data || {});
      setStep('done');
      const total = Object.entries(data || {}).filter(([k]) => !['errors', 'warnings', 'skipped'].includes(k)).reduce((s, [, v]) => s + (Number(v) || 0), 0);
      if (total > 0) toast.success('Import complete'); else toast.warning('Nothing was imported — check the errors below');
      onDone?.();
    } catch (e) {
      setResult(e.data || { skipped: 0, errors: [e.message || 'Import failed'] });
      setStep('done');
      toast.error(e.message || 'Import failed');
    } finally { setBusy(false); setProgress(null); }
  };

  const doImport = async (uploadFile) => {
    if (!uploadFile) return;

    if (!previewUrl) {
      await doCommit(uploadFile, []);
      if (fileRef.current) fileRef.current.value = '';
      return;
    }

    setBusy(true); setResult(null); setProgress(null);
    try {
      const data = await streamImport(previewUrl, uploadFile, setProgress);
      const rows = data?.preview || [];
      const inc = buildBulkImportSelection(rows);
      setFile(uploadFile);
      setPreview(rows);
      setParseErrors(data?.parseErrors || []);
      setSummary(data?.summary || null);
      setRowFilter('all');
      setIncluded(inc);
      setStep('preview');
      if (!rows.length) {
        const parseHint = (data?.parseErrors || []).slice(0, 2).join(' ');
        toast.warning(parseHint || 'No data rows found — check headers match the template and required columns are filled.');
      }
      else toast.success(`${data?.summary?.ready || 0} row(s) ready to import`);
    } catch (e) {
      toast.error(e.message || 'Preview failed');
    } finally { setBusy(false); setProgress(null); if (fileRef.current) fileRef.current.value = ''; }
  };

  const toggleRow = (row) => setIncluded((prev) => ({ ...prev, [row]: !prev[row] }));
  const toggleAllReady = (checked) => {
    const next = { ...included };
    preview.forEach((p) => { if (isBulkImportRowSelectable(p)) next[p.row] = checked; });
    setIncluded(next);
  };
  const selectedCount = preview.filter((p) => included[p.row]).length;
  const confirmationRows = preview.filter((p) => included[p.row] && p.requiresConfirmation);

  const runImport = () => {
    if (!file) return;
    const excludeRows = preview.filter((p) => !included[p.row]).map((p) => p.row);
    doCommit(file, excludeRows);
  };

  const requestImport = () => {
    if (confirmationRows.length) setConfirmOpen(true);
    else runImport();
  };

  const openDialog = () => { setResult(null); setStep('upload'); setFile(null); setPreview([]); setParseErrors([]); setSummary(null); setIncluded({}); setConfirmOpen(false); setOpen(true); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (openRequest) openDialog(); }, [openRequest]);
  const closeDialog = () => { setOpen(false); setStep('upload'); setFile(null); setPreview([]); setParseErrors([]); setSummary(null); setIncluded({}); setConfirmOpen(false); };

  const trigger = variant === 'card'
    ? (
      <Card
        onClick={openDialog}
        sx={{
          p: 2.5, cursor: 'pointer', height: '100%',
          border: '1px solid', borderColor: (t) => alpha(t.palette.divider, 0.7),
          boxShadow: (t) => `0 12px 30px -18px ${alpha(t.palette.common.black, 0.35)}`,
          transition: 'transform .22s ease, box-shadow .22s ease, border-color .22s ease',
          '&:hover': {
            transform: 'translateY(-4px)',
            borderColor: (t) => alpha(t.palette[color]?.main || t.palette.primary.main, 0.4),
            boxShadow: (t) => `0 22px 40px -22px ${alpha(t.palette[color]?.main || t.palette.primary.main, 0.55)}`,
          },
        }}
      >
        <Stack spacing={2} sx={{ height: '100%' }}>
          <Box sx={{
            width: 48, height: 48, borderRadius: 2.75, display: 'grid', placeItems: 'center',
            color: `${color}.main`, bgcolor: (t) => alpha(t.palette[color]?.main || t.palette.primary.main, 0.14),
          }}>
            <Icon />
          </Box>
          <Typography fontWeight={850} letterSpacing="-0.02em" sx={{ flex: 1 }}>{title}</Typography>
          <Button size="small" variant="contained" color={color} startIcon={<UploadFileIcon />} sx={{ alignSelf: 'flex-start', textTransform: 'none', fontWeight: 700, borderRadius: 2 }}>
            Open importer
          </Button>
        </Stack>
      </Card>
    )
    : (
      <Button variant={buttonVariant} color={color} startIcon={<UploadFileIcon />} onClick={openDialog} sx={buttonSx}>{buttonLabel}</Button>
    );

  const visibleRows = filterBulkImportRows(preview, rowFilter, included);
  const filterChip = (key) => ({
    clickable: true,
    variant: rowFilter === 'all' || rowFilter === key ? 'filled' : 'outlined',
    onClick: () => {
      setRowFilter((current) => (current === key ? 'all' : key));
      if (tableRef.current) tableRef.current.scrollTop = 0;
    },
    sx: rowFilter === key && key !== 'all' ? { boxShadow: (t) => `0 0 0 2px ${t.palette.background.paper}, 0 0 0 3.5px ${t.palette.text.primary}` } : undefined,
  });

  return (
    <>
      {!hideTrigger && trigger}

      <Dialog open={open} onClose={() => !busy && closeDialog()} maxWidth={step === 'preview' ? 'md' : 'sm'} fullWidth PaperProps={{ sx: { borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.grey[500], t.palette.mode === 'light' ? 0.2 : 0.32) } }}>
        <DialogTitle sx={{ fontWeight: 800, bgcolor: (t) => alpha(t.palette.grey[500], t.palette.mode === 'light' ? 0.06 : 0.12), borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.grey[500], 0.18) }}>{title}</DialogTitle>
        <DialogContent dividers>
          {step === 'upload' && (
            <>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 2 }}>
                {templateUrl && <Button variant="text" startIcon={<DescriptionIcon />} onClick={() => grab(templateUrl, 'template.xlsx')}>Download template</Button>}
              </Stack>

              {helpLines.length > 0 && (
                <Box sx={{ mb: 2, p: 1.5, borderRadius: 2, bgcolor: (t) => alpha(t.palette.info.main, 0.08) }}>
                  {helpLines.map((line, i) => <Typography key={i} variant="caption" color="text.secondary" display="block">• {line}</Typography>)}
                </Box>
              )}

              <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => doImport(e.target.files?.[0])} />
              <Button variant="contained" color={color} startIcon={<UploadFileIcon />} disabled={busy} onClick={() => fileRef.current?.click()} fullWidth size="large">
                {busy ? (progress?.total ? `Processing ${progress.processed} of ${progress.total} (${Math.min(100, Math.round((progress.processed / progress.total) * 100))}%)…` : 'Uploading…') : (previewUrl ? 'Choose spreadsheet & preview' : 'Choose spreadsheet & import')}
              </Button>
              {busy && (
                <Box sx={{ mt: 2 }}>
                  <LinearProgress
                    variant={progress?.total ? 'determinate' : 'indeterminate'}
                    value={progress?.total ? Math.min(100, Math.round((progress.processed / progress.total) * 100)) : undefined}
                  />
                  <ProgressStatus progress={progress} />
                </Box>
              )}
            </>
          )}

          {step === 'preview' && (
            <>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
                {summary && (
                  <>
                    <Chip size="small" {...filterChip('all')} label={`${summary.total} rows`} />
                    <Chip size="small" color="success" {...filterChip('ready')} label={`${summary.ready} ready`} />
                    <Chip size="small" color="warning" {...filterChip('excluded')} disabled={!summary.excluded} label={`${summary.excluded} excluded`} />
                    <Chip size="small" color="primary" {...filterChip('selected')} label={`${selectedCount} selected`} />
                  </>
                )}
                <Button size="small" onClick={() => toggleAllReady(true)}>Select all ready</Button>
                <Button size="small" onClick={() => toggleAllReady(false)}>Clear selection</Button>
              </Stack>

              {parseErrors.length > 0 && (
                <Alert severity="warning" sx={{ mb: 2 }}>
                  <Typography variant="body2" fontWeight={700}>{parseErrors.length} spreadsheet row(s) are missing required values.</Typography>
                  {parseErrors.slice(0, 5).map((message, index) => (
                    <Typography key={`${message}-${index}`} variant="caption" display="block">{message}</Typography>
                  ))}
                  {parseErrors.length > 5 && <Typography variant="caption">...and {parseErrors.length - 5} more.</Typography>}
                </Alert>
              )}

              <ImportIssuesPanel rows={preview} onShowRows={() => { setRowFilter('errors'); if (tableRef.current) tableRef.current.scrollTop = 0; }} />

              {rowFilter !== 'all' && (
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                  Showing {visibleRows.length} of {preview.length} rows ·{' '}
                  <Box component="button" type="button" onClick={() => setRowFilter('all')} sx={{ border: 0, p: 0, bgcolor: 'transparent', color: 'primary.main', font: 'inherit', fontWeight: 700, cursor: 'pointer' }}>Show all</Box>
                </Typography>
              )}

              <TableContainer ref={tableRef} sx={{ maxHeight: 320, border: '1px solid', borderColor: 'divider', borderRadius: 1.5, '& .MuiTableCell-stickyHeader': { bgcolor: 'background.paper', backgroundImage: 'none', zIndex: 3 } }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell padding="checkbox" />
                      <TableCell>Row</TableCell>
                      <TableCell>Status</TableCell>
                      <TableCell>Message</TableCell>
                      {columns.map((c) => <TableCell key={c.key}>{c.label}</TableCell>)}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {visibleRows.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4 + columns.length} sx={{ py: 3, textAlign: 'center', color: 'text.secondary' }}>No rows in this group.</TableCell>
                      </TableRow>
                    )}
                    {visibleRows.map((p) => {
                      const meta = statusMeta[p.status] || { label: p.status, color: 'default' };
                      const canSelect = isBulkImportRowSelectable(p);
                      return (
                        <TableRow key={p.row} selected={!!included[p.row]} hover sx={isBulkImportRowError(p) ? importErrorRowSx : undefined}>
                          <TableCell padding="checkbox">
                            <Checkbox checked={!!included[p.row]} disabled={!canSelect} onChange={() => toggleRow(p.row)} />
                          </TableCell>
                          <TableCell>{p.row}</TableCell>
                          <TableCell><Chip size="small" color={meta.color} label={meta.label} /></TableCell>
                          <TableCell sx={{ minWidth: 260 }}><ImportRowMessage row={p} /></TableCell>
                          {columns.map((c) => (
                            <TableCell key={c.key} sx={c.bold ? { fontWeight: 700 } : undefined}>{p[c.key] ?? '—'}</TableCell>
                          ))}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>

              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5 }}>
                Rows that can't be imported are excluded automatically — uncheck any other row you do not want imported.
              </Typography>

              {busy && (
                <Box sx={{ mt: 2 }}>
                  <LinearProgress
                    variant={progress?.total ? 'determinate' : 'indeterminate'}
                    value={progress?.total ? Math.min(100, Math.round((progress.processed / progress.total) * 100)) : undefined}
                  />
                  <ProgressStatus progress={progress} />
                </Box>
              )}
            </>
          )}

          {step === 'done' && result && (
            <Box>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
                {Object.entries(result)
                  .filter(([k, v]) => !['errors', 'warnings'].includes(k) && Number(v) > 0)
                  .map(([k, v]) => <Chip key={k} size="small" color={RESULT_COLORS[k] || 'default'} icon={k === 'skipped' ? undefined : <CheckCircleIcon />} label={`${v} ${RESULT_LABELS[k] || k}`} />)}
              </Stack>
              {result.warnings?.length > 0 && (
                <Alert severity="warning" sx={{ mb: 1 }}>
                  <Typography variant="body2" fontWeight={700} gutterBottom>{result.warnings.length} warning(s) need review:</Typography>
                  <List dense sx={{ maxHeight: 160, overflow: 'auto', py: 0 }}>
                    {result.warnings.slice(0, 60).map((warning, i) => <ListItem key={i} sx={{ py: 0 }}><ListItemText primaryTypographyProps={{ variant: 'caption' }} primary={warning} /></ListItem>)}
                  </List>
                </Alert>
              )}
              {result.errors?.length > 0 && (
                <Alert severity={Object.entries(result).some(([k, v]) => !['errors', 'warnings', 'skipped'].includes(k) && Number(v) > 0) ? 'warning' : 'error'}>
                  <Typography variant="body2" fontWeight={700} gutterBottom>{result.errors.length} row(s) need attention:</Typography>
                  <List dense sx={{ maxHeight: 200, overflow: 'auto', py: 0 }}>
                    {result.errors.slice(0, 60).map((er, i) => <ListItem key={i} sx={{ py: 0 }}><ListItemText primaryTypographyProps={{ variant: 'caption' }} primary={er} /></ListItem>)}
                  </List>
                </Alert>
              )}
              {!result.errors?.length && !result.warnings?.length && !Number(result.skipped) && <Alert severity="success">Import completed successfully. Existing matching records were updated instead of duplicated.</Alert>}
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          {step === 'preview' && (
            <>
              <Button onClick={() => setStep('upload')} disabled={busy}>Back</Button>
              <Button variant="contained" color={color} disabled={busy || !selectedCount} onClick={requestImport}>
                Import {selectedCount} row{selectedCount === 1 ? '' : 's'}
              </Button>
            </>
          )}
          {step === 'done' && result && <Button startIcon={<DownloadIcon />} onClick={() => downloadImportSummary(result, title)}>Download Excel summary</Button>}
          {step !== 'preview' && <Button onClick={closeDialog} disabled={busy}>Close</Button>}
        </DialogActions>
      </Dialog>
      <BulkImportChangeConfirmDialog
        open={confirmOpen}
        rows={confirmationRows}
        busy={busy}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => { setConfirmOpen(false); runImport(); }}
      />
    </>
  );
}

import { useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Card, Checkbox, Chip, DialogContent, LinearProgress, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography, alpha,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../common/ModernDialog.jsx';
import UploadFileIcon from '@mui/icons-material/UploadFileOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import CloudUploadIcon from '@mui/icons-material/CloudUploadOutlined';
import PreviewIcon from '@mui/icons-material/PreviewOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import { api, baseURL, getAccessToken, getActingCompany, requestRefresh, setAccessToken } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { buildBulkImportSelection, filterBulkImportRows, isBulkImportRowError, isBulkImportRowSelectable } from '../../utils/bulkImport.js';
import { ImportIssuesPanel, ImportRowMessage, importErrorRowSx } from '../common/BulkImportIssues.jsx';
import BulkImportChangeConfirmDialog from './BulkImportChangeConfirmDialog.jsx';
import SuggestionReviewDialog from './SuggestionReviewDialog.jsx';

function authHeaders(extra = {}) {
  const headers = { ...extra };
  const token = getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const acting = getActingCompany();
  if (acting && acting !== 'ALL') headers['X-Acting-Company'] = acting;
  return headers;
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

function downloadImportSummary(result = {}, title = 'Fleet import') {
  const xml = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  const cell = (value) => `<Cell><Data ss:Type="String">${xml(value)}</Data></Cell>`;
  const table = (rows) => `<Table>${rows.map((row) => `<Row>${row.map(cell).join('')}</Row>`).join('')}</Table>`;
  const totals = Object.entries(result).filter(([key]) => !['warnings', 'errors', 'identifierConflicts'].includes(key));
  const issueHeaders = ['Type', 'Spreadsheet row', 'Truck', 'Driver', 'Conflicting field', 'Masked identifier', 'Source', 'Conflicts with', 'Action', 'Details'];
  const conflicts = (result.identifierConflicts || []).map((item) => [
    'Identifier conflict', item.row, item.truck, item.driver, item.field, item.maskedValue, item.sources, item.conflictsWith, item.action, item.details,
  ]);
  const notices = ['warnings', 'errors'].flatMap((key) => (result[key] || []).map((item) => {
    const message = typeof item === 'string' ? item : (item?.message || JSON.stringify(item));
    const match = /^Row\s+(\d+)\s*:\s*(.*)$/is.exec(message);
    return [key === 'errors' ? 'Error' : 'Warning', match?.[1] || '', '', '', '', '', '', '', '', match?.[2] || message];
  }));
  const sheets = [
    `<Worksheet ss:Name="Summary">${table([[`${title} summary`, ''], ...totals.map(([key, value]) => [DEFAULT_RESULT_LABELS[key] || key, value])])}</Worksheet>`,
    `<Worksheet ss:Name="Warnings and errors">${table([issueHeaders, ...(conflicts.length || notices.length ? [...conflicts, ...notices] : [['Info', '', '', '', '', '', '', '', '', 'No warnings or errors']])])}</Worksheet>`,
  ].join('');
  const workbook = `<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${sheets}</Workbook>`;
  const blob = new Blob(['\uFEFF', workbook], { type: 'application/vnd.ms-excel;charset=utf-8' });
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = `${String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-summary.xls`;
  document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}

const DEFAULT_STATUS_META = {
  ready: { label: 'Ready', color: 'success' },
  unchanged: { label: 'Unchanged', color: 'default' },
  not_found: { label: 'Not found', color: 'error' },
  truck_not_found: { label: 'Truck not found', color: 'error' },
  trailer_not_found: { label: 'Trailer not found', color: 'error' },
  duplicate: { label: 'Duplicate in file', color: 'warning' },
  invalid: { label: 'Invalid row', color: 'error' },
};

const DEFAULT_RESULT_LABELS = {
  rowsProcessed: 'rows processed',
  created: 'created',
  updated: 'updated',
  assigned: 'assigned',
  documents: 'documents',
  trucksCreated: 'trucks created',
  trucksMatched: 'trucks matched',
  trucksUpdated: 'trucks updated',
  truckFieldsUpdated: 'truck fields filled',
  trailersCreated: 'trailers created',
  trailersMatched: 'trailers matched',
  trailersUpdated: 'trailers updated',
  trailerFieldsUpdated: 'trailer fields filled',
  trailersHooked: 'trailers hooked',
  trailersUnhooked: 'trailers unhooked',
  trailersReassigned: 'trailers reassigned',
  driversCreated: 'drivers created',
  driversMatched: 'drivers matched',
  driversUpdated: 'drivers updated',
  driverFieldsUpdated: 'driver fields filled',
  driverAssignments: 'driver assignments',
  setsCreated: 'complete sets created',
  setsUpdated: 'complete sets updated',
  driversReassigned: 'drivers reassigned',
  documentsCreated: 'documents added',
  documentsUpdated: 'documents updated',
  identifierConflictCount: 'duplicate identifiers skipped',
  coordinatorsAssigned: 'TC assignments',
  coordinatorsCreated: 'TC accounts created',
  notesSaved: 'comments saved',
  unchanged: 'unchanged',
  skipped: 'skipped',
};

// Default preview-table columns: works for OPS import (truck/trailer/driver/TC).
// Pass `columns` for a different shape (e.g. Trips shows origin/destination).
const DEFAULT_COLUMNS = [
  { key: 'truckRegistration', label: 'Truck', bold: true },
  { key: 'trailerRegistration', label: 'Trailer', emptyLabel: 'No change' },
  { key: 'driverName', label: 'Driver' },
  { key: 'coordinatorName', label: 'TC' },
];

/**
 * Generic bulk-import dialog: choose a file, preview what it would do (zero
 * writes), untick anything you don't want, then commit. Used by OPS import
 * (Complete Sets provisioning plus TC assignment) and generalized via
 * `columns`/`statusMeta`/`resultLabels` for other importers.
 */
export default function FleetOpsImport({
  title = 'OPS import',
  icon: Icon = CloudUploadIcon,
  color = 'warning',
  templateUrl = '/fleet/import/ops/template',
  previewUrl = '/fleet/import/ops/preview',
  importUrl = '/fleet/import/ops',
  helpLines = [],
  variant = 'card',
  buttonLabel = 'OPS import',
  buttonVariant = 'outlined',
  columns = DEFAULT_COLUMNS,
  statusMeta = DEFAULT_STATUS_META,
  resultLabels = DEFAULT_RESULT_LABELS,
  onDone,
  // Opened from elsewhere (a menu): bump openRequest to open; hideTrigger drops the button.
  openRequest = 0, hideTrigger = false,
  // Extra form fields sent with preview and import (e.g. the picked TC), and
  // what to show above "Choose file"; uploadBlocked disables it with a reason.
  formFields = null, uploadSlot = null, uploadBlocked = '',
}) {
  const { toast } = useToast();
  const fileRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState('upload');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState([]);
  const [rowFilter, setRowFilter] = useState('all');
  const tableRef = useRef(null);
  const [parseErrors, setParseErrors] = useState([]);
  const [summary, setSummary] = useState(null);
  const [included, setIncluded] = useState({});
  const [result, setResult] = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  /*
   * Near-misses the server asks about ("use T611EQH?"), answered one by one.
   * decided: "row|field|typed" -> the value chosen, or null for "keep as typed".
   * The chosen values go back as `corrections` on the next preview and import.
   */
  const correctionsRef = useRef({});
  const [decided, setDecided] = useState({});
  const [reviewOpen, setReviewOpen] = useState(false);
  const [releaseMissing, setReleaseMissing] = useState(true);
  // Set when the progress stream dies mid-commit. The import itself keeps
  // running on the server, so this must NOT look like a failure to retry.
  const [interrupted, setInterrupted] = useState(null);

  useEffect(() => {
    if (!busy) return;
    const onBeforeUnload = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [busy]);

  const reset = () => {
    setStep('upload');
    setFile(null);
    setPreview([]);
    setParseErrors([]);
    setSummary(null);
    setIncluded({});
    setResult(null);
    setConfirmOpen(false);
    setProgress(null);
    correctionsRef.current = {};
    setDecided({});
    setReviewOpen(false);
    setReleaseMissing(true);
    if (fileRef.current) fileRef.current.value = '';
  };

  const openDialog = () => { reset(); setOpen(true); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (openRequest) openDialog(); }, [openRequest]);

  const grab = async (url, name) => { try { await downloadBlob(url, name); } catch { toast.error('Download failed'); } };

  const postMultipart = async (url, uploadFile, excludeRows, onProgress, retried = false) => {
    const fd = new FormData();
    fd.append('file', uploadFile);
    if (excludeRows?.length) fd.append('excludeRows', JSON.stringify(excludeRows));
    Object.entries(formFields || {}).forEach(([key, value]) => { if (value != null && value !== '') fd.append(key, value); });
    if (Object.keys(correctionsRef.current).length) fd.append('corrections', JSON.stringify(correctionsRef.current));
    if (excludeRows && releaseMissing) fd.append('releaseMissing', '1');
    const res = await fetch(`${baseURL}${url}`, {
      method: 'POST',
      body: fd,
      headers: authHeaders({ Accept: 'application/x-ndjson, application/json' }),
      credentials: 'include',
    });
    if (res.status === 401 && !retried) {
      const newToken = await requestRefresh();
      setAccessToken(newToken);
      return postMultipart(url, uploadFile, excludeRows, onProgress, true);
    }
    const contentType = String(res.headers.get('content-type') || '');
    if (!contentType.includes('application/x-ndjson')) {
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || `Request failed (${res.status})`);
      return body;
    }

    if (!res.ok) throw new Error(`Request failed (${res.status})`);
    let finalData = null;
    let finalError = null;
    const applyLine = (line) => {
      if (!line.trim()) return;
      let event;
      try { event = JSON.parse(line); } catch { return; }
      if (event.type === 'start' || event.type === 'progress') {
        onProgress?.({
          phase: event.phase || (event.type === 'start' ? 'validating' : 'importing'),
          processed: event.processed ?? 0,
          total: event.total ?? 0,
          phaseProcessed: event.processed,
          phaseTotal: event.total,
        });
      }
      else if (event.type === 'done') finalData = event.data;
      else if (event.type === 'error') finalError = event.message || 'Import failed';
    };
    const reader = res.body?.getReader();
    if (!reader) throw new Error('Progress stream is unavailable in this browser');
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        applyLine(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
      }
    }
    applyLine(buffer);
    if (finalError) throw new Error(finalError);
    if (!finalData) throw new Error('Import ended without a result');
    return { success: true, data: finalData };
  };

  const runPreview = async (uploadFile) => {
    if (!uploadFile) return;
    setBusy(true);
    setResult(null);
    setProgress({ phase: 'uploading', processed: 0, total: 0 });
    try {
      const body = await postMultipart(previewUrl, uploadFile, null, setProgress);
      const rows = body.data?.preview || [];
      const inc = buildBulkImportSelection(rows);
      setFile(uploadFile);
      setPreview(rows);
      setParseErrors(body.data?.parseErrors || []);
      setSummary(body.data?.summary || null);
      setRowFilter('all');
      setIncluded(inc);
      setStep('preview');
      if (rows.some((p) => p.suggestions?.length)) setReviewOpen(true);
      if (!rows.length) {
        const parseHint = (body.data?.parseErrors || []).slice(0, 2).join(' ');
        toast.warning(parseHint || 'No data rows found — use Download template and ensure the Truck column is filled.');
      } else toast.success(`${body.data?.summary?.ready || 0} row(s) ready to import`);
    } catch (e) {
      toast.error(e.message || 'Preview failed');
    } finally {
      setBusy(false);
      setProgress(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const runImport = async () => {
    if (!file) return;
    const excludeRows = preview.filter((p) => !included[p.row]).map((p) => p.row);
    const toImport = preview.filter((p) => included[p.row]).length;
    if (!toImport) {
      toast.warning('Select at least one row to import');
      return;
    }
    setBusy(true);
    setProgress({ phase: 'uploading', processed: 0, total: 0 });
    try {
      const body = await postMultipart(importUrl, file, excludeRows, setProgress);
      setResult(body.data || {});
      setStep('done');
      toast.success(`${title} complete`);
      onDone?.();
    } catch (e) {
      // A dropped stream is not a failed import. The server deliberately keeps
      // writing when the client goes away, so re-uploading here is what creates
      // a duplicate of every row. Say so plainly instead of toasting "failed".
      const lostConnection = e instanceof TypeError
        || /network|failed to fetch|load failed|ended without a result|connection/i.test(e?.message || '');
      if (lostConnection) setInterrupted(e?.message || 'The connection dropped.');
      else toast.error(e.message || 'Import failed');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const requestImport = () => {
    const rowsNeedingConfirmation = preview.filter((p) => included[p.row] && p.requiresConfirmation);
    if (rowsNeedingConfirmation.length) setConfirmOpen(true);
    else runImport();
  };

  const toggleRow = (row) => setIncluded((prev) => ({ ...prev, [row]: !prev[row] }));
  const toggleAllReady = (checked) => {
    const next = { ...included };
    preview.forEach((p) => { if (isBulkImportRowSelectable(p)) next[p.row] = checked; });
    setIncluded(next);
  };

  const suggestionKey = (item) => `${item.row}|${item.field}|${item.typed}`;
  const pendingSuggestions = preview.flatMap((p) => (p.suggestions || []).map((item) => ({ ...item, row: p.row, truck: p.truck })))
    .filter((item) => !(suggestionKey(item) in decided));
  const currentSuggestion = pendingSuggestions[0] || null;
  const answeredCount = Object.keys(decided).length;
  // extra: more for the same row, e.g. { driverRename: typed } = same driver, renamed to the sheet's spelling.
  const answer = (item, value, extra = null) => {
    if (value) correctionsRef.current = { ...correctionsRef.current, [item.row]: { ...(correctionsRef.current[item.row] || {}), [item.field]: value, ...(extra || {}) } };
    setDecided((prev) => ({ ...prev, [suggestionKey(item)]: value || null }));
  };
  // Every question answered: check the sheet again with the corrections in.
  const finishReview = () => {
    setReviewOpen(false);
    if (Object.keys(correctionsRef.current).length && file) runPreview(file);
  };

  const selectedCount = preview.filter((p) => included[p.row]).length;
  const confirmationRows = preview.filter((p) => included[p.row] && p.requiresConfirmation);
  const hasExternalDriverWarnings = preview.some((p) => /enable external drivers/i.test(p.message || ''));
  const progressPercent = progress?.total
    ? Math.min(100, Math.round((progress.processed / progress.total) * 100))
    : null;
  const progressLabel = progress?.phase === 'validating'
    ? 'Checking spreadsheet rows'
    : progress?.phase === 'importing'
      ? 'Importing selected rows'
      : progress?.phase === 'finalizing'
        ? 'Finalizing import'
        : 'Uploading spreadsheet';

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
          <Button size="small" variant="contained" color={color} startIcon={<PreviewIcon />} sx={{ alignSelf: 'flex-start', textTransform: 'none', fontWeight: 700, borderRadius: 2 }}>
            Preview & import
          </Button>
        </Stack>
      </Card>
    )
    : (
      <Button variant={buttonVariant} color={color} startIcon={<PreviewIcon />} onClick={openDialog}>{buttonLabel}</Button>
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

      <SuggestionReviewDialog
        open={reviewOpen && open}
        onClose={() => setReviewOpen(false)}
        item={currentSuggestion}
        position={answeredCount + 1}
        total={answeredCount + pendingSuggestions.length}
        hasCorrections={Object.keys(correctionsRef.current).length > 0}
        onAnswer={answer}
        onFinish={finishReview}
        busy={busy}
        color={color}
      />

      <Dialog
        open={open}
        onClose={() => !busy && setOpen(false)}
        maxWidth={step === 'preview' ? 'md' : 'sm'}
        fullWidth
        PaperProps={{ sx: { borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.grey[500], t.palette.mode === 'light' ? 0.2 : 0.32) } }}
      >
        <DialogTitle sx={{ fontWeight: 800, py: 1.5, px: 2.5, fontSize: '1.05rem' }}>{title}</DialogTitle>
        <DialogContent dividers sx={{ px: 2.5, py: 2 }}>
          {interrupted && (
            <Alert severity="warning" sx={{ mb: 2 }} onClose={() => setInterrupted(null)}>
              <Typography variant="subtitle2" fontWeight={800} gutterBottom>
                Connection lost — the import is still running
              </Typography>
              <Typography variant="body2" sx={{ mb: 1 }}>
                Only the progress display stopped ({interrupted}). The server keeps importing your
                rows so a half-finished fleet is never left behind.
              </Typography>
              <Typography variant="body2" fontWeight={700}>
                Do not upload this file again. Wait a few minutes, close this box and refresh the
                page to see the result. Re-uploading now would create a second copy of every row.
              </Typography>
            </Alert>
          )}

          {step === 'upload' && (
            <Stack spacing={1.5}>
              {templateUrl && (
                <Button variant="text" size="small" startIcon={<DescriptionIcon />} onClick={() => grab(templateUrl, 'ops-import-template.xlsx')} sx={{ alignSelf: 'flex-start', px: 0 }}>
                  Download template
                </Button>
              )}
              {helpLines.length > 0 && (
                <Box sx={{ p: 1, borderRadius: 1.5, bgcolor: (t) => alpha(t.palette.info.main, 0.08) }}>
                  {helpLines.map((line, i) => (
                    <Typography key={i} variant="caption" color="text.secondary" display="block" lineHeight={1.45}>• {line}</Typography>
                  ))}
                </Box>
              )}
              {uploadSlot}
              <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => runPreview(e.target.files?.[0])} />
              {uploadBlocked && <Typography variant="caption" color="text.secondary">{uploadBlocked}</Typography>}
              <Button variant="contained" color={color} startIcon={<UploadFileIcon />} disabled={busy || !!uploadBlocked} onClick={() => fileRef.current?.click()} size="medium" sx={{ alignSelf: 'stretch' }}>
                {busy ? (progressPercent == null ? 'Uploading…' : `Checking ${progressPercent}%`) : 'Choose file & preview'}
              </Button>
            </Stack>
          )}

          {step === 'preview' && (
            <>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
                {summary && (
                  <>
                    <Chip size="small" {...filterChip('all')} label={`${summary.total} rows`} />
                    <Chip size="small" color="success" {...filterChip('ready')} label={`${summary.ready} ready`} />
                    <Chip size="small" color="warning" {...filterChip('excluded')} disabled={!summary.excluded} label={`${summary.excluded} excluded`} />
                    {!!summary.identifierConflictCount && <Chip size="small" color="warning" {...filterChip('conflicts')} label={`${summary.identifierConflictCount} licence/passport conflict(s)`} />}
                    {!!summary.newAssetRows && <Chip size="small" color="error" label={`${summary.newAssetRows} new truck/trailer`} />}
                    <Chip size="small" color="primary" {...filterChip('selected')} label={`${selectedCount} selected`} />
                  </>
                )}
                <Button size="small" onClick={() => toggleAllReady(true)}>Select all ready</Button>
                <Button size="small" onClick={() => toggleAllReady(false)}>Clear selection</Button>
              </Stack>

              {pendingSuggestions.length > 0 && (
                <Alert
                  severity="info"
                  sx={{ mb: 2 }}
                  action={<Button color="inherit" size="small" onClick={() => setReviewOpen(true)}>Check one by one</Button>}
                >
                  {pendingSuggestions.length} name(s) or plate(s) are one character from something already on the fleet. Confirm each before importing.
                </Alert>
              )}

              {!!summary?.release?.count && (
                <Alert severity="warning" sx={{ mb: 2 }}>
                  <Typography variant="subtitle2" fontWeight={800} gutterBottom>
                    {summary.release.count} truck(s) the TC has today are not on this sheet
                  </Typography>
                  <Typography variant="caption" display="block" sx={{ mb: 0.75 }}>
                    {summary.release.trucks.slice(0, 30).map((t) => `${t.registration} (${t.tc})`).join(' · ')}
                    {summary.release.count > 30 ? ` …and ${summary.release.count - 30} more` : ''}
                  </Typography>
                  <Stack direction="row" alignItems="center" component="label" sx={{ cursor: 'pointer' }}>
                    <Checkbox size="small" checked={releaseMissing} onChange={(e) => setReleaseMissing(e.target.checked)} inputProps={{ 'aria-label': 'Take trucks not on this sheet off the TC' }} />
                    <Typography variant="body2" fontWeight={700}>Take them off the TC, so the TC has only the trucks on this sheet</Typography>
                  </Stack>
                </Alert>
              )}

              {parseErrors.length > 0 && (
                <Alert severity="warning" sx={{ mb: 2 }}>
                  <Typography variant="body2" fontWeight={700}>
                    {parseErrors.some((m) => /missing required column/i.test(m))
                      ? 'Column headers could not be matched'
                      : `${parseErrors.length} spreadsheet row(s) are missing required values.`}
                  </Typography>
                  {parseErrors.slice(0, 5).map((message, index) => (
                    <Typography key={`${message}-${index}`} variant="caption" display="block">{message}</Typography>
                  ))}
                  {parseErrors.length > 5 && <Typography variant="caption">...and {parseErrors.length - 5} more.</Typography>}
                </Alert>
              )}

              {!!summary?.newAssetRows && (
                <Alert severity="error" sx={{ mb: 2 }}>
                  <Typography variant="subtitle2" fontWeight={800} gutterBottom>
                    {summary.newAssetRows} row(s) would add a truck or trailer that is not on your fleet
                  </Typography>
                  <Typography variant="body2" sx={{ mb: 1 }}>
                    A dispatch sheet normally references vehicles you already have, so this is usually a
                    mistyped registration. Importing it creates an asset that does not exist, and leaves
                    the real one unhooked.
                  </Typography>
                  {(summary.newAssetWarnings || []).slice(0, 8).map((message, index) => (
                    <Typography key={`${message}-${index}`} variant="caption" display="block" sx={{ mb: 0.25 }}>
                      • {message}
                    </Typography>
                  ))}
                  {(summary.newAssetWarnings || []).length > 8 && (
                    <Typography variant="caption">...and {summary.newAssetWarnings.length - 8} more.</Typography>
                  )}
                  <Typography variant="body2" fontWeight={700} sx={{ mt: 1 }}>
                    Fix the spelling in your sheet and upload again, or clear those rows below if the
                    vehicles really are new.
                  </Typography>
                </Alert>
              )}

              {!!summary?.identifierConflictCount && (
                <Alert severity="warning" sx={{ mb: 2 }}>
                  {summary.identifierConflictCount} duplicate licence or passport value(s) were found. Those identifier values will be skipped; the driver name, truck assignment, and other valid details can still be imported.
                </Alert>
              )}

              {hasExternalDriverWarnings && (
                <Alert
                  severity="warning"
                  sx={{ mb: 2 }}
                  action={(
                    <Stack direction="row" spacing={0.75}>
                      <Button
                        color="inherit"
                        size="small"
                        onClick={() => window.open('/settings?tab=fleet-settings', '_blank', 'noopener,noreferrer')}
                      >
                        Open Fleet settings
                      </Button>
                      <Button color="inherit" size="small" disabled={busy || !file} onClick={() => runPreview(file)}>
                        Recheck preview
                      </Button>
                    </Stack>
                  )}
                >
                  Rows with unmatched drivers are blocked because external drivers are disabled. Open Fleet settings, enable the option, then recheck this preview before importing the complete truck, trailer, driver, and TC set.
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
                            <Checkbox
                              checked={!!included[p.row]}
                              disabled={!canSelect}
                              onChange={() => toggleRow(p.row)}
                            />
                          </TableCell>
                          <TableCell>{p.row}</TableCell>
                          <TableCell><Chip size="small" color={meta.color} label={meta.label} /></TableCell>
                          <TableCell sx={{ minWidth: 260 }}><ImportRowMessage row={p} /></TableCell>
                          {columns.map((c) => (
                            <TableCell key={c.key} sx={c.bold ? { fontWeight: 700 } : undefined}>
                              {p[c.key] || (c.emptyLabel ? <Typography variant="caption" color="text.secondary">{c.emptyLabel}</Typography> : '—')}
                            </TableCell>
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
            </>
          )}

          {step === 'done' && result && (
            <Box>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
                {Object.entries(result)
                  .filter(([k, v]) => !['errors', 'warnings'].includes(k) && Number(v) > 0)
                  .map(([k, v]) => <Chip key={k} size="small" color="success" icon={<CheckCircleIcon />} label={`${v} ${resultLabels[k] || k}`} />)}
              </Stack>
              {result.warnings?.length > 0 && (
                <Alert severity="info" sx={{ mb: 1 }}>{result.warnings.length} note(s) during import.</Alert>
              )}
              {!!result.identifierConflicts?.length && (
                <Alert severity="warning" sx={{ mb: 1 }}>
                  {result.identifierConflictCount || result.identifierConflicts.length} duplicate licence/passport value(s) were skipped; the other imported details were kept.
                </Alert>
              )}
              {result.errors?.length > 0 && (
                <Alert severity="warning">{result.errors.length} row(s) need attention.</Alert>
              )}
              <Button sx={{ mt: 1 }} size="small" startIcon={<DownloadIcon />} onClick={() => downloadImportSummary(result, title)}>
                Download Excel summary
              </Button>
              {!result.errors?.length && <Alert severity="success">{title} completed.</Alert>}
            </Box>
          )}

        </DialogContent>
        <DialogActions sx={{ px: 2.5, py: 1.25, gap: 1 }}>
          {busy && (
            <Box sx={{ flex: 1, minWidth: 260, mr: 1 }} aria-live="polite">
              <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ mb: 0.75 }}>
                <Typography variant="body2" fontWeight={700}>{progressLabel}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {progressPercent == null
                    ? 'Please wait…'
                    : `${progress.phaseProcessed ?? progress.processed} / ${progress.phaseTotal ?? progress.total} rows (${progressPercent}%)`}
                </Typography>
              </Stack>
              <LinearProgress
                variant={progressPercent == null ? 'indeterminate' : 'determinate'}
                value={progressPercent ?? undefined}
                sx={{ height: 8, borderRadius: 999 }}
              />
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                Keep this window open while the file is processed.
              </Typography>
            </Box>
          )}
          {step === 'preview' && (
            <>
              <Button size="small" onClick={() => { reset(); setStep('upload'); }} disabled={busy}>Back</Button>
              <Button size="small" variant="contained" color={color} disabled={busy || !selectedCount} onClick={requestImport}>
                Import {selectedCount} row{selectedCount === 1 ? '' : 's'}
              </Button>
            </>
          )}
          {step !== 'preview' && <Button size="small" onClick={() => setOpen(false)} disabled={busy}>Close</Button>}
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

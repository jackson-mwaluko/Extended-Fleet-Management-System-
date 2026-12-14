import { useRef, useState } from 'react';
import {
  Button, Stack, DialogContent, Typography, Box, Alert, LinearProgress, Chip, Checkbox, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
} from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from './ModernDialog.jsx';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import UploadIcon from '@mui/icons-material/FileUploadOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import { downloadFile } from '../../api/client.js';
import { postImportMultipart } from '../../utils/streamImport.js';
import { useToast } from '../../context/ToastContext.jsx';
import { buildBulkImportSelection, filterBulkImportRows, isBulkImportRowError, isBulkImportRowSelectable } from '../../utils/bulkImport.js';
import { ImportIssuesPanel, ImportRowMessage, importErrorRowSx } from './BulkImportIssues.jsx';

const DEFAULT_STATUS_META = {
  ready: { label: 'Ready', color: 'success' },
  invalid: { label: 'Invalid row', color: 'error' },
};

/**
 * @param {string} exportUrl  e.g. "/assets/export.xlsx"
 * @param {string} [templateUrl]  clean import template (.xlsx)
 * @param {string} importUrl  e.g. "/assets/import" (optional; omit to hide Import)
 * @param {string} entity     label, e.g. "assets"
 * @param {string[]} sampleColumns  header names shown in the import hint
 * @param {object} importExtra  extra fields sent with upload (e.g. { kind: 'drivers' })
 * @param {function} onImported callback after a successful import (to refresh)
 * @param {string} [previewUrl]  when set, upload goes here first for a zero-write
 *   review step before commit — omit to keep the old upload-immediately behavior
 * @param {Array<{key:string,label:string,bold?:boolean}>} [columns]  preview
 *   table columns, only used when previewUrl is set
 * @param {object} [statusMeta]  per-row status -> {label,color}, only used when
 *   previewUrl is set
 */
export default function ImportExportBar({
  exportUrl, templateUrl, importUrl, entity = 'records', sampleColumns = [], importExtra = {}, onImported,
  previewUrl, columns = [], statusMeta = DEFAULT_STATUS_META,
}) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [fileName, setFileName] = useState('');
  const [step, setStep] = useState('upload');
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState([]);
  const [rowFilter, setRowFilter] = useState('all');
  const tableRef = useRef(null);
  const [parseErrors, setParseErrors] = useState([]);
  const [summary, setSummary] = useState(null);
  const [included, setIncluded] = useState({});
  const [progress, setProgress] = useState(null);

  const doExport = async () => {
    try {
      await downloadFile(exportUrl, `${entity}.xlsx`);
    } catch {
      toast.error('Export failed. Please try again.');
    }
  };

  const doTemplate = async () => {
    if (!templateUrl) return;
    try {
      await downloadFile(templateUrl, `${entity}-template.xlsx`);
    } catch {
      toast.error('Could not download the import template.');
    }
  };

  const doCommit = async (uploadFile, excludeRows) => {
    setBusy(true);
    setProgress(null);
    try {
      const data = await postImportMultipart(importUrl, uploadFile, {
        onProgress: setProgress,
        excludeRows,
        formFields: importExtra,
      });
      setResult(data || {});
      setStep('result');
      if (data?.inserted > 0) {
        toast.success(`${data.inserted} ${entity} imported.`);
        onImported?.();
      } else {
        toast.info('No new rows were imported.');
      }
    } catch (err) {
      toast.error(err.message || 'Import failed. Check the file format.');
    } finally { setBusy(false); setProgress(null); }
  };

  const handleFile = async (e) => {
    const uploadFile = e.target.files?.[0];
    e.target.value = '';
    if (!uploadFile) return;
    setFileName(uploadFile.name);
    setResult(null);

    if (!previewUrl) {
      await doCommit(uploadFile, []);
      return;
    }

    setBusy(true);
    setProgress(null);
    try {
      const data = await postImportMultipart(previewUrl, uploadFile, {
        onProgress: setProgress,
        formFields: importExtra,
      });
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
        toast.warning(parseHint || 'No data rows found — check headers match the template.');
      } else toast.success(`${data?.summary?.ready || 0} row(s) ready to import`);
    } catch (err) {
      toast.error(err.message || 'Preview failed. Check the file format.');
    } finally { setBusy(false); setProgress(null); }
  };

  const toggleRow = (row) => setIncluded((prev) => ({ ...prev, [row]: !prev[row] }));
  const toggleAllReady = (checked) => {
    const next = { ...included };
    preview.forEach((p) => { if (isBulkImportRowSelectable(p)) next[p.row] = checked; });
    setIncluded(next);
  };
  const selectedCount = preview.filter((p) => included[p.row]).length;

  const runImport = () => {
    if (!file) return;
    const excludeRows = preview.filter((p) => !included[p.row]).map((p) => p.row);
    doCommit(file, excludeRows);
  };

  const closeDialog = () => {
    setOpen(false);
    setStep('upload');
    setFile(null);
    setPreview([]);
    setParseErrors([]);
    setSummary(null);
    setIncluded({});
  };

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
      <Stack direction="row" spacing={1}>
        <Button variant="outlined" startIcon={<DownloadIcon />} onClick={doExport} size="small">Export</Button>
        {importUrl && <Button variant="outlined" startIcon={<UploadIcon />} onClick={() => { setResult(null); setFileName(''); setParseErrors([]); setStep('upload'); setOpen(true); }} size="small">Import</Button>}
      </Stack>

      <Dialog open={open} onClose={() => !busy && closeDialog()} maxWidth={step === 'preview' ? 'md' : 'sm'} fullWidth>
        <DialogTitle>Import {entity}</DialogTitle>
        <DialogContent>
          {step === 'upload' && (
            <>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                Upload an <b>.xlsx</b> or <b>.csv</b> file. Use <b>Download template</b> for the correct column layout — you can upload that file directly after filling it in.
              </Typography>
              {sampleColumns.length > 0 && (
                <Box sx={{ mb: 2 }}>
                  <Typography variant="caption" color="text.secondary" fontWeight={700}>Expected columns</Typography>
                  <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                    {sampleColumns.map((c) => <Chip key={c} label={c} size="small" variant="outlined" />)}
                  </Stack>
                </Box>
              )}

              {templateUrl && (
                <Button variant="outlined" startIcon={<DownloadIcon />} onClick={doTemplate} fullWidth sx={{ mb: 1.5 }}>
                  Download template
                </Button>
              )}

              <Button component="label" variant="contained" startIcon={<UploadIcon />} disabled={busy} fullWidth sx={{ py: 1.5 }}>
                {busy ? 'Reading…' : (fileName || 'Choose .xlsx or .csv file')}
                <input type="file" hidden accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={handleFile} />
              </Button>

              {busy && (
                <>
                  <LinearProgress
                    variant={progress?.total ? 'determinate' : 'indeterminate'}
                    value={progress?.total ? Math.min(100, Math.round((progress.processed / progress.total) * 100)) : 0}
                    sx={{ mt: 2 }}
                  />
                  {progress?.total > 0 && (
                    <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.75 }}>
                      {progress.processed} of {progress.total} rows
                    </Typography>
                  )}
                </>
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

              {busy && <LinearProgress sx={{ mt: 2 }} />}
            </>
          )}

          {step === 'result' && result && (
            <Alert severity={result.inserted > 0 ? 'success' : 'info'} icon={<CheckCircleIcon />}>
              <Typography variant="body2" fontWeight={700}>{result.inserted} imported · {result.skippedCount} skipped</Typography>
              {result.skipped?.length > 0 && (
                <Box sx={{ mt: 1, maxHeight: 140, overflow: 'auto' }}>
                  {result.skipped.slice(0, 20).map((s, i) => (
                    <Typography key={i} variant="caption" display="block" color="text.secondary">
                      {s.row ? `Row ${s.row}: ` : ''}{s.reason}
                    </Typography>
                  ))}
                  {result.skipped.length > 20 && <Typography variant="caption" color="text.secondary">…and {result.skipped.length - 20} more</Typography>}
                </Box>
              )}
            </Alert>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          {step === 'preview' && (
            <>
              <Button onClick={() => setStep('upload')} disabled={busy}>Back</Button>
              <Button variant="contained" disabled={busy || !selectedCount} onClick={runImport}>
                Import {selectedCount} row{selectedCount === 1 ? '' : 's'}
              </Button>
            </>
          )}
          {step !== 'preview' && <Button onClick={closeDialog} disabled={busy}>Close</Button>}
        </DialogActions>
      </Dialog>
    </>
  );
}

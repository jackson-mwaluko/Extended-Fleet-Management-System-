import { useState } from 'react';
import {
  Button, Stack, Dialog, DialogTitle, DialogContent, DialogActions, Typography,
  Box, Alert, LinearProgress, Chip,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import UploadIcon from '@mui/icons-material/FileUploadOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import { api, downloadFile } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';

/**
 * @param {string} exportUrl  e.g. "/assets/export.xlsx"
 * @param {string} [templateUrl]  clean import template (.xlsx)
 * @param {string} importUrl  e.g. "/assets/import" (optional; omit to hide Import)
 * @param {string} entity     label, e.g. "assets"
 * @param {string[]} sampleColumns  header names shown in the import hint
 * @param {object} importExtra  extra fields sent with upload (e.g. { kind: 'drivers' })
 * @param {function} onImported callback after a successful import (to refresh)
 */
export default function ImportExportBar({
  exportUrl, templateUrl, importUrl, entity = 'records', sampleColumns = [], importExtra = {}, onImported,
}) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [fileName, setFileName] = useState('');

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

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFileName(file.name);
    setResult(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      Object.entries(importExtra).forEach(([key, val]) => {
        if (val != null) form.append(key, String(val));
      });
      const { data } = await api.post(importUrl, form, {
        _silent: true,
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setResult(data.data);
      if (data.data.inserted > 0) {
        toast.success(`${data.data.inserted} ${entity} imported.`);
        onImported?.();
      } else {
        toast.info('No new rows were imported.');
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Import failed. Check the file format.');
    } finally { setBusy(false); }
  };

  return (
    <>
      <Stack direction="row" spacing={1}>
        <Button variant="outlined" startIcon={<DownloadIcon />} onClick={doExport} size="small">Export</Button>
        {importUrl && <Button variant="outlined" startIcon={<UploadIcon />} onClick={() => { setResult(null); setFileName(''); setOpen(true); }} size="small">Import</Button>}
      </Stack>

      <Dialog open={open} onClose={() => !busy && setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Import {entity}</DialogTitle>
        <DialogContent>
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
            {fileName || 'Choose .xlsx or .csv file'}
            <input type="file" hidden accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={handleFile} />
          </Button>

          {busy && <LinearProgress sx={{ mt: 2 }} />}

          {result && (
            <Alert severity={result.inserted > 0 ? 'success' : 'info'} icon={<CheckCircleIcon />} sx={{ mt: 2 }}>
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
          <Button onClick={() => setOpen(false)} disabled={busy}>Close</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

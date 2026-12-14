import { useEffect, useRef, useState } from 'react';
import { Button, DialogContent, Stack, Typography, Alert, List, ListItem, ListItemText, Box, LinearProgress } from '@mui/material';
import { Dialog, DialogTitle, DialogActions } from './ModernDialog.jsx';
import UploadFileIcon from '@mui/icons-material/UploadFileOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';

// Downloads a blob response to the browser.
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

/**
 * Toolbar with Export, Template, and Import actions for a list resource.
 * Any of exportUrl / templateUrl / importUrl may be omitted to hide that action.
 */
export default function BulkTools({ label = 'records', exportUrl, templateUrl, importUrl, canExport = true, canImport = true, onDone, openSignal = 0, buttonSx }) {
  const { toast } = useToast();
  const fileRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  // A parent can open the import dialog from elsewhere (an empty state, say) by bumping openSignal.
  useEffect(() => { if (openSignal) { setResult(null); setOpen(true); } }, [openSignal]);

  const doExport = async () => { try { await downloadBlob(exportUrl, 'export.xlsx'); } catch { toast.error('Export failed'); } };
  const doTemplate = async () => { try { await downloadBlob(templateUrl, 'template.xlsx'); } catch { toast.error('Could not download template'); } };

  const doImport = async (file) => {
    if (!file) return;
    setBusy(true); setResult(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const { data } = await api.post(importUrl, fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      setResult(data.data);
      if (data.data?.createdCount) toast.success(`Imported ${data.data.createdCount} ${label}`);
      else toast.warning('No rows were imported');
      onDone?.();
    } catch (e) {
      const d = e.response?.data;
      setResult(d?.data || { created: [], createdCount: 0, errors: [d?.message || 'Import failed'] });
      toast.error(d?.message || 'Import failed');
    } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };

  return (
    <>
      {exportUrl && canExport && <Button variant="outlined" startIcon={<DownloadIcon />} onClick={doExport} sx={buttonSx}>Export</Button>}
      {importUrl && canImport && <Button variant="outlined" startIcon={<UploadFileIcon />} onClick={() => { setResult(null); setOpen(true); }} sx={buttonSx}>Import</Button>}

      <Dialog open={open} onClose={() => !busy && setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Import {label}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Download the template, fill one row per record, then upload. Required columns are marked with *.
          </Typography>
          {templateUrl && <Button variant="text" startIcon={<DescriptionIcon />} onClick={doTemplate} sx={{ mb: 2 }}>Download Excel template</Button>}

          <input ref={fileRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => doImport(e.target.files?.[0])} />
          <Button variant="contained" startIcon={<UploadFileIcon />} disabled={busy} onClick={() => fileRef.current?.click()} fullWidth>
            {busy ? 'Uploading…' : 'Choose file & upload'}
          </Button>
          {busy && <LinearProgress sx={{ mt: 2 }} />}

          {result && (
            <Box sx={{ mt: 2 }}>
              {result.createdCount > 0 && <Alert severity="success" sx={{ mb: 1 }}>Created {result.createdCount} {label}.</Alert>}
              {result.errors?.length > 0 && (
                <Alert severity={result.createdCount ? 'warning' : 'error'}>
                  <Typography variant="body2" fontWeight={700} gutterBottom>{result.errors.length} row(s) had issues:</Typography>
                  <List dense sx={{ maxHeight: 180, overflow: 'auto', py: 0 }}>
                    {result.errors.slice(0, 40).map((er, i) => <ListItem key={i} sx={{ py: 0 }}><ListItemText primaryTypographyProps={{ variant: 'caption' }} primary={er} /></ListItem>)}
                  </List>
                </Alert>
              )}
            </Box>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setOpen(false)} disabled={busy}>Close</Button></DialogActions>
      </Dialog>
    </>
  );
}

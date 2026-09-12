import { useRef, useState } from 'react';
import {
  Button, Dialog, DialogTitle, DialogContent, DialogActions, Stack, Typography, Alert,
  List, ListItem, ListItemText, Box, LinearProgress, Chip, Card, alpha,
} from '@mui/material';
import UploadFileIcon from '@mui/icons-material/UploadFileOutlined';
import DescriptionIcon from '@mui/icons-material/DescriptionOutlined';
import CloudUploadIcon from '@mui/icons-material/CloudUploadOutlined';
import CheckCircleIcon from '@mui/icons-material/CheckCircleOutline';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';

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

// Human labels for the numeric fields the fleet importers can return.
const RESULT_LABELS = {
  created: 'created', updated: 'updated', trips: 'trips created', trucks: 'trucks added', trailers: 'trailers added',
  drivers: 'drivers linked', hooked: 'trailers hooked', documents: 'compliance records updated', unchanged: 'rows unchanged', skipped: 'skipped',
  assigned: 'trucks assigned', rowsProcessed: 'rows processed',
  trucksCreated: 'trucks created', trucksMatched: 'trucks matched', trucksUpdated: 'trucks updated', truckFieldsUpdated: 'truck fields filled',
  trailersCreated: 'trailers created', trailersMatched: 'trailers matched', trailersUpdated: 'trailers updated', trailerFieldsUpdated: 'trailer fields filled',
  driversCreated: 'drivers created', driversMatched: 'drivers matched', driversUpdated: 'drivers updated', driverFieldsUpdated: 'driver fields filled',
  setsCreated: 'complete sets created', setsUpdated: 'complete sets updated', trailersHooked: 'trailers hooked', trailersReassigned: 'trailers reassigned',
  driverAssignments: 'driver assignments updated', driversReassigned: 'drivers reassigned', documentsCreated: 'documents added', documentsUpdated: 'documents updated',
};
const RESULT_COLORS = {
  created: 'success', updated: 'info', trucks: 'success', trailers: 'success', drivers: 'primary', hooked: 'secondary', documents: 'info', unchanged: 'default', skipped: 'warning', assigned: 'success',
  rowsProcessed: 'default', trucksCreated: 'success', trucksMatched: 'info', trucksUpdated: 'info', truckFieldsUpdated: 'info', trailersCreated: 'success', trailersMatched: 'info', trailersUpdated: 'info', trailerFieldsUpdated: 'info',
  driversCreated: 'success', driversMatched: 'info', driversUpdated: 'info', driverFieldsUpdated: 'info', setsCreated: 'success', setsUpdated: 'primary', trailersHooked: 'secondary', trailersReassigned: 'warning', driverAssignments: 'primary', driversReassigned: 'warning', documentsCreated: 'success', documentsUpdated: 'info',
};

/**
 * Fleet bulk-import UI. Renders either a compact button (variant="button", for
 * the Vehicles/Trailers list headers) or a full tile (variant="card", for the
 * dedicated Bulk Import hub). Uploads a spreadsheet to `importUrl` and shows a
 * rich, colour-coded summary of what happened.
 */
export default function FleetBulkImport({
  title, description, icon: Icon = CloudUploadIcon, color = 'primary',
  templateUrl, sampleUrl, importUrl, helpLines = [], variant = 'button', buttonLabel = 'Bulk import', buttonVariant = 'outlined', onDone,
}) {
  const { toast } = useToast();
  const fileRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const grab = async (url, name) => { try { await downloadBlob(url, name); } catch { toast.error('Download failed'); } };

  const doImport = async (file) => {
    if (!file) return;
    setBusy(true); setResult(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const { data } = await api.post(importUrl, fd, { headers: { 'Content-Type': 'multipart/form-data' }, _silent: true });
      setResult(data.data);
      const total = Object.entries(data.data || {}).filter(([k]) => !['errors', 'warnings', 'skipped'].includes(k)).reduce((s, [, v]) => s + (Number(v) || 0), 0);
      if (total > 0) toast.success('Import complete'); else toast.warning('Nothing was imported — check the errors below');
      onDone?.();
    } catch (e) {
      const d = e.response?.data;
      setResult(d?.data || { skipped: 0, errors: [d?.message || 'Import failed'] });
      toast.error(d?.message || 'Import failed');
    } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };

  const openDialog = () => { setResult(null); setOpen(true); };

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
      <Button variant={buttonVariant} color={color} startIcon={<UploadFileIcon />} onClick={openDialog}>{buttonLabel}</Button>
    );

  return (
    <>
      {trigger}

      <Dialog open={open} onClose={() => !busy && setOpen(false)} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3, border: '1px solid', borderColor: (t) => alpha(t.palette.grey[500], t.palette.mode === 'light' ? 0.2 : 0.32) } }}>
        <DialogTitle sx={{ fontWeight: 800, bgcolor: (t) => alpha(t.palette.grey[500], t.palette.mode === 'light' ? 0.06 : 0.12), borderBottom: '1px solid', borderColor: (t) => alpha(t.palette.grey[500], 0.18) }}>{title}</DialogTitle>
        <DialogContent dividers>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 2 }}>
            {templateUrl && <Button variant="text" startIcon={<DescriptionIcon />} onClick={() => grab(templateUrl, 'template.xlsx')}>Download template</Button>}
            {sampleUrl && <Button variant="text" startIcon={<DescriptionIcon />} onClick={() => grab(sampleUrl, 'fleet-bulk-import-sample.xlsx')}>All-in-one sample workbook</Button>}
          </Stack>

          {helpLines.length > 0 && (
            <Box sx={{ mb: 2, p: 1.5, borderRadius: 2, bgcolor: (t) => alpha(t.palette.info.main, 0.08) }}>
              {helpLines.map((line, i) => <Typography key={i} variant="caption" color="text.secondary" display="block">• {line}</Typography>)}
            </Box>
          )}

          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => doImport(e.target.files?.[0])} />
          <Button variant="contained" color={color} startIcon={<UploadFileIcon />} disabled={busy} onClick={() => fileRef.current?.click()} fullWidth size="large">
            {busy ? 'Uploading…' : 'Choose spreadsheet & import'}
          </Button>
          {busy && <LinearProgress sx={{ mt: 2 }} />}

          {result && (
            <Box sx={{ mt: 2.5 }}>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
                {Object.entries(result)
                  .filter(([k, v]) => !['errors', 'warnings'].includes(k) && Number(v) > 0)
                  .map(([k, v]) => <Chip key={k} size="small" color={RESULT_COLORS[k] || 'default'} icon={k === 'skipped' ? undefined : <CheckCircleIcon />} label={`${v} ${RESULT_LABELS[k] || k}`} />)}
              </Stack>
              {result.warnings?.length > 0 && (
                <Alert severity="info" sx={{ mb: 1 }}>
                  <Typography variant="body2" fontWeight={700} gutterBottom>{result.warnings.length} item(s) were updated with notes:</Typography>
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
              {!result.errors?.length && <Alert severity="success">Import completed successfully. Existing matching records were updated instead of duplicated.</Alert>}
            </Box>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setOpen(false)} disabled={busy}>Close</Button></DialogActions>
      </Dialog>
    </>
  );
}

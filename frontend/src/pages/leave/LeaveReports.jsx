import { useEffect, useState, useCallback } from 'react';
import { Box, Card, CardContent, Button, Stack, TextField, MenuItem, CircularProgress, Typography } from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import { api } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';

const REPORTS = [
  { key: 'balances', label: 'Leave balances' },
  { key: 'utilization', label: 'Leave utilization' },
  { key: 'liability', label: 'Leave liability' },
  { key: 'currently-on-leave', label: 'Currently on leave' },
  { key: 'upcoming', label: 'Upcoming leave' },
  { key: 'by-department', label: 'Leave by department' },
  { key: 'by-company', label: 'Leave by company' },
  { key: 'by-type', label: 'Leave by type' },
  { key: 'rejected', label: 'Rejected leave' },
  { key: 'expired', label: 'Expired leave' },
  { key: 'carry-forward', label: 'Carry-forward balances' },
];

const titleize = (k) => k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());

async function downloadBlob(url, filename) {
  const res = await api.get(url, { responseType: 'blob' });
  const href = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = href; a.download = filename; document.body.appendChild(a); a.click();
  a.remove(); URL.revokeObjectURL(href);
}

export default function LeaveReports() {
  const { toast } = useToast();
  const [report, setReport] = useState('balances');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try { setRows((await api.get(`/leave/reports/${report}`)).data.data || []); }
    catch { toast.error('Could not load report'); setRows([]); }
    finally { setLoading(false); }
  }, [report, toast]);
  useEffect(() => { load(); }, [load]);

  const columns = rows.length
    ? Object.keys(rows[0]).map((k) => ({ field: k, headerName: titleize(k), flex: 1, minWidth: 120 }))
    : [];
  const withId = rows.map((r, i) => ({ id: i, ...r }));

  return (
    <Box>
      <PageHeader title="Leave Reports" subtitle="HR analytics across your companies" />
      <Card sx={{ mb: 2 }}>
        <CardContent>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
            <TextField select label="Report" size="small" value={report} onChange={(e) => setReport(e.target.value)} sx={{ minWidth: 260 }}>
              {REPORTS.map((r) => <MenuItem key={r.key} value={r.key}>{r.label}</MenuItem>)}
            </TextField>
            <Box sx={{ flex: 1 }} />
            <Button startIcon={<DownloadIcon />} variant="outlined" onClick={() => downloadBlob(`/leave/reports/${report}?export=xlsx`, `${report}.xlsx`)} disabled={!rows.length}>Export xlsx</Button>
          </Stack>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          {loading ? <Box sx={{ display: 'grid', placeItems: 'center', height: 300 }}><CircularProgress /></Box>
            : rows.length ? (
              <Box sx={{ height: 520 }}>
                <DataGrid rows={withId} columns={columns} disableRowSelectionOnClick pageSizeOptions={[25, 50, 100]} density="compact" sx={{ border: 0 }} />
              </Box>
            ) : <EmptyState title="No data" subtitle="This report has no rows for the current scope." />}
        </CardContent>
      </Card>
    </Box>
  );
}

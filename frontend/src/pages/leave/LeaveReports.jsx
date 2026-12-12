/*
 * Leave Reports: pick a report, see it in a table and export it to Excel.
 * Figure cards show the size of the open report.
 *
 * Every text size is a plain number from the shared TYPE scale, so the page
 * follows the person's Text size setting.
 */
import { useEffect, useState, useCallback } from 'react';
import { Box, Button, TextField, MenuItem, CircularProgress, Typography } from '@mui/material';
import { DataGrid } from '@mui/x-data-grid';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import ReportIcon from '@mui/icons-material/AssessmentOutlined';
import RowsIcon from '@mui/icons-material/TableRowsOutlined';
import ColumnsIcon from '@mui/icons-material/ViewColumnOutlined';
import { api } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { TYPE } from '../../theme/typeScale.js';
import {
  Empty, Foot, HR, HrPageHeader, HrPanel, Kpi, fit, hrButtonSx, hrFieldSx, hrGridSx,
} from '../../components/hr/hrUi.jsx';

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
  const label = REPORTS.find((r) => r.key === report)?.label || '';

  return (
    <Box>
      <HrPageHeader
        icon={ReportIcon}
        title="Leave Reports"
        subtitle="HR analytics across your companies"
        actions={(
          <>
            <TextField select label="Report" size="small" value={report} onChange={(e) => setReport(e.target.value)} sx={{ ...hrFieldSx, minWidth: 240 }}>
              {REPORTS.map((r) => <MenuItem key={r.key} value={r.key} sx={{ fontSize: TYPE.body }}>{r.label}</MenuItem>)}
            </TextField>
            <Button startIcon={<DownloadIcon />} variant="outlined" sx={hrButtonSx} onClick={() => downloadBlob(`/leave/reports/${report}?export=xlsx`, `${report}.xlsx`)} disabled={!rows.length}>Export xlsx</Button>
          </>
        )}
      />

      <Box sx={fit(220)}>
        <Kpi icon={ReportIcon} color={HR.primary} label="Report" value={label}><Foot>Your companies in scope</Foot></Kpi>
        <Kpi icon={RowsIcon} color={HR.blue} label="Rows" value={loading ? '…' : rows.length}><Foot>Lines in this report</Foot></Kpi>
        <Kpi icon={ColumnsIcon} color={HR.teal} label="Columns" value={loading ? '…' : columns.length}><Foot>Exported to Excel as shown</Foot></Kpi>
      </Box>

      <HrPanel icon={ReportIcon} title={label} subtitle="Sort, filter and page through the rows." sx={{ height: 'auto' }}>
          {loading ? <Box sx={{ display: 'grid', placeItems: 'center', height: 300 }}><CircularProgress /></Box>
            : rows.length ? (
              <Box sx={{ height: 520 }}>
                <DataGrid rows={withId} columns={columns} disableRowSelectionOnClick pageSizeOptions={[25, 50, 100]} density="compact" sx={hrGridSx} />
              </Box>
            ) : (
              <Box sx={{ py: 2, textAlign: 'center' }}>
                <Typography component="h3" sx={{ fontSize: TYPE.cardTitle, fontWeight: 800 }}>No data</Typography>
                <Empty>This report has no rows for the current scope.</Empty>
              </Box>
            )}
      </HrPanel>
    </Box>
  );
}

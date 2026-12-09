import { useEffect, useMemo, useState } from 'react';
import { Box, Card, CardContent, Stack, TextField, MenuItem, Button, Table, TableHead, TableRow, TableCell, TableBody, Typography, Chip } from '@mui/material';
import FileDownloadIcon from '@mui/icons-material/FileDownload';
import { api, downloadFile } from '../../api/client.js';
import { PageHeader, EmptyState } from '../../components/common/ui.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { money } from './payrollLookups.js';

export const REPORT_KINDS = [
  { value: 'paye', label: 'PAYE return' },
  { value: 'nssf', label: 'NSSF contributions' },
  { value: 'sdl', label: 'SDL return' },
  { value: 'wcf', label: 'WCF return' },
  { value: 'heslb', label: 'HESLB repayments' },
  { value: 'departmentCost', label: 'Cost by department' },
  { value: 'companyCost', label: 'Company payroll cost' },
  { value: 'loanBalances', label: 'Loan balances (today)' },
];

const lastMonth = () => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const TEXT_KEYS = new Set(['employeeNo', 'name', 'tin', 'nssfNumber', 'department', 'metric', 'reference', 'loanType', 'status']);

export default function PayrollReports() {
  const { toast } = useToast();
  const [kind, setKind] = useState('paye');
  const [periodCode, setPeriodCode] = useState(lastMonth());
  const [companies, setCompanies] = useState([]);
  const [companyId, setCompanyId] = useState('');
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);

  // Companies the user runs payroll for, read off the periods they can see.
  useEffect(() => {
    Promise.all([
      api.get('/payroll/periods', { _silent: true }).then((r) => r.data?.data || []).catch(() => []),
      api.get('/companies', { _silent: true }).then((r) => r.data?.data || []).catch(() => []),
    ]).then(([periods, all]) => {
      const nameOf = new Map(all.map((c) => [c.id, c.name]));
      const ids = [...new Set(periods.map((p) => p.companyId).filter(Boolean))];
      const list = ids.map((id) => ({ id, name: nameOf.get(id) || id }));
      setCompanies(list);
      if (list.length === 1) setCompanyId(list[0].id);
    });
  }, []);

  const params = useMemo(() => {
    const p = new URLSearchParams();
    if (kind !== 'loanBalances') p.set('periodCode', periodCode);
    if (companyId) p.set('companyId', companyId);
    return p;
  }, [kind, periodCode, companyId]);

  const run = async () => {
    setLoading(true);
    try {
      const r = await api.get(`/payroll/reports/${kind}?${params}`);
      setReport(r.data?.data || null);
    } catch (e) {
      setReport(null);
      toast.error(e.response?.data?.message || 'Could not load the report');
    } finally { setLoading(false); }
  };

  const exportXlsx = async () => {
    const p = new URLSearchParams(params);
    p.set('export', 'xlsx');
    try { await downloadFile(`/payroll/reports/${kind}?${p}`, `payroll-${kind}.xlsx`); } catch { toast.error('Export failed'); }
  };

  return (
    <Box>
      <PageHeader title="Payroll Reports" subtitle="Monthly statutory returns and payroll cost, from locked runs only (reversed runs are left out)" />
      <Card variant="outlined" sx={{ mb: 2 }}>
        <CardContent>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
            <TextField select size="small" label="Report" value={kind} onChange={(e) => { setKind(e.target.value); setReport(null); }} sx={{ minWidth: 220 }}>
              {REPORT_KINDS.map((k) => <MenuItem key={k.value} value={k.value}>{k.label}</MenuItem>)}
            </TextField>
            {kind !== 'loanBalances' && (
              <TextField size="small" type="month" label="Month" value={periodCode} onChange={(e) => { setPeriodCode(e.target.value); setReport(null); }} InputLabelProps={{ shrink: true }} />
            )}
            {companies.length > 1 && (
              <TextField select size="small" label="Company" value={companyId} onChange={(e) => { setCompanyId(e.target.value); setReport(null); }} sx={{ minWidth: 200 }}>
                {companies.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
              </TextField>
            )}
            <Button variant="contained" onClick={run} disabled={loading || (kind !== 'loanBalances' && !periodCode)}>Show</Button>
            <Button startIcon={<FileDownloadIcon />} onClick={exportXlsx} disabled={!report || !report.rows.length}>Excel</Button>
          </Stack>
        </CardContent>
      </Card>

      {report && (
        <Card variant="outlined">
          <CardContent>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1, flexWrap: 'wrap' }}>
              <Typography variant="subtitle1" fontWeight={600}>{report.title}</Typography>
              {(report.runs || []).map((r) => <Chip key={r} size="small" label={r} />)}
            </Stack>
            {report.rows.length === 0 ? (
              <EmptyState title="Nothing to report" subtitle={kind === 'loanBalances' ? 'No loans are being repaid.' : 'No locked payroll run for this month.'} />
            ) : (
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>{report.columns.map((c) => <TableCell key={c.key} align={TEXT_KEYS.has(c.key) ? 'left' : 'right'}>{c.header}</TableCell>)}</TableRow>
                  </TableHead>
                  <TableBody>
                    {report.rows.map((row, i) => {
                      const total = row.name === 'TOTAL' || row.department === 'TOTAL';
                      return (
                        <TableRow key={i} sx={total ? { '& td': { fontWeight: 700 } } : undefined}>
                          {report.columns.map((c) => (
                            <TableCell key={c.key} align={TEXT_KEYS.has(c.key) ? 'left' : 'right'}>
                              {TEXT_KEYS.has(c.key) || c.key === 'headcount' || (c.key === 'amount' && ['Runs', 'Employees'].includes(row.metric)) ? (row[c.key] ?? '—') : money(row[c.key])}
                            </TableCell>
                          ))}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </Box>
            )}
          </CardContent>
        </Card>
      )}
    </Box>
  );
}

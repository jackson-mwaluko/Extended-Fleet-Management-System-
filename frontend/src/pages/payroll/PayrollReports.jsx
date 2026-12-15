import { useEffect, useMemo, useState } from 'react';
import { Box, Stack, TextField, MenuItem, Button, Table, TableHead, TableRow, TableCell, TableBody } from '@mui/material';
import { alpha } from '@mui/material/styles';
import FileDownloadIcon from '@mui/icons-material/FileDownload';
import ReportIcon from '@mui/icons-material/AssessmentOutlined';
import FilterIcon from '@mui/icons-material/TuneRounded';
import RunIcon from '@mui/icons-material/LockOutlined';
import RowsIcon from '@mui/icons-material/FormatListNumberedRounded';
import TableIcon from '@mui/icons-material/TableChartOutlined';
import { api, downloadFile } from '../../api/client.js';
import { Foot, HR, HrPageHeader, HrPanel, Kpi, Pill, fit, hrButtonSx, hrFieldSx, hrTableSx } from '../../components/hr/hrUi.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { PayEmpty, periodLabel } from './payrollUi.jsx';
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
      api.get('/companies', { params: { view: 'switcher' }, _silent: true }).then((r) => r.data?.data || []).catch(() => []),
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

  const lines = report ? report.rows.filter((row) => row.name !== 'TOTAL' && row.department !== 'TOTAL').length : 0;
  const kindLabel = REPORT_KINDS.find((k) => k.value === kind)?.label || kind;

  return (
    <Box>
      <HrPageHeader icon={ReportIcon} title="Payroll Reports" subtitle="Monthly statutory returns and payroll cost, from locked runs only (reversed runs are left out)" />
      <HrPanel icon={FilterIcon} title="Choose a report" subtitle={kind === 'loanBalances' ? 'Balances as they stand today' : 'One month at a time'} sx={{ height: 'auto', mb: 2 }}>
        <Box sx={{ display: 'grid', gap: 1.5, alignItems: 'center', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))' }}>
          <TextField select size="small" label="Report" value={kind} onChange={(e) => { setKind(e.target.value); setReport(null); }} sx={hrFieldSx}>
            {REPORT_KINDS.map((k) => <MenuItem key={k.value} value={k.value} sx={{ fontSize: TYPE.body }}>{k.label}</MenuItem>)}
          </TextField>
          {kind !== 'loanBalances' && (
            <TextField size="small" type="month" label="Month" value={periodCode} onChange={(e) => { setPeriodCode(e.target.value); setReport(null); }} InputLabelProps={{ shrink: true }} sx={hrFieldSx} />
          )}
          {companies.length > 1 && (
            <TextField select size="small" label="Company" value={companyId} onChange={(e) => { setCompanyId(e.target.value); setReport(null); }} sx={hrFieldSx}>
              {companies.map((c) => <MenuItem key={c.id} value={c.id} sx={{ fontSize: TYPE.body }}>{c.name}</MenuItem>)}
            </TextField>
          )}
          <Stack direction="row" spacing={1}>
            <Button variant="contained" sx={{ ...hrButtonSx, flex: 1 }} onClick={run} disabled={loading || (kind !== 'loanBalances' && !periodCode)}>Show</Button>
            <Button variant="outlined" startIcon={<FileDownloadIcon />} sx={{ ...hrButtonSx, flex: 1 }} onClick={exportXlsx} disabled={!report || !report.rows.length}>Excel</Button>
          </Stack>
        </Box>
      </HrPanel>

      {report && (
        <>
          <Box sx={fit(220)}>
            <Kpi icon={ReportIcon} color={HR.primary} label="Report" value={kindLabel}><Foot>{kind === 'loanBalances' ? 'As of today' : periodLabel(periodCode, { long: true })}</Foot></Kpi>
            <Kpi icon={RunIcon} color={HR.blue} label="Locked runs included" value={(report.runs || []).length}><Foot>Reversed runs are left out</Foot></Kpi>
            <Kpi icon={RowsIcon} color={HR.green} label="Lines" value={lines}><Foot>Totals row not counted</Foot></Kpi>
          </Box>
          <HrPanel icon={TableIcon} title={report.title} sx={{ height: 'auto' }}
            action={(report.runs || []).length > 0 && <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap', justifyContent: 'flex-end', maxWidth: '50%' }}>{report.runs.map((r) => <Pill key={r} tone="primary">{r}</Pill>)}</Stack>}>
            {report.rows.length === 0 ? (
              <PayEmpty icon={TableIcon} title="Nothing to report" subtitle={kind === 'loanBalances' ? 'No loans are being repaid.' : 'No locked payroll run for this month.'} />
            ) : (
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small" sx={hrTableSx}>
                  <TableHead>
                    <TableRow>{report.columns.map((c) => <TableCell key={c.key} align={TEXT_KEYS.has(c.key) ? 'left' : 'right'}>{c.header}</TableCell>)}</TableRow>
                  </TableHead>
                  <TableBody>
                    {report.rows.map((row, i) => {
                      const total = row.name === 'TOTAL' || row.department === 'TOTAL';
                      return (
                        <TableRow key={i} hover={!total} sx={total ? { '& td': { fontWeight: 850, bgcolor: (t) => alpha(t.palette.primary.main, 0.05) } } : undefined}>
                          {report.columns.map((c) => (
                            <TableCell key={c.key} align={TEXT_KEYS.has(c.key) ? 'left' : 'right'} sx={{ whiteSpace: TEXT_KEYS.has(c.key) ? undefined : 'nowrap' }}>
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
          </HrPanel>
        </>
      )}
    </Box>
  );
}

/*
 * Treasury reports, in three tabs:
 *   Payments          every Treasury payment line, filtered, grouped, as PDF or Excel
 *   Payment requests  every payment request, rejected ones included, the same way
 *   Overview          a period at a glance: what was paid (by kind, department,
 *                     account, beneficiary), what the bank refused, how fast
 *                     payments are released and paid, transfers, borrowing and
 *                     each account's cash movement
 */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, Grid, LinearProgress, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { api, downloadFile } from '../../api/client.js';
import { useToast } from '../../context/ToastContext.jsx';
import { PageHero, PillTabs, StatCard, TableCard, tableSx } from '../../components/design/index.jsx';
import TreasuryReportCentre from './TreasuryReportCentre.jsx';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import RequestIcon from '@mui/icons-material/RequestQuoteOutlined';
import OverviewIcon from '@mui/icons-material/InsightsOutlined';
import ReportIcon from '@mui/icons-material/AssessmentOutlined';
import CoinsIcon from '@mui/icons-material/SavingsOutlined';
import ReleaseIcon from '@mui/icons-material/HowToRegOutlined';
import BankIcon from '@mui/icons-material/AccountBalanceOutlined';
import RefusedIcon from '@mui/icons-material/BlockOutlined';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import { DEPARTMENT_LABEL, SOURCE_LABEL, day, errorText, isoDay, money } from './_ui.jsx';

const monthStart = () => { const d = new Date(); return isoDay(new Date(d.getFullYear(), d.getMonth(), 1, 12)); };
const hours = (h) => (h == null ? '—' : h < 48 ? `${h} h` : `${Math.round((h / 24) * 10) / 10} days`);

function Breakdown({ title, rows, label }) {
  return (
    <TableCard sx={{ height: '100%' }}>
      <Typography fontWeight={900} sx={{ px: 2, pt: 1.5 }}>{title}</Typography>
      {!rows.length ? <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>Nothing in this period.</Typography> : (
        <Table size="small" sx={tableSx}>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={`${r.key}-${r.currency}`}>
                <TableCell>{label(r)}<Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{r.count} payment{r.count === 1 ? '' : 's'}</Typography></TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 800 }}>{money(r.amount, r.currency)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </TableCard>
  );
}

function Overview() {
  const { toast } = useToast();
  const [range, setRange] = useState({ from: monthStart(), to: isoDay(new Date()) });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = () => {
    setData(null); setError('');
    api.get('/treasury/reports', { params: range, _silent: true }).then((r) => setData(r.data.data)).catch((e) => { setData({}); setError(errorText(e, 'Could not load the report.')); });
  };
  useEffect(() => { load(); }, []);
  const csv = () => downloadFile(`/treasury/reports/payments.csv?from=${range.from}&to=${range.to}`, 'treasury-payments.csv').catch(() => toast.error('Could not download it.'));
  const p = data?.payments;
  return (
    <Stack spacing={2.25}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.25} alignItems={{ md: 'center' }}>
        {['from', 'to'].map((k) => (
          <TextField key={k} size="small" type="date" label={k === 'from' ? 'From' : 'To'} InputLabelProps={{ shrink: true }} value={range[k]} onChange={(e) => setRange({ ...range, [k]: e.target.value })}
            sx={{ '& .MuiOutlinedInput-root': { borderRadius: '14px', bgcolor: 'background.paper' } }} />
        ))}
        <Button variant="contained" disableElevation onClick={load} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '14px', px: 3 }}>Show</Button>
        <Box sx={{ flex: 1 }} />
        <Button variant="outlined" startIcon={<DownloadIcon />} onClick={csv} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '14px', whiteSpace: 'nowrap', bgcolor: 'background.paper' }}>Payments (CSV)</Button>
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {!data ? <LinearProgress /> : p && (
        <>
          <Grid container spacing={1.75}>
            <Grid item xs={6} md={3}><StatCard icon={CoinsIcon} label="Paid" tone="primary" size={20} hint={`${p.count} payment${p.count === 1 ? '' : 's'}`} value={p.totals.length ? <Box>{p.totals.map((t) => <Box key={t.currency} sx={{ whiteSpace: 'nowrap' }}>{money(t.amount, t.currency)}</Box>)}</Box> : '—'} /></Grid>
            <Grid item xs={6} md={3}><StatCard icon={ReleaseIcon} label="Released in" tone="warning" value={hours(data.turnaround.releaseHours)} hint="From sent for release to released" /></Grid>
            <Grid item xs={6} md={3}><StatCard icon={BankIcon} label="Paid in" tone="info" value={hours(data.turnaround.payHours)} hint="From released to paid" /></Grid>
            <Grid item xs={6} md={3}><StatCard icon={RefusedIcon} label="Refused by the bank" tone={p.failed.length ? 'error' : 'success'} value={p.failed.length} hint={data.turnaround.emergencyReleases ? `${data.turnaround.emergencyReleases} emergency release${data.turnaround.emergencyReleases === 1 ? '' : 's'}` : null} /></Grid>
          </Grid>
          <Grid container spacing={1.5}>
            <Grid item xs={12} md={4}><Breakdown title="By kind" rows={p.bySource} label={(r) => SOURCE_LABEL[r.key] || r.key} /></Grid>
            <Grid item xs={12} md={4}><Breakdown title="By department" rows={p.byDepartment} label={(r) => DEPARTMENT_LABEL[r.key] || r.key} /></Grid>
            <Grid item xs={12} md={4}><Breakdown title="By account" rows={p.byAccount} label={(r) => r.account} /></Grid>
            <Grid item xs={12} md={6}><Breakdown title="Largest beneficiaries" rows={p.beneficiaries} label={(r) => r.key} /></Grid>
            <Grid item xs={12} md={6}>
              <TableCard sx={{ height: '100%' }}>
                <Typography fontWeight={900} sx={{ px: 2, pt: 1.5 }}>Transfers and borrowing</Typography>
                <Table size="small" sx={tableSx}>
                  <TableBody>
                    {data.transfers.map((t) => <TableRow key={`${t.key}-${t.currency}`}><TableCell>{t.key === 'INTERCOMPANY' ? 'Intercompany transfers' : 'Transfers between accounts'} ({t.count})</TableCell><TableCell align="right" sx={{ fontWeight: 800 }}>{money(t.amount, t.currency)}</TableCell></TableRow>)}
                    {data.borrowing.map((b) => [
                      <TableRow key={`d-${b.currency}`}><TableCell>Drawn</TableCell><TableCell align="right" sx={{ fontWeight: 800 }}>{money(b.drawn, b.currency)}</TableCell></TableRow>,
                      <TableRow key={`p-${b.currency}`}><TableCell>Principal repaid</TableCell><TableCell align="right" sx={{ fontWeight: 800 }}>{money(b.principalRepaid, b.currency)}</TableCell></TableRow>,
                      <TableRow key={`i-${b.currency}`}><TableCell>Interest and fees</TableCell><TableCell align="right" sx={{ fontWeight: 800 }}>{money(b.interest + b.fees, b.currency)}</TableCell></TableRow>,
                    ])}
                    {!data.transfers.length && !data.borrowing.length && <TableRow><TableCell colSpan={2} sx={{ color: 'text.secondary' }}>Nothing in this period.</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </TableCard>
            </Grid>
          </Grid>
          {!!p.failed.length && (
            <TableCard>
              <Typography fontWeight={900} sx={{ px: 2, pt: 1.5 }}>Refused by the bank</Typography>
              <Table size="small" sx={tableSx}>
                <TableHead><TableRow><TableCell>Payment</TableCell><TableCell>Beneficiary</TableCell><TableCell>Why</TableCell><TableCell align="right">Amount</TableCell></TableRow></TableHead>
                <TableBody>
                  {p.failed.map((f) => <TableRow key={f.id}><TableCell>{f.number}<Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{f.sourceNumber} · {day(f.at)}</Typography></TableCell><TableCell>{f.beneficiary}</TableCell><TableCell>{f.reason}</TableCell><TableCell align="right">{money(f.amount, f.currency)}</TableCell></TableRow>)}
                </TableBody>
              </Table>
            </TableCard>
          )}
          <TableCard>
            <Typography fontWeight={900} sx={{ px: 2, pt: 1.5 }}>Cash by account</Typography>
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" sx={tableSx}>
                <TableHead><TableRow><TableCell>Account</TableCell><TableCell align="right">Opening</TableCell><TableCell align="right">In</TableCell><TableCell align="right">Out</TableCell><TableCell align="right">Closing</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.cash.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell>{a.name}<Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{a.company}</Typography></TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(a.opening, a.currency)}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap', color: 'success.main' }}>{money(a.in, a.currency)}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(a.out, a.currency)}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 900 }}>{money(a.closing, a.currency)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          </TableCard>
        </>
      )}
    </Stack>
  );
}

const TABS = [
  { key: 'payments', label: 'Payments', icon: PaymentsIcon },
  { key: 'requests', label: 'Payment requests', icon: RequestIcon },
  { key: 'overview', label: 'Overview', icon: OverviewIcon },
];

export default function TreasuryReports() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'payments';
  return (
    <Stack spacing={2.25}>
      <PageHero compact icon={ReportIcon} art="chart" title="Treasury reports"
        subtitle="Every payment and request in detail: who was paid, how much, why and who asked. Filter by date, company and status, group daily or monthly, and download as PDF or Excel." />
      <PillTabs tabs={TABS} value={tab} onChange={(key) => setParams(key === 'payments' ? {} : { tab: key }, { replace: true })} />
      {tab === 'overview' ? <Overview /> : <TreasuryReportCentre report={tab} />}
    </Stack>
  );
}

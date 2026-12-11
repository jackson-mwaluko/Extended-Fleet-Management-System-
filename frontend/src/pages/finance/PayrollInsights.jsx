/*
 * Finance → Payroll cost: what payroll costs the company month by month, by
 * department and in statutory items, from locked runs. Nobody's pay is shown;
 * small teams are folded together unless the viewer may see salaries.
 */
import { useState } from 'react';
import { Alert, Box, Card, MenuItem, Skeleton, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import TrendIcon from '@mui/icons-material/InsightsOutlined';
import LockIcon from '@mui/icons-material/LockOutlined';
import { useApiData } from '../../api/useApiData.js';
import { cardSx } from './modernUi.jsx';
import { TYPE } from '../../theme/typeScale.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (code) => { const [y, m] = code.split('-'); return `${MONTHS[Number(m) - 1]} ${y.slice(2)}`; };
const money = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 }));
const compact = (n) => (Math.abs(n) >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : Math.abs(n) >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n)));

function Kpi({ label, value, note, change, goodWhenDown = true }) {
  const up = change > 0;
  const color = change == null ? 'text.secondary' : (up === goodWhenDown ? 'error.main' : 'success.main');
  return (
    <Box sx={{ p: 2, borderRadius: '14px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), bgcolor: (t) => alpha(t.palette.primary.main, 0.025) }}>
      <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary', fontWeight: 700 }}>{label}</Typography>
      <Typography sx={{ fontSize: TYPE.section, fontWeight: 900, mt: 0.25 }}>{value}</Typography>
      <Typography sx={{ fontSize: TYPE.tiny, color, fontWeight: 700 }}>
        {change == null ? note : `${up ? '▲' : '▼'} ${Math.abs(change)}% vs last month`}
      </Typography>
    </Box>
  );
}

export default function PayrollInsights() {
  const [months, setMonths] = useState(12);
  const data = useApiData(`/finance/payroll/insights?months=${months}`);
  const d = data.data;
  const max = d ? Math.max(1, ...d.trend.map((t) => t.employerCost)) : 1;
  const cur = d?.currency || 'TZS';

  return (
    <Card sx={{ ...cardSx, p: 2.25 }}>
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 2 }}>
        <TrendIcon sx={{ color: 'primary.main' }} />
        <Box sx={{ flex: 1 }}>
          <Typography fontWeight={850} sx={{ fontSize: TYPE.section }}>Payroll cost</Typography>
          <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary' }}>From locked payroll runs. Totals only — individual salaries stay in Payroll.</Typography>
        </Box>
        <TextField select size="small" value={months} onChange={(e) => setMonths(Number(e.target.value))} aria-label="Months" sx={{ minWidth: 140, '& .MuiOutlinedInput-root': { borderRadius: '10px' }, '& .MuiInputBase-input': { fontSize: TYPE.body } }}>
          {[6, 12, 24].map((m) => <MenuItem key={m} value={m} sx={{ fontSize: TYPE.body }}>Last {m} months</MenuItem>)}
        </TextField>
      </Stack>

      {data.error && <Alert severity="error">Could not load payroll cost.</Alert>}
      {!d && !data.error && (
        <Box aria-label="Loading payroll cost">
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, mb: 2 }}>{[0, 1, 2, 3].map((i) => <Skeleton key={i} animation="wave" variant="rounded" height={86} sx={{ borderRadius: '14px' }} />)}</Box>
          <Skeleton animation="wave" variant="rounded" height={180} sx={{ borderRadius: '14px' }} />
        </Box>
      )}

      {d && !d.latest && <Typography sx={{ fontSize: TYPE.body, color: 'text.secondary' }}>No locked payroll in this period yet. Costs appear here once a run is locked.</Typography>}

      {d?.latest && (
        <>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, mb: 2.5 }}>
            <Kpi label={`Employer cost · ${monthName(d.latest.month)}`} value={`${cur} ${money(d.latest.employerCost)}`} change={d.changes.employerCost} note="First month on record" />
            <Kpi label="Net salaries paid out" value={`${cur} ${money(d.latest.net)}`} change={d.changes.net} note={`${d.latest.payslips} payslips`} />
            <Kpi label="Statutory (PAYE, NSSF, SDL, WCF)" value={`${cur} ${money(d.latest.statutory)}`} change={d.changes.statutory} note="Owed to the authorities" />
            <Kpi label="Employer cost this year" value={`${cur} ${money(d.yearToDate)}`} note={`Average ${cur} ${money(d.averageEmployerCost)} a month`} />
          </Box>

          <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 850, mb: 1 }}>Employer cost by month</Typography>
          <Stack direction="row" alignItems="flex-end" spacing={0.75} sx={{ height: 170, mb: 0.5, px: 0.5 }} role="list" aria-label="Employer cost by month">
            {d.trend.map((t) => (
              <Tooltip key={t.month} title={t.runs ? `${monthName(t.month)}: ${cur} ${money(t.employerCost)} · gross ${money(t.gross)} · net ${money(t.net)} · statutory ${money(t.statutory)}` : `${monthName(t.month)}: no locked payroll`}>
                <Stack role="listitem" alignItems="center" justifyContent="flex-end" sx={{ flex: 1, height: '100%', minWidth: 0 }}>
                  <Typography sx={{ fontSize: TYPE.tiny, color: 'text.secondary', mb: 0.25 }}>{t.runs ? compact(t.employerCost) : ''}</Typography>
                  <Box sx={{ width: '100%', maxWidth: 38, height: `${Math.max(t.runs ? 4 : 0, (t.employerCost / max) * 130)}px`, borderRadius: '8px 8px 3px 3px', background: (th) => `linear-gradient(180deg, ${th.palette.primary.main}, ${alpha(th.palette.primary.main, 0.55)})`, opacity: t.month === d.latest.month ? 1 : 0.6 }} />
                </Stack>
              </Tooltip>
            ))}
          </Stack>
          <Stack direction="row" spacing={0.75} sx={{ px: 0.5, mb: 2.5 }}>
            {d.trend.map((t) => <Typography key={t.month} sx={{ flex: 1, textAlign: 'center', fontSize: TYPE.tiny, color: 'text.secondary', minWidth: 0 }} noWrap>{monthName(t.month)}</Typography>)}
          </Stack>

          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
            <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 850, flex: 1 }}>By department · {monthName(d.latest.month)}</Typography>
            {!d.salariesVisible && <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: 'text.secondary' }}><LockIcon sx={{ fontSize: 15 }} /><Typography sx={{ fontSize: TYPE.tiny }}>Teams under 3 people are grouped</Typography></Stack>}
          </Stack>
          <Stack spacing={0.75}>
            {d.departments.map((r) => {
              const share = d.latest.employerCost && r.employerCost != null ? (r.employerCost / d.latest.employerCost) * 100 : 0;
              return (
                <Box key={r.department} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr auto', md: '200px 1fr 160px 70px' }, gap: 1.5, alignItems: 'center' }}>
                  <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }} noWrap>{r.department} <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500 }}>· {r.headcount}</Box></Typography>
                  <Box sx={{ display: { xs: 'none', md: 'block' }, height: 8, borderRadius: 4, bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}>
                    <Box sx={{ width: `${share}%`, height: '100%', borderRadius: 4, bgcolor: 'primary.main' }} />
                  </Box>
                  <Typography sx={{ fontSize: TYPE.body, fontWeight: 800, textAlign: 'right' }}>{r.hidden ? 'Included in total' : `${cur} ${money(r.employerCost)}`}</Typography>
                  <Typography sx={{ fontSize: TYPE.small, color: 'text.secondary', textAlign: 'right', display: { xs: 'none', md: 'block' } }}>{r.hidden ? '' : `${share.toFixed(0)}%`}</Typography>
                </Box>
              );
            })}
          </Stack>
        </>
      )}
    </Card>
  );
}

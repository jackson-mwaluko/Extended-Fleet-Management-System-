/*
 * Payroll dashboard for a fleet company: drivers and staff side by side.
 *
 * Banner with a drivers / staff / all switch; four cards (personnel, gross,
 * net, runs needing review); then three tabs:
 *   Overview — payroll trend, personnel by type, recent runs, name
 *     discrepancies and quick actions;
 *   This month vs last month — how last month's gross becomes this month's:
 *     new people (and why), people who left (and why), and what changed for
 *     everyone else;
 *   Name discrepancies — the name on the licence (drivers) or NIDA (staff)
 *     against the name on the pay account, with the difference in words; HR
 *     accepts a difference once and it stops being listed.
 * What shows (names, cards, sections, default view, trend months) is the
 * company's display setting, changed under Customize.
 *
 * The look is the shared HR kit (components/hr/hrUi.jsx). Every text size is
 * a plain number from the shared TYPE scale, so the page follows the Text
 * size setting. Cards sit in auto-fitting grids so labels are never cut short.
 */
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Badge, Box, Button, ButtonBase, DialogContent, Divider, FormControlLabel, IconButton, LinearProgress, MenuItem, Select, Stack, Switch, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha, useTheme } from '@mui/material/styles';
import {
  Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis,
} from 'recharts';
import WalletIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import PeopleIcon from '@mui/icons-material/PeopleAltOutlined';
import MoneyIcon from '@mui/icons-material/PaymentsOutlined';
import CardIcon from '@mui/icons-material/CreditCardOutlined';
import WarnIcon from '@mui/icons-material/WarningAmberRounded';
import OverviewIcon from '@mui/icons-material/GridViewRounded';
import CompareIcon from '@mui/icons-material/CompareArrowsRounded';
import BadgeIcon from '@mui/icons-material/BadgeOutlined';
import ChartIcon from '@mui/icons-material/BarChartRounded';
import PieIcon from '@mui/icons-material/DonutLargeRounded';
import CalendarIcon from '@mui/icons-material/CalendarMonthOutlined';
import BoltIcon from '@mui/icons-material/BoltRounded';
import AddIcon from '@mui/icons-material/AddRounded';
import TruckIcon from '@mui/icons-material/LocalShippingOutlined';
import SalaryIcon from '@mui/icons-material/RequestQuoteOutlined';
import ReportIcon from '@mui/icons-material/AssessmentOutlined';
import BankIcon from '@mui/icons-material/AccountBalanceOutlined';
import TuneIcon from '@mui/icons-material/TuneRounded';
import UpIcon from '@mui/icons-material/ArrowUpwardRounded';
import DownIcon from '@mui/icons-material/ArrowDownwardRounded';
import JoinIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import LeftIcon from '@mui/icons-material/PersonRemoveOutlined';
import ChangeIcon from '@mui/icons-material/SwapVertRounded';
import CheckIcon from '@mui/icons-material/CheckCircleOutline';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { HOWO_PICTURE, TRACTOR_PICTURE } from '../../components/dashboard/TruckPicture.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { usePayrollPermissions } from '../../utils/payrollPermissions.js';
import { NameCell, Pill, REGISTERED } from './payrollNames.jsx';
import { dialogPaper, dialogTitleSx, labelProps, periodLabel, tabsSx } from './payrollUi.jsx';
import { TYPE } from '../../theme/typeScale.js';
import {
  Donut, Dot, Empty, HR, HrPanel, Kpi, ViewAll, fit, hrButtonSx, hrCard as card, hrFieldSx, hrTableSx,
} from '../../components/hr/hrUi.jsx';

const btn = hrButtonSx;
const num = (v) => Number(v || 0);
export const money = (v, ccy = 'TZS') => `${ccy} ${Math.round(num(v)).toLocaleString('en-US')}`;
const signed = (v, ccy) => `${num(v) >= 0 ? '+' : '−'}${money(Math.abs(num(v)), ccy)}`;
const compact = (v) => { const a = Math.abs(v); return a >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : a >= 1e6 ? `${(v / 1e6).toFixed(0)}M` : a >= 1e3 ? `${(v / 1e3).toFixed(0)}K` : String(v); };
export const pctChange = (now, before) => (num(before) === 0 ? null : ((num(now) - num(before)) / Math.abs(num(before))) * 100);
/** Short month ("Dec 2026"); a code that is not YYYY-MM shows as it is. */
const monthShort = (code) => periodLabel(code);
const fullMonth = (code) => periodLabel(code, { long: true });
const DRIVER = HR.primary;
const STAFF = HR.staff;
const RUN_STATUS = {
  DRAFT: ['Draft', 'info'], CALCULATED: ['Calculated', 'info'], REVIEW_REQUIRED: ['Review required', 'warning'], PENDING_HR_REVIEW: ['HR review', 'warning'],
  PENDING_FINANCE_REVIEW: ['Finance review', 'warning'], PENDING_GENERAL_MANAGER_REVIEW: ['GM review', 'warning'], PENDING_FINAL_APPROVAL: ['Final approval', 'warning'],
  APPROVED: ['Approved', 'success'], LOCKED: ['Locked', 'primary'], PAYSLIPS_GENERATED: ['Payslips out', 'primary'], PAYMENT_FILE_GENERATED: ['Bank file ready', 'primary'],
  PAYMENT_SUBMITTED: ['Payment sent', 'success'], PARTIALLY_PAID: ['Partly paid', 'warning'], PAID: ['Paid', 'success'], COMPLETED: ['Completed', 'success'], REVERSED: ['Reversed', 'error'],
};
const CATEGORY = { DRIVER: 'Drivers only', NORMAL_STAFF: 'Staff only' };
export const POPULATION = [['ALL', 'All'], ['DRIVERS', 'Drivers'], ['STAFF', 'Staff']];

/** A change against last month. For pay, up is not "good", so the colours follow `goodWhenUp`. */
function Change({ value, goodWhenUp = true, suffix = 'vs last month' }) {
  if (value == null || !Number.isFinite(value)) return <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>no figure for last month</Typography>;
  const up = value >= 0;
  const tone = value === 0 ? 'info' : up === goodWhenUp ? 'success' : 'error';
  const Icon = up ? UpIcon : DownIcon;
  return (
    <Stack direction="row" spacing={0.75} alignItems="center" useFlexGap sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
      <Stack direction="row" spacing={0.25} alignItems="center" sx={{ px: 0.75, py: 0.2, borderRadius: '7px', color: `${tone}.dark`, bgcolor: (t) => alpha(t.palette[tone].main, 0.12) }}>
        <Icon sx={{ fontSize: TYPE.small }} />
        <Typography sx={{ fontSize: TYPE.small, fontWeight: 800 }}>{`${up ? '+' : ''}${value.toFixed(1)}%`}</Typography>
      </Stack>
      <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{suffix}</Typography>
    </Stack>
  );
}

function TypeTag({ type }) {
  return <Pill tone={type === 'DRIVER' ? 'primary' : 'info'}>{type === 'DRIVER' ? 'Driver' : 'Staff'}</Pill>;
}

function Hero({ population, setPopulation, onCustomize }) {
  return (
    <Box sx={{
      ...card, position: 'relative', overflow: 'hidden', mb: 2, px: { xs: 2, md: 2.5 }, py: { xs: 1.75, md: 2 }, minHeight: { md: 92 }, display: 'flex', alignItems: 'center',
      background: (t) => (t.palette.mode === 'light'
        ? `linear-gradient(100deg, ${alpha('#ede9fe', 0.95)} 0%, ${alpha('#e0e7ff', 0.85)} 55%, ${alpha('#c7d2fe', 0.9)} 100%)`
        : `linear-gradient(100deg, ${alpha(HR.primary, 0.18)}, ${alpha('#312e81', 0.45)})`),
    }}
    >
      <Box component="svg" viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden sx={{ position: 'absolute', right: 0, bottom: 0, width: { xs: '100%', md: '55%' }, height: '75%', pointerEvents: 'none' }}>
        <path d="M0 100 C 120 90, 220 30, 360 42 S 540 20, 600 10 L 600 100 Z" fill={alpha(HR.primary, 0.1)} />
        <path d="M100 100 C 240 92, 330 60, 450 66 S 570 50, 600 44 L 600 100 Z" fill={alpha('#8b5cf6', 0.12)} />
      </Box>
      <Stack aria-hidden direction="row" alignItems="flex-end" spacing={-1} sx={{ position: 'absolute', right: { md: 300, lg: 340 }, bottom: 4, display: { xs: 'none', lg: 'flex' }, pointerEvents: 'none' }}>
        <Box component="img" src={TRACTOR_PICTURE} alt="" sx={{ height: 52, opacity: 0.75, filter: 'drop-shadow(0 6px 10px rgba(15,23,42,.2))' }} />
        <Box component="img" src={HOWO_PICTURE} alt="" sx={{ height: 72, filter: 'drop-shadow(0 6px 10px rgba(15,23,42,.2))' }} />
      </Stack>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} sx={{ position: 'relative', zIndex: 1, width: '100%' }}>
        <Stack direction="row" spacing={1.75} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ width: 50, height: 50, flexShrink: 0, borderRadius: '14px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.background.paper, 0.9), boxShadow: '0 4px 14px rgba(109,40,217,.15)' }}>
            <WalletIcon sx={{ fontSize: 26 }} />
          </Box>
          <Box sx={{ minWidth: 0, maxWidth: { lg: 420 } }}>
            <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.2 }}>Payroll Management</Typography>
            <Typography color="text.secondary" sx={{ fontSize: TYPE.lede }}>Driver and staff payroll, compliance and payments for fleet operations.</Typography>
          </Box>
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          <Stack direction="row" role="group" aria-label="Who to show" sx={{ p: 0.5, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.background.paper, 0.9), boxShadow: '0 4px 14px rgba(16,24,40,.06)' }}>
            {POPULATION.map(([key, label]) => (
              <ButtonBase key={key} aria-pressed={population === key} onClick={() => setPopulation(key)} sx={{ px: 1.75, py: 0.85, borderRadius: '9px', fontWeight: 800, fontSize: TYPE.body, color: population === key ? 'primary.contrastText' : 'text.secondary', bgcolor: population === key ? 'primary.main' : 'transparent' }}>{label}</ButtonBase>
            ))}
          </Stack>
          {onCustomize && <Tooltip title="Customize"><IconButton aria-label="Customize" onClick={onCustomize} sx={{ bgcolor: (t) => alpha(t.palette.background.paper, 0.9), borderRadius: '12px' }}><TuneIcon /></IconButton></Tooltip>}
        </Stack>
      </Stack>
    </Box>
  );
}

function TrendCard({ d, months, setMonths }) {
  const theme = useTheme();
  const points = d.trend.map((t) => ({ ...t, label: periodLabel(t.period, { year: false }) }));
  const last = [...points].reverse().find((p) => p.hasData);
  return (
    <HrPanel
      icon={ChartIcon}
      title="Payroll trend"
      subtitle="Gross pay by month, drivers and staff"
      action={(
        <Select size="small" value={[3, 6, 12].includes(months) ? months : ''} displayEmpty onChange={(e) => setMonths(e.target.value)} inputProps={{ 'aria-label': 'Trend months' }} sx={{ borderRadius: '10px', fontSize: TYPE.body, minWidth: 150 }}>
          <MenuItem value="" disabled sx={{ fontSize: TYPE.body }}>{`${months} months`}</MenuItem>
          {[3, 6, 12].map((m) => <MenuItem key={m} value={m} sx={{ fontSize: TYPE.body }}>{`Last ${m} months`}</MenuItem>)}
        </Select>
      )}
    >
      {last && (
        <Stack direction="row" spacing={1} alignItems="baseline" useFlexGap sx={{ flexWrap: 'wrap', mb: 1 }}>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.small, fontWeight: 700 }}>{`Latest · ${last.label}`}</Typography>
          <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 850, fontVariantNumeric: 'tabular-nums', color: 'primary.main' }}>{money(last.gross, d.currency)}</Typography>
        </Stack>
      )}
      <Box sx={{ height: 240 }}>
        <ResponsiveContainer>
          <AreaChart data={points} margin={{ top: 8, right: 12, left: -4, bottom: 0 }}>
            <defs>
              <linearGradient id="payDrivers" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={DRIVER} stopOpacity={0.3} /><stop offset="100%" stopColor={DRIVER} stopOpacity={0.03} /></linearGradient>
              <linearGradient id="payStaff" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={STAFF} stopOpacity={0.35} /><stop offset="100%" stopColor={STAFF} stopOpacity={0.04} /></linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: TYPE.small, fill: theme.palette.text.secondary }} />
            <YAxis tickLine={false} axisLine={false} width={52} tickFormatter={compact} tick={{ fontSize: TYPE.small, fill: theme.palette.text.secondary }} />
            <RTooltip formatter={(v, name) => [money(v, d.currency), name]} />
            <Legend iconType="circle" wrapperStyle={{ fontSize: TYPE.small }} />
            {d.population !== 'STAFF' && <Area type="monotone" stackId="g" dataKey="driversGross" name="Drivers" stroke={DRIVER} strokeWidth={2.5} fill="url(#payDrivers)" isAnimationActive={false} />}
            {d.population !== 'DRIVERS' && <Area type="monotone" stackId="g" dataKey="staffGross" name="Staff" stroke={STAFF} strokeWidth={2.5} fill="url(#payStaff)" isAnimationActive={false} />}
          </AreaChart>
        </ResponsiveContainer>
      </Box>
    </HrPanel>
  );
}

function PersonnelCard({ personnel }) {
  const slices = [{ key: 'drivers', name: 'Drivers', value: personnel.drivers, color: DRIVER }, { key: 'staff', name: 'Staff', value: personnel.staff, color: STAFF }];
  const pct = (v) => (personnel.total ? Math.round((v / personnel.total) * 100) : 0);
  return (
    <HrPanel icon={PieIcon} title="Personnel by type" subtitle="Active employees">
      <Stack direction="row" spacing={2.5} alignItems="center" useFlexGap sx={{ flexWrap: 'wrap', rowGap: 2 }}>
        <Donut parts={slices} centre={personnel.total} caption="Total" size={150} />
        <Stack spacing={0.75} sx={{ flex: 1, minWidth: 170 }}>
          {slices.map((s) => (
            <Stack key={s.key} direction="row" spacing={1} alignItems="center" sx={{ px: 1, py: 0.75, borderRadius: '10px', bgcolor: (t) => alpha(t.palette.text.primary, 0.025) }}>
              <Dot color={s.color} />
              <Typography sx={{ flex: 1, fontSize: TYPE.body, fontWeight: 650 }}>{s.name}</Typography>
              <Typography sx={{ fontSize: TYPE.body, fontWeight: 850, fontVariantNumeric: 'tabular-nums' }}>{s.value}</Typography>
              <Typography color="text.secondary" sx={{ fontSize: TYPE.small, minWidth: 40, textAlign: 'right' }}>{`${pct(s.value)}%`}</Typography>
            </Stack>
          ))}
        </Stack>
      </Stack>
    </HrPanel>
  );
}

const nowrap = { whiteSpace: 'nowrap' };

function RecentRuns({ rows, currency, onOpen, onAll }) {
  return (
    <HrPanel icon={CalendarIcon} title="Recent payroll runs" subtitle="The latest runs and where they stand" action={onAll && <ViewAll onClick={onAll} />}>
      {!rows.length ? <Empty>No payroll runs yet.</Empty> : (
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small" sx={hrTableSx}>
            <TableHead><TableRow>{['Run', 'Period', 'Who', 'Gross pay', 'Net pay', 'Status'].map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead>
            <TableBody>
              {rows.map((r) => {
                const [label, tone] = RUN_STATUS[r.status] || [String(r.status || '').replaceAll('_', ' ').toLowerCase(), 'info'];
                return (
                  <TableRow key={r.id} hover onClick={() => onOpen(r.id)} sx={{ cursor: 'pointer' }}>
                    <TableCell sx={{ ...nowrap, fontWeight: 750 }}>{r.reference}</TableCell>
                    <TableCell sx={nowrap}>{monthShort(r.period)}</TableCell>
                    <TableCell sx={nowrap}>{CATEGORY[r.category] || (r.category ? r.category.replaceAll('_', ' ').toLowerCase() : 'Drivers & staff')}</TableCell>
                    <TableCell sx={nowrap}>{money(r.gross, currency)}</TableCell>
                    <TableCell sx={nowrap}>{money(r.net, currency)}</TableCell>
                    <TableCell><Pill tone={tone}>{label}</Pill></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Box>
      )}
    </HrPanel>
  );
}

function DiscrepancyTable({ rows, limit, onAccept }) {
  const shown = limit ? rows.slice(0, limit) : rows;
  if (!rows.length) {
    return (
      <Stack direction="row" spacing={1} alignItems="center" sx={{ color: 'success.main', py: 2 }}>
        <CheckIcon />
        <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>Every name on this month&apos;s payroll matches its account.</Typography>
      </Stack>
    );
  }
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Table size="small" sx={hrTableSx}>
        <TableHead>
          <TableRow>
            {['Employee no.', 'Type', 'Registered name', 'Account name', 'Difference', ...(onAccept ? [''] : [])].map((h, i) => <TableCell key={h || i}>{h}</TableCell>)}
          </TableRow>
        </TableHead>
        <TableBody>
          {shown.map((r) => (
            <TableRow key={r.employeeId} hover>
              <TableCell sx={{ ...nowrap, fontWeight: 750 }}>{r.employeeNo || '—'}</TableCell>
              <TableCell><TypeTag type={r.type} /></TableCell>
              <TableCell>
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{r.registeredName}</Typography>
                <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{`as per ${REGISTERED[r.registeredSource] || 'record'}`}</Typography>
              </TableCell>
              <TableCell>
                <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{r.accountName}</Typography>
                <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{r.accountSource === 'MOBILE' ? 'mobile money' : 'bank account'}</Typography>
              </TableCell>
              <TableCell><Pill tone={r.issue === 'Different names' ? 'error' : 'warning'}>{r.issue}</Pill></TableCell>
              {onAccept && <TableCell sx={{ textAlign: 'right' }}><Button size="small" variant="outlined" onClick={() => onAccept(r)} sx={{ ...btn, height: 32, fontSize: TYPE.small }}>Accept</Button></TableCell>}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {limit && rows.length > limit && <Typography color="text.secondary" sx={{ fontSize: TYPE.small, px: 1, pt: 1 }}>{`and ${rows.length - limit} more`}</Typography>}
    </Box>
  );
}

function QuickActions({ can, nav, openNames, names }) {
  const actions = [
    ['Create payroll run', AddIcon, () => nav('/payroll/runs'), can('payroll.run.create'), true],
    ['Driver trip inputs', TruckIcon, () => nav('/payroll/driver-trips'), can('payroll.driverinput.manage') || can('payroll.tripinput.approve')],
    ['Salary structures', SalaryIcon, () => nav('/payroll/salary'), can('payroll.salary.view')],
    ['Review name discrepancies', WarnIcon, openNames, true, false, names],
    ['Statutory & bank', BankIcon, () => nav('/payroll/statutory'), can('payroll.statutorystatement.generate') || can('payroll.bank.view') || can('payroll.statutory.configure')],
    ['Payroll reports', ReportIcon, () => nav('/payroll/reports'), can('payroll.report.view')],
  ].filter((a) => a[3]);
  return (
    <HrPanel icon={BoltIcon} title="Quick actions" sx={{ height: 'auto' }}>
      <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))' }}>
        {actions.map(([label, Icon, onClick, , primary, count]) => (
          <ButtonBase key={label} onClick={onClick} sx={{
            gap: 1, px: 1.5, py: 1.25, borderRadius: '12px', border: '1px solid', fontWeight: 750, fontSize: TYPE.body, justifyContent: 'flex-start', textAlign: 'left',
            borderColor: primary ? 'primary.main' : 'divider', color: primary ? 'primary.main' : 'text.primary', bgcolor: (t) => (primary ? alpha(t.palette.primary.main, 0.06) : t.palette.background.paper),
            '&:hover': { borderColor: 'primary.main', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
          }}
          >
            <Box sx={{ width: 30, height: 30, flexShrink: 0, borderRadius: '9px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><Icon sx={{ fontSize: 17 }} /></Box>
            <Box component="span" sx={{ flex: 1 }}>{label}</Box>
            {count ? <Box component="span" sx={{ minWidth: 22, height: 22, px: 0.5, borderRadius: '11px', bgcolor: 'error.main', color: '#fff', fontSize: TYPE.small, fontWeight: 900, display: 'grid', placeItems: 'center' }}>{count}</Box> : null}
          </ButtonBase>
        ))}
      </Box>
    </HrPanel>
  );
}

function Movement({ d, display }) {
  const m = d.movement;
  const b = m.bridge;
  const ccy = d.currency;
  const steps = [
    [`${fullMonth(d.previousPeriod)} gross`, money(b.previousGross, ccy), `${d.previous.headcount} paid`, 'default'],
    [`New people (${m.joinedCount})`, signed(b.joinedGross, ccy), 'joined or back on payroll', 'success'],
    [`Left (${m.leftCount})`, signed(b.leftGross, ccy), 'not paid this month', 'error'],
    [`Changes (${m.changedCount})`, signed(b.changeGross, ccy), `${m.increased} up · ${m.decreased} down`, b.changeGross >= 0 ? 'warning' : 'info'],
    [`${fullMonth(d.period)} gross`, money(b.currentGross, ccy), `${d.current.headcount} paid`, 'primary'],
  ];
  const list = (title, Icon, rows, render, empty) => (
    <HrPanel icon={Icon} title={`${title} (${rows.length})`}>
      {!rows.length ? <Empty>{empty}</Empty> : (
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small" sx={hrTableSx}>
            <TableBody>{rows.map((r) => <TableRow key={r.employeeId} hover>{render(r)}</TableRow>)}</TableBody>
          </Table>
        </Box>
      )}
    </HrPanel>
  );
  const who = (r) => (
    <>
      <TableCell sx={{ ...nowrap, fontWeight: 750, width: 110 }}>{r.employeeNo || '—'}</TableCell>
      <TableCell sx={{ minWidth: 220 }}><NameCell person={r} display={display} /></TableCell>
      <TableCell sx={{ width: 80 }}><TypeTag type={r.type} /></TableCell>
    </>
  );
  return (
    <Stack spacing={2}>
      {!d.final && <Alert severity="info" sx={{ borderRadius: '12px', fontSize: TYPE.body }}>{`${fullMonth(d.period)} is not locked yet: these figures can still change.`}</Alert>}
      <HrPanel icon={CompareIcon} title={`${fullMonth(d.previousPeriod)} → ${fullMonth(d.period)}`} subtitle="How last month's gross pay becomes this month's">
        <Box sx={{ ...fit(190, 1.5), mb: 0 }}>
          {steps.map(([label, value, sub, tone]) => (
            <Box key={label} sx={{ p: 1.75, borderRadius: '12px', border: '1px solid', borderColor: (t) => alpha(tone === 'default' ? t.palette.text.primary : t.palette[tone].main, 0.18), bgcolor: (t) => alpha(tone === 'default' ? t.palette.text.primary : t.palette[tone].main, 0.05) }}>
              <Typography color="text.secondary" sx={{ fontSize: TYPE.small, fontWeight: 750 }}>{label}</Typography>
              <Typography sx={{ fontWeight: 900, fontSize: TYPE.section, fontVariantNumeric: 'tabular-nums', wordBreak: 'break-word', color: tone === 'default' || tone === 'primary' ? 'text.primary' : `${tone}.dark` }}>{value}</Typography>
              <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{sub}</Typography>
            </Box>
          ))}
        </Box>
        <Stack direction="row" spacing={3} useFlexGap sx={{ mt: 2, flexWrap: 'wrap', rowGap: 1 }}>
          <Typography sx={{ fontSize: TYPE.body }}><b>{`Net pay: ${money(d.current.net, ccy)}`}</b>{` (${signed(d.current.net - d.previous.net, ccy)})`}</Typography>
          <Typography sx={{ fontSize: TYPE.body }}>{`Headcount: ${d.current.headcount} (${d.current.headcount - d.previous.headcount >= 0 ? '+' : ''}${d.current.headcount - d.previous.headcount})`}</Typography>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.body }}>{`${m.continuingCount} paid both months`}</Typography>
        </Stack>
      </HrPanel>
      <Box sx={{ ...fit(520), mb: 0 }}>
        {list('New this month', JoinIcon, m.joined, (r) => (
          <>{who(r)}<TableCell sx={{ color: 'text.secondary' }}>{r.reason}</TableCell><TableCell sx={{ ...nowrap, textAlign: 'right', fontWeight: 800 }}>{money(r.gross, ccy)}</TableCell></>
        ), 'Nobody new this month.')}
        {list('Left since last month', LeftIcon, m.left, (r) => (
          <>{who(r)}<TableCell sx={{ color: r.exited ? 'error.main' : 'text.secondary' }}>{r.reason}</TableCell><TableCell sx={{ ...nowrap, textAlign: 'right', fontWeight: 800 }}>{money(r.gross, ccy)}</TableCell></>
        ), 'Nobody left since last month.')}
      </Box>
      {list('Biggest pay changes', ChangeIcon, m.changed, (r) => (
        <>
          {who(r)}
          <TableCell sx={nowrap}>{`${money(r.grossBefore, ccy)} → ${money(r.grossNow, ccy)}`}</TableCell>
          <TableCell sx={{ ...nowrap, fontWeight: 800, color: r.grossChange >= 0 ? 'success.dark' : 'error.dark' }}>{signed(r.grossChange, ccy)}</TableCell>
          <TableCell sx={{ color: 'text.secondary', minWidth: 240 }}>{r.reasons.join(' · ') || 'Net pay only'}</TableCell>
        </>
      ), 'No pay changes for people paid both months.')}
    </Stack>
  );
}

function CustomizeDialog({ open, value, onClose, onSaved }) {
  const { toast } = useToast();
  const [form, setForm] = useState(value);
  const [saving, setSaving] = useState(false);
  const flip = (group, key) => setForm((f) => ({ ...f, [group]: { ...f[group], [key]: !f[group][key] } }));
  const group = (title, key, items, hint) => (
    <Box>
      <Typography sx={{ fontSize: TYPE.cardTitle, fontWeight: 850, mb: 0.25 }}>{title}</Typography>
      {hint && <Typography color="text.secondary" sx={{ fontSize: TYPE.small, mb: 0.5 }}>{hint}</Typography>}
      <Stack>{items.map(([k, label]) => <FormControlLabel key={k} slotProps={labelProps} control={<Switch checked={Boolean(form[key][k])} onChange={() => flip(key, k)} />} label={label} />)}</Stack>
    </Box>
  );
  const save = async () => {
    setSaving(true);
    try {
      const r = await api.put('/payroll/display-settings', form);
      toast.success('Payroll display saved');
      onSaved(r.data?.data || form);
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save');
    } finally { setSaving(false); }
  };
  const noName = !Object.values(form.names).some(Boolean);
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="customize-title" PaperProps={dialogPaper}>
      <DialogTitle id="customize-title" sx={dialogTitleSx}>Customize payroll</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.5}>
          {group('Names shown beside each person', 'names', [['payroll', 'Payroll name'], ['registered', 'Registered name (licence for drivers, NIDA for staff)'], ['account', 'Account name (bank or mobile money)']], 'Applies to the dashboard and payroll run lines. The discrepancy list always shows both names.')}
          {noName && <Alert severity="warning" sx={{ fontSize: TYPE.body }}>Keep at least one name on; the payroll name will be shown.</Alert>}
          <Divider />
          {group('Cards', 'cards', [['personnel', 'Total personnel'], ['gross', 'Total gross pay'], ['net', 'Net pay'], ['review', 'Runs needing review']])}
          <Divider />
          {group('Sections', 'sections', [['trend', 'Payroll trend'], ['personnel', 'Personnel by type'], ['runs', 'Recent payroll runs'], ['discrepancies', 'Name discrepancies'], ['movement', 'This month vs last month'], ['actions', 'Quick actions']])}
          <Divider />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select label="Open the dashboard on" value={form.population} onChange={(e) => setForm((f) => ({ ...f, population: e.target.value }))} fullWidth sx={hrFieldSx}>
              {POPULATION.map(([k, l]) => <MenuItem key={k} value={k} sx={{ fontSize: TYPE.body }}>{k === 'ALL' ? 'Drivers and staff' : l}</MenuItem>)}
            </TextField>
            <TextField select label="Trend covers" value={form.months} onChange={(e) => setForm((f) => ({ ...f, months: e.target.value }))} fullWidth sx={hrFieldSx}>
              {[3, 6, 12].map((m) => <MenuItem key={m} value={m} sx={{ fontSize: TYPE.body }}>{`${m} months`}</MenuItem>)}
            </TextField>
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} variant="outlined" color="inherit" sx={btn}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving} sx={btn}>Save for everyone</Button>
      </DialogActions>
    </Dialog>
  );
}

function AcceptDialog({ row, onClose, onDone }) {
  const { toast } = useToast();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  if (!row) return null;
  const save = async () => {
    setSaving(true);
    try {
      await api.post(`/payroll/name-discrepancies/${row.employeeId}/accept`, { reason });
      toast.success('Difference accepted');
      onDone();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not accept');
    } finally { setSaving(false); }
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="accept-title" PaperProps={dialogPaper}>
      <DialogTitle id="accept-title" sx={dialogTitleSx}>Accept name difference</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1.5}>
          <Typography sx={{ fontSize: TYPE.body }}><Box component="span" color="text.secondary">{`${REGISTERED[row.registeredSource] || 'Registered'}: `}</Box><b>{row.registeredName}</b></Typography>
          <Typography sx={{ fontSize: TYPE.body }}><Box component="span" color="text.secondary">Account: </Box><b>{row.accountName}</b></Typography>
          <Box><Pill tone="warning">{row.issue}</Pill></Box>
          <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>Accept only when you are sure both names are the same person. It is recorded against your name and stops being listed until either name changes.</Typography>
          <TextField label="Why (e.g. bank letter on file)" value={reason} onChange={(e) => setReason(e.target.value)} multiline minRows={2} sx={hrFieldSx} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} variant="outlined" color="inherit" sx={btn}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || !reason.trim()} sx={btn}>Accept</Button>
      </DialogActions>
    </Dialog>
  );
}

export default function PayrollDashboard() {
  const nav = useNavigate();
  const { can } = usePayrollPermissions();
  const [population, setPopulation] = useState(null);
  const [months, setMonths] = useState(null);
  // ?tab=names (the HR dashboard's discrepancy alert) opens that tab.
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState(['overview', 'movement', 'names'].includes(searchParams.get('tab')) ? searchParams.get('tab') : 'overview');
  const [customize, setCustomize] = useState(false);
  const [accepting, setAccepting] = useState(null);
  const params = { ...(population ? { population } : {}), ...(months ? { months } : {}) };
  const q = useApiData('/payroll/dashboard', { params: Object.keys(params).length ? params : null });
  const d = q.data;
  if (q.error) return <Alert severity="error" sx={{ fontSize: TYPE.body }}>{q.error}</Alert>;
  if (!d) return <LinearProgress sx={{ borderRadius: 1 }} />;

  const display = d.display || { names: { payroll: true, registered: true, account: true }, cards: { personnel: true, gross: true, net: true, review: true }, sections: { trend: true, personnel: true, movement: true, runs: true, discrepancies: true, actions: true } };
  const ccy = d.currency;
  const reload = () => q.refresh({ fresh: 1 });
  const canAccept = can('payroll.identity.verify');
  const openNames = () => setTab('names');
  const cards = [
    display.cards.personnel && (
      <Kpi key="personnel" icon={PeopleIcon} color={HR.primary} label="Total personnel" value={d.personnel.total}>
        <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{`Drivers: ${d.personnel.drivers} | Staff: ${d.personnel.staff}`}</Typography>
      </Kpi>
    ),
    display.cards.gross && (
      <Kpi key="gross" icon={MoneyIcon} color={HR.green} label={`Total gross pay · ${monthShort(d.period)}`} value={money(d.current.gross, ccy)}>
        <Change value={pctChange(d.current.gross, d.previous.gross)} goodWhenUp={false} />
      </Kpi>
    ),
    display.cards.net && (
      <Kpi key="net" icon={CardIcon} color={HR.blue} label="Net pay (total)" value={money(d.current.net, ccy)}>
        <Change value={pctChange(d.current.net, d.previous.net)} goodWhenUp={false} />
      </Kpi>
    ),
    display.cards.review && (
      <Kpi key="review" icon={WarnIcon} color={HR.orange} label="Runs needing review" value={d.review.runs}>
        {d.review.names > 0
          ? <ButtonBase onClick={openNames} sx={{ borderRadius: '8px' }}><Pill tone="error">{`${d.review.names} name mismatch${d.review.names === 1 ? '' : 'es'}`}</Pill></ButtonBase>
          : <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>No name mismatches</Typography>}
      </Kpi>
    ),
  ].filter(Boolean);

  const tabs = [
    ['overview', 'Overview', OverviewIcon, true],
    ['movement', 'This month vs last month', CompareIcon, display.sections.movement],
    ['names', 'Name discrepancies', BadgeIcon, true],
  ].filter((t) => t[3]);
  const current = tabs.some((t) => t[0] === tab) ? tab : 'overview';
  const s = display.sections;

  return (
    <Box>
      <Hero population={d.population} setPopulation={setPopulation} onCustomize={can('payroll.configure') ? () => setCustomize(true) : null} />
      {q.loading && <LinearProgress sx={{ borderRadius: 1, mb: 1 }} />}

      {cards.length > 0 && <Box sx={fit(220)}>{cards}</Box>}

      <Tabs value={current} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile sx={{ ...tabsSx, px: 0, mb: 2, '& .MuiTab-root': { ...tabsSx['& .MuiTab-root'], gap: 0.75 } }}>
        {tabs.map(([key, label, Icon]) => (
          <Tab key={key} value={key} iconPosition="start" icon={<Icon fontSize="small" />}
            label={key === 'names' && d.review.names ? <Badge color="error" badgeContent={d.review.names} sx={{ '& .MuiBadge-badge': { right: -14, top: 2, fontSize: TYPE.tiny } }}>{label}</Badge> : label}
          />
        ))}
      </Tabs>

      {current === 'overview' && (
        <Stack spacing={2}>
          {(s.trend || s.personnel) && (
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: s.trend && s.personnel ? { xs: '1fr', lg: 'minmax(0, 2fr) minmax(320px, 1fr)' } : '1fr' }}>
              {s.trend && <TrendCard d={d} months={d.trend.length} setMonths={setMonths} />}
              {s.personnel && <PersonnelCard personnel={d.personnel} />}
            </Box>
          )}
          {(s.runs || s.discrepancies) && (
            <Box sx={{ ...fit(480), mb: 0 }}>
              {s.runs && <RecentRuns rows={d.recentRuns} currency={ccy} onOpen={(id) => nav(`/payroll/runs/${id}`)} onAll={can('payroll.run.review') || can('payroll.run.create') ? () => nav('/payroll/runs') : null} />}
              {s.discrepancies && (
                <HrPanel icon={WarnIcon} title="Driver / account name discrepancies" subtitle="Licence or NIDA name against the pay account name" action={d.discrepancies.length > 0 && <ViewAll onClick={openNames} label={`View all (${d.discrepancies.length})`} />}>
                  <DiscrepancyTable rows={d.discrepancies} limit={4} />
                </HrPanel>
              )}
            </Box>
          )}
          {s.actions && <QuickActions can={can} nav={nav} openNames={openNames} names={d.review.names} />}
        </Stack>
      )}

      {current === 'movement' && <Movement d={d} display={display} />}

      {current === 'names' && (
        <HrPanel icon={BadgeIcon} title="Name discrepancies" subtitle={`People on the ${fullMonth(d.period)} payroll whose registered name (licence for drivers, NIDA for staff) differs from their pay account name. Accept a difference once you have checked it.`} sx={{ height: 'auto' }}>
          <DiscrepancyTable rows={d.discrepancies} onAccept={canAccept ? setAccepting : null} />
          {!canAccept && d.discrepancies.length > 0 && <Typography color="text.secondary" sx={{ fontSize: TYPE.small, mt: 1 }}>Accepting a difference needs the identity verification permission.</Typography>}
        </HrPanel>
      )}

      {customize && <CustomizeDialog open value={{ ...display, population: d.display?.population || 'ALL', months: d.display?.months || 6 }} onClose={() => setCustomize(false)} onSaved={() => { setCustomize(false); setPopulation(null); setMonths(null); reload(); }} />}
      <AcceptDialog row={accepting} onClose={() => setAccepting(null)} onDone={() => { setAccepting(null); reload(); }} />
    </Box>
  );
}

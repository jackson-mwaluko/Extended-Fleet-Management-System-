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
 */
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Badge, Box, Button, ButtonBase, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, FormControlLabel, Grid, IconButton,
  LinearProgress, MenuItem, Select, Stack, Switch, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import {
  Area, AreaChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis,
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
import ArrowIcon from '@mui/icons-material/ArrowForwardRounded';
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
import { TYPE } from '../../theme/typeScale.js';

const card = {
  borderRadius: '16px', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.07), backgroundImage: 'none',
  boxShadow: (t) => (t.palette.mode === 'light' ? '0 1px 2px rgba(16,24,40,.04), 0 8px 24px rgba(16,24,40,.05)' : 'none'),
};
const btn = { borderRadius: '12px', textTransform: 'none', fontWeight: 800, boxShadow: 'none' };
const num = (v) => Number(v || 0);
export const money = (v, ccy = 'TZS') => `${ccy} ${Math.round(num(v)).toLocaleString('en-US')}`;
const signed = (v, ccy) => `${num(v) >= 0 ? '+' : '−'}${money(Math.abs(num(v)), ccy)}`;
const compact = (v) => { const a = Math.abs(v); return a >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : a >= 1e6 ? `${(v / 1e6).toFixed(0)}M` : a >= 1e3 ? `${(v / 1e3).toFixed(0)}K` : String(v); };
export const pctChange = (now, before) => (num(before) === 0 ? null : ((num(now) - num(before)) / Math.abs(num(before))) * 100);
const monthLabel = (code, opts = { month: 'short' }) => (code ? new Date(`${code}-01T00:00:00`).toLocaleDateString(undefined, opts) : '—');
const fullMonth = (code) => monthLabel(code, { month: 'long', year: 'numeric' });
const DRIVER = '#4f46e5';
const STAFF = '#38bdf8';
const RUN_STATUS = {
  DRAFT: ['Draft', 'default'], CALCULATED: ['Calculated', 'info'], REVIEW_REQUIRED: ['Review required', 'warning'], PENDING_HR_REVIEW: ['HR review', 'warning'],
  PENDING_FINANCE_REVIEW: ['Finance review', 'warning'], PENDING_GENERAL_MANAGER_REVIEW: ['GM review', 'warning'], PENDING_FINAL_APPROVAL: ['Final approval', 'warning'],
  APPROVED: ['Approved', 'success'], LOCKED: ['Locked', 'primary'], PAYSLIPS_GENERATED: ['Payslips out', 'primary'], PAYMENT_FILE_GENERATED: ['Bank file ready', 'primary'],
  PAYMENT_SUBMITTED: ['Payment sent', 'success'], PARTIALLY_PAID: ['Partly paid', 'warning'], PAID: ['Paid', 'success'], COMPLETED: ['Completed', 'success'], REVERSED: ['Reversed', 'error'],
};
const CATEGORY = { DRIVER: 'Drivers only', NORMAL_STAFF: 'Staff only' };
export const POPULATION = [['ALL', 'All'], ['DRIVERS', 'Drivers'], ['STAFF', 'Staff']];


function Change({ value, goodWhenUp = true, suffix = 'vs last month' }) {
  if (value == null || !Number.isFinite(value)) return <Typography variant="caption" color="text.secondary">no figure for last month</Typography>;
  const up = value >= 0;
  const tone = value === 0 ? 'info' : up === goodWhenUp ? 'success' : 'error';
  const Icon = up ? UpIcon : DownIcon;
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ display: 'inline-flex', px: 1, py: 0.25, borderRadius: '8px', color: `${tone}.dark`, bgcolor: (t) => alpha(t.palette[tone].main, 0.12) }}>
      <Icon sx={{ fontSize: 14 }} />
      <Typography variant="caption" fontWeight={800}>{`${up ? '+' : ''}${value.toFixed(1)}%`}</Typography>
      <Typography variant="caption" color="text.secondary">{suffix}</Typography>
    </Stack>
  );
}

function Kpi({ icon: Icon, color, label, value, children }) {
  return (
    <Card sx={{ ...card, p: 2.25, height: '100%', boxSizing: 'border-box', position: 'relative', overflow: 'hidden', background: (t) => `radial-gradient(120% 90% at 100% 100%, ${alpha(color, t.palette.mode === 'light' ? 0.13 : 0.2)} 0%, transparent 55%), ${t.palette.background.paper}` }}>
      <Stack direction="row" spacing={2} alignItems="flex-start">
        <Box sx={{ width: 52, height: 52, flexShrink: 0, borderRadius: '14px', display: 'grid', placeItems: 'center', color, bgcolor: alpha(color, 0.12) }}><Icon /></Box>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography variant="body2" color="text.secondary" fontWeight={650} noWrap>{label}</Typography>
          <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, letterSpacing: '-0.025em', fontVariantNumeric: 'tabular-nums', lineHeight: 1.25, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</Typography>
          <Box sx={{ mt: 0.75 }}>{children}</Box>
        </Box>
      </Stack>
    </Card>
  );
}

function SectionTitle({ icon: Icon, title, subtitle, action }) {
  return (
    <Stack direction="row" spacing={1.25} alignItems="flex-start" sx={{ mb: 1.5, minHeight: 36 }}>
      {Icon && <Icon sx={{ color: 'primary.main', mt: 0.25 }} />}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontWeight: 850, fontSize: TYPE.section }}>{title}</Typography>
        {subtitle && <Typography variant="body2" color="text.secondary">{subtitle}</Typography>}
      </Box>
      {action}
    </Stack>
  );
}

const ViewAll = ({ onClick, children = 'View all' }) => (
  <ButtonBase onClick={onClick} sx={{ gap: 0.5, color: 'primary.main', fontWeight: 800, fontSize: TYPE.body, borderRadius: '6px', px: 0.5 }}>{children} <ArrowIcon sx={{ fontSize: 17 }} /></ButtonBase>
);


function TypeTag({ type }) {
  return <Pill tone={type === 'DRIVER' ? 'primary' : 'info'}>{type === 'DRIVER' ? 'Driver' : 'Staff'}</Pill>;
}

function Hero({ population, setPopulation, onCustomize }) {
  return (
    <Box sx={{
      ...card, position: 'relative', overflow: 'hidden', mb: 2, px: { xs: 2, md: 3 }, py: { xs: 2, md: 2.5 }, minHeight: { md: 112 },
      background: (t) => (t.palette.mode === 'light'
        ? `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.07)} 0%, ${alpha('#c7d2fe', 0.35)} 45%, ${alpha('#93c5fd', 0.45)} 100%)`
        : `linear-gradient(100deg, ${alpha(t.palette.primary.main, 0.16)}, ${alpha('#1e3a8a', 0.35)})`),
    }}
    >
      <Box aria-hidden sx={{ position: 'absolute', right: { md: 260, lg: 300 }, bottom: 0, top: 0, width: { md: 300, lg: 380 }, display: { xs: 'none', md: 'block' }, pointerEvents: 'none' }}>
        <Box component="img" src={TRACTOR_PICTURE} alt="" sx={{ position: 'absolute', left: 0, bottom: 4, height: 70, opacity: 0.8, filter: 'drop-shadow(0 6px 10px rgba(15,23,42,.2))' }} />
        <Box component="img" src={HOWO_PICTURE} alt="" sx={{ position: 'absolute', right: 0, bottom: 2, height: 98, filter: 'drop-shadow(0 10px 14px rgba(15,23,42,.25))' }} />
      </Box>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} sx={{ position: 'relative' }}>
        <Stack direction="row" spacing={2} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ width: 60, height: 60, flexShrink: 0, borderRadius: '16px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.background.paper, 0.85), boxShadow: '0 4px 14px rgba(79,70,229,.15)' }}>
            <WalletIcon sx={{ fontSize: 32 }} />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.025em', lineHeight: 1.15 }}>Payroll Management</Typography>
            <Typography color="text.secondary" sx={{ fontSize: TYPE.lede }}>Driver and staff payroll, compliance and payments for fleet operations.</Typography>
          </Box>
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          <Stack direction="row" role="group" aria-label="Who to show" sx={{ p: 0.5, borderRadius: '12px', bgcolor: (t) => alpha(t.palette.background.paper, 0.85), boxShadow: '0 4px 14px rgba(16,24,40,.06)' }}>
            {POPULATION.map(([key, label]) => (
              <ButtonBase key={key} aria-pressed={population === key} onClick={() => setPopulation(key)} sx={{ px: 1.75, py: 0.85, borderRadius: '9px', fontWeight: 800, fontSize: TYPE.body, color: population === key ? 'primary.contrastText' : 'text.secondary', bgcolor: population === key ? 'primary.main' : 'transparent' }}>{label}</ButtonBase>
            ))}
          </Stack>
          {onCustomize && <Tooltip title="Customize"><IconButton aria-label="Customize" onClick={onCustomize} sx={{ bgcolor: (t) => alpha(t.palette.background.paper, 0.85), borderRadius: '12px' }}><TuneIcon /></IconButton></Tooltip>}
        </Stack>
      </Stack>
    </Box>
  );
}

function TrendCard({ d, months, setMonths }) {
  const theme = useTheme();
  const points = d.trend.map((t) => ({ ...t, label: monthLabel(t.period) }));
  const last = [...points].reverse().find((p) => p.hasData);
  return (
    <Card sx={{ ...card, p: 2.5, height: '100%', boxSizing: 'border-box' }}>
      <SectionTitle
        icon={ChartIcon}
        title="Payroll trend"
        subtitle="Gross pay by month, drivers and staff"
        action={(
          <Select size="small" value={months} onChange={(e) => setMonths(e.target.value)} inputProps={{ 'aria-label': 'Trend months' }} sx={{ borderRadius: '10px', fontSize: TYPE.body, minWidth: 150 }}>
            {[3, 6, 12].map((m) => <MenuItem key={m} value={m}>{`Last ${m} months`}</MenuItem>)}
          </Select>
        )}
      />
      <Box sx={{ height: 250, position: 'relative' }}>
        {last && <Chip size="small" label={money(last.gross, d.currency)} sx={{ position: 'absolute', right: 0, top: -6, zIndex: 1, fontWeight: 800, color: '#fff', bgcolor: 'primary.main' }} />}
        <ResponsiveContainer>
          <AreaChart data={points} margin={{ top: 18, right: 12, left: -4, bottom: 0 }}>
            <defs>
              <linearGradient id="payDrivers" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={DRIVER} stopOpacity={0.3} /><stop offset="100%" stopColor={DRIVER} stopOpacity={0.03} /></linearGradient>
              <linearGradient id="payStaff" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={STAFF} stopOpacity={0.35} /><stop offset="100%" stopColor={STAFF} stopOpacity={0.04} /></linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: TYPE.small, fill: theme.palette.text.secondary }} />
            <YAxis tickLine={false} axisLine={false} width={52} tickFormatter={compact} tick={{ fontSize: TYPE.small, fill: theme.palette.text.secondary }} />
            <RTooltip formatter={(v, name) => [money(v, d.currency), name]} />
            <Legend iconType="circle" wrapperStyle={{ fontSize: TYPE.lede }} />
            {d.population !== 'STAFF' && <Area type="monotone" stackId="g" dataKey="driversGross" name="Drivers" stroke={DRIVER} strokeWidth={2.5} fill="url(#payDrivers)" isAnimationActive={false} />}
            {d.population !== 'DRIVERS' && <Area type="monotone" stackId="g" dataKey="staffGross" name="Staff" stroke={STAFF} strokeWidth={2.5} fill="url(#payStaff)" isAnimationActive={false} />}
          </AreaChart>
        </ResponsiveContainer>
      </Box>
    </Card>
  );
}

function PersonnelCard({ personnel }) {
  const slices = [{ key: 'drivers', name: 'Drivers', value: personnel.drivers, color: DRIVER }, { key: 'staff', name: 'Staff', value: personnel.staff, color: STAFF }];
  const pct = (v) => (personnel.total ? Math.round((v / personnel.total) * 100) : 0);
  return (
    <Card sx={{ ...card, p: 2.5, height: '100%', boxSizing: 'border-box' }}>
      <SectionTitle icon={PieIcon} title="Personnel by type" subtitle="Active employees" />
      <Stack direction={{ xs: 'column', sm: 'row', md: 'column', xl: 'row' }} spacing={3} alignItems="center">
        <Box sx={{ width: 190, height: 190, position: 'relative', flexShrink: 0 }}>
          <ResponsiveContainer>
            <PieChart>
              <Pie data={personnel.total ? slices : [{ key: 'none', value: 1, color: '#e5e7eb' }]} dataKey="value" innerRadius={62} outerRadius={92} startAngle={90} endAngle={-270} paddingAngle={personnel.total ? 2 : 0} stroke="none" isAnimationActive={false}>
                {(personnel.total ? slices : [{ key: 'none', color: '#e5e7eb' }]).map((s) => <Cell key={s.key} fill={s.color} />)}
              </Pie>
            </PieChart>
          </ResponsiveContainer>
          <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center', pointerEvents: 'none' }}>
            <Box><Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, lineHeight: 1 }}>{personnel.total}</Typography><Typography color="text.secondary" fontWeight={650}>Total</Typography></Box>
          </Box>
        </Box>
        <Stack spacing={1.5} sx={{ flex: 1, width: '100%' }}>
          {slices.map((s) => (
            <Stack key={s.key} direction="row" alignItems="center" spacing={1.5}>
              <Box sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: s.color }} />
              <Typography fontWeight={700} sx={{ flex: 1 }}>{s.name}</Typography>
              <Typography fontWeight={900} sx={{ width: 56, textAlign: 'right' }}>{s.value}</Typography>
              <Typography color="text.secondary" fontWeight={700} sx={{ width: 44, textAlign: 'right' }}>{`${pct(s.value)}%`}</Typography>
            </Stack>
          ))}
        </Stack>
      </Stack>
    </Card>
  );
}

const head = { fontWeight: 800, color: 'text.secondary', fontSize: TYPE.lede, py: 1, whiteSpace: 'nowrap' };
const cell = { py: 1, fontSize: TYPE.body };

function RecentRuns({ rows, currency, onOpen, onAll }) {
  return (
    <Card sx={{ ...card, p: 2.5, height: '100%', boxSizing: 'border-box' }}>
      <SectionTitle icon={CalendarIcon} title="Recent payroll runs" action={onAll && <ViewAll onClick={onAll} />} />
      {!rows.length ? <Typography color="text.secondary">No payroll runs yet.</Typography> : (
        <Box sx={{ overflowX: 'auto', mx: -1 }}>
          <Table size="small">
            <TableHead><TableRow sx={{ bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>{['Run', 'Period', 'Who', 'Gross pay', 'Net pay', 'Status'].map((h) => <TableCell key={h} sx={head}>{h}</TableCell>)}</TableRow></TableHead>
            <TableBody>
              {rows.map((r) => {
                const [label, tone] = RUN_STATUS[r.status] || [r.status, 'default'];
                return (
                  <TableRow key={r.id} hover onClick={() => onOpen(r.id)} sx={{ cursor: 'pointer' }}>
                    <TableCell sx={{ ...cell, fontWeight: 700, whiteSpace: 'nowrap' }}>{r.reference}</TableCell>
                    <TableCell sx={{ ...cell, whiteSpace: 'nowrap' }}>{monthLabel(r.period, { month: 'short', year: 'numeric' })}</TableCell>
                    <TableCell sx={{ ...cell, whiteSpace: 'nowrap' }}>{CATEGORY[r.category] || (r.category ? r.category.replaceAll('_', ' ').toLowerCase() : 'Drivers & staff')}</TableCell>
                    <TableCell sx={{ ...cell, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{money(r.gross, currency)}</TableCell>
                    <TableCell sx={{ ...cell, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{money(r.net, currency)}</TableCell>
                    <TableCell sx={cell}><Pill tone={tone}>{label}</Pill></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Box>
      )}
    </Card>
  );
}

function DiscrepancyTable({ rows, limit, onAccept }) {
  const shown = limit ? rows.slice(0, limit) : rows;
  if (!rows.length) return <Stack direction="row" spacing={1} alignItems="center" sx={{ color: 'success.main', py: 2 }}><CheckIcon /><Typography fontWeight={700}>Every name on this month&apos;s payroll matches its account.</Typography></Stack>;
  return (
    <Box sx={{ overflowX: 'auto', mx: -1 }}>
      <Table size="small">
        <TableHead>
          <TableRow sx={{ bgcolor: (t) => alpha(t.palette.text.primary, 0.03) }}>
            {['Employee no.', 'Type', 'Registered name', 'Account name', 'Difference', ...(onAccept ? [''] : [])].map((h, i) => <TableCell key={h || i} sx={head}>{h}</TableCell>)}
          </TableRow>
        </TableHead>
        <TableBody>
          {shown.map((r) => (
            <TableRow key={r.employeeId} hover>
              <TableCell sx={{ ...cell, fontWeight: 700, whiteSpace: 'nowrap' }}>{r.employeeNo || '—'}</TableCell>
              <TableCell sx={cell}><TypeTag type={r.type} /></TableCell>
              <TableCell sx={cell}><Typography variant="body2" fontWeight={700}>{r.registeredName}</Typography><Typography variant="caption" color="text.secondary">{`as per ${REGISTERED[r.registeredSource] || 'record'}`}</Typography></TableCell>
              <TableCell sx={cell}><Typography variant="body2" fontWeight={700}>{r.accountName}</Typography><Typography variant="caption" color="text.secondary">{r.accountSource === 'MOBILE' ? 'mobile money' : 'bank account'}</Typography></TableCell>
              <TableCell sx={cell}><Pill tone={r.issue === 'Different names' ? 'error' : 'warning'}>{r.issue}</Pill></TableCell>
              {onAccept && <TableCell sx={{ ...cell, textAlign: 'right' }}><Button size="small" variant="outlined" onClick={() => onAccept(r)} sx={{ ...btn, borderRadius: '8px' }}>Accept</Button></TableCell>}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {limit && rows.length > limit && <Typography variant="caption" color="text.secondary" sx={{ px: 1 }}>{`and ${rows.length - limit} more`}</Typography>}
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
    <Card sx={{ ...card, p: 2.5, background: (t) => `linear-gradient(160deg, ${alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.05 : 0.12)}, ${alpha('#a855f7', t.palette.mode === 'light' ? 0.06 : 0.1)})` }}>
      <SectionTitle icon={BoltIcon} title="Quick actions" />
      <Stack direction="row" spacing={1.5} sx={{ flexWrap: 'wrap', rowGap: 1.5 }}>
        {actions.map(([label, Icon, onClick, , primary, count]) => (
          <Button key={label} onClick={onClick} variant={primary ? 'contained' : 'outlined'} startIcon={<Icon />} sx={{ ...btn, height: 44, px: 2.25, bgcolor: primary ? undefined : 'background.paper' }}
            endIcon={count ? <Box component="span" sx={{ minWidth: 22, height: 22, px: 0.5, borderRadius: '11px', bgcolor: 'error.main', color: '#fff', fontSize: TYPE.small, fontWeight: 900, display: 'grid', placeItems: 'center' }}>{count}</Box> : null}
          >
            {label}
          </Button>
        ))}
      </Stack>
    </Card>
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
  const list = (title, Icon, tone, rows, render, empty) => (
    <Card sx={{ ...card, p: 2.5 }}>
      <SectionTitle icon={Icon} title={`${title} (${rows.length})`} />
      {!rows.length ? <Typography color="text.secondary">{empty}</Typography> : (
        <Box sx={{ overflowX: 'auto', mx: -1 }}>
          <Table size="small">
            <TableBody>{rows.map((r) => <TableRow key={r.employeeId} hover>{render(r)}</TableRow>)}</TableBody>
          </Table>
        </Box>
      )}
    </Card>
  );
  const who = (r) => (
    <>
      <TableCell sx={{ ...cell, fontWeight: 700, whiteSpace: 'nowrap', width: 110 }}>{r.employeeNo || '—'}</TableCell>
      <TableCell sx={{ ...cell, minWidth: 220 }}><NameCell person={r} display={display} /></TableCell>
      <TableCell sx={{ ...cell, width: 80 }}><TypeTag type={r.type} /></TableCell>
    </>
  );
  return (
    <Stack spacing={2}>
      {!d.final && <Alert severity="info" sx={{ borderRadius: '12px' }}>{`${fullMonth(d.period)} is not locked yet: these figures can still change.`}</Alert>}
      <Card sx={{ ...card, p: 2.5 }}>
        <SectionTitle icon={CompareIcon} title={`${fullMonth(d.previousPeriod)} → ${fullMonth(d.period)}`} subtitle="How last month's gross pay becomes this month's" />
        <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(5, 1fr)' } }}>
          {steps.map(([label, value, sub, tone], i) => (
            <Box key={label} sx={{ p: 1.75, borderRadius: '12px', border: '1px solid', borderColor: (t) => alpha(tone === 'default' ? t.palette.text.primary : t.palette[tone].main, 0.18), bgcolor: (t) => alpha(tone === 'default' ? t.palette.text.primary : t.palette[tone].main, 0.05), position: 'relative' }}>
              <Typography variant="body2" color="text.secondary" fontWeight={700}>{label}</Typography>
              <Typography sx={{ fontWeight: 900, fontSize: TYPE.section, fontVariantNumeric: 'tabular-nums', color: tone === 'default' || tone === 'primary' ? 'text.primary' : `${tone}.dark` }}>{value}</Typography>
              <Typography variant="caption" color="text.secondary">{sub}</Typography>
              {i < steps.length - 1 && <ArrowIcon sx={{ display: { xs: 'none', lg: 'block' }, position: 'absolute', right: -16, top: '50%', mt: '-10px', fontSize: 20, color: 'text.disabled', zIndex: 1 }} />}
            </Box>
          ))}
        </Box>
        <Stack direction="row" spacing={3} sx={{ mt: 2, flexWrap: 'wrap', rowGap: 1 }}>
          <Typography variant="body2"><b>{`Net pay: ${money(d.current.net, ccy)}`}</b>{` (${signed(d.current.net - d.previous.net, ccy)})`}</Typography>
          <Typography variant="body2">{`Headcount: ${d.current.headcount} (${d.current.headcount - d.previous.headcount >= 0 ? '+' : ''}${d.current.headcount - d.previous.headcount})`}</Typography>
          <Typography variant="body2" color="text.secondary">{`${m.continuingCount} paid both months`}</Typography>
        </Stack>
      </Card>
      <Grid container spacing={2}>
        <Grid item xs={12} xl={6}>
          {list('New this month', JoinIcon, 'success', m.joined, (r) => (
            <>{who(r)}<TableCell sx={{ ...cell, color: 'text.secondary' }}>{r.reason}</TableCell><TableCell sx={{ ...cell, whiteSpace: 'nowrap', textAlign: 'right', fontWeight: 800 }}>{money(r.gross, ccy)}</TableCell></>
          ), 'Nobody new this month.')}
        </Grid>
        <Grid item xs={12} xl={6}>
          {list('Left since last month', LeftIcon, 'error', m.left, (r) => (
            <>{who(r)}<TableCell sx={{ ...cell, color: r.exited ? 'error.main' : 'text.secondary' }}>{r.reason}</TableCell><TableCell sx={{ ...cell, whiteSpace: 'nowrap', textAlign: 'right', fontWeight: 800 }}>{money(r.gross, ccy)}</TableCell></>
          ), 'Nobody left since last month.')}
        </Grid>
      </Grid>
      {list('Biggest pay changes', ChangeIcon, 'warning', m.changed, (r) => (
        <>
          {who(r)}
          <TableCell sx={{ ...cell, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{`${money(r.grossBefore, ccy)} → ${money(r.grossNow, ccy)}`}</TableCell>
          <TableCell sx={{ ...cell, whiteSpace: 'nowrap', fontWeight: 800, color: r.grossChange >= 0 ? 'success.dark' : 'error.dark' }}>{signed(r.grossChange, ccy)}</TableCell>
          <TableCell sx={{ ...cell, color: 'text.secondary', minWidth: 240 }}>{r.reasons.join(' · ') || 'Net pay only'}</TableCell>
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
      <Typography fontWeight={850} sx={{ mb: 0.25 }}>{title}</Typography>
      {hint && <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>{hint}</Typography>}
      <Stack>{items.map(([k, label]) => <FormControlLabel key={k} control={<Switch checked={Boolean(form[key][k])} onChange={() => flip(key, k)} />} label={label} />)}</Stack>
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
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="customize-title">
      <DialogTitle id="customize-title" fontWeight={850}>Customize payroll</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.5}>
          {group('Names shown beside each person', 'names', [['payroll', 'Payroll name'], ['registered', 'Registered name (licence for drivers, NIDA for staff)'], ['account', 'Account name (bank or mobile money)']], 'Applies to the dashboard and payroll run lines. The discrepancy list always shows both names.')}
          {noName && <Alert severity="warning">Keep at least one name on; the payroll name will be shown.</Alert>}
          <Divider />
          {group('Cards', 'cards', [['personnel', 'Total personnel'], ['gross', 'Total gross pay'], ['net', 'Net pay'], ['review', 'Runs needing review']])}
          <Divider />
          {group('Sections', 'sections', [['trend', 'Payroll trend'], ['personnel', 'Personnel by type'], ['runs', 'Recent payroll runs'], ['discrepancies', 'Name discrepancies'], ['movement', 'This month vs last month'], ['actions', 'Quick actions']])}
          <Divider />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select label="Open the dashboard on" value={form.population} onChange={(e) => setForm((f) => ({ ...f, population: e.target.value }))} fullWidth>
              {POPULATION.map(([k, l]) => <MenuItem key={k} value={k}>{k === 'ALL' ? 'Drivers and staff' : l}</MenuItem>)}
            </TextField>
            <TextField select label="Trend covers" value={form.months} onChange={(e) => setForm((f) => ({ ...f, months: e.target.value }))} fullWidth>
              {[3, 6, 12].map((m) => <MenuItem key={m} value={m}>{`${m} months`}</MenuItem>)}
            </TextField>
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} sx={btn}>Cancel</Button>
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
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="accept-title">
      <DialogTitle id="accept-title" fontWeight={850}>Accept name difference</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1.5}>
          <Typography variant="body2"><Box component="span" color="text.secondary">{`${REGISTERED[row.registeredSource] || 'Registered'}: `}</Box><b>{row.registeredName}</b></Typography>
          <Typography variant="body2"><Box component="span" color="text.secondary">Account: </Box><b>{row.accountName}</b></Typography>
          <Pill tone="warning">{row.issue}</Pill>
          <Typography variant="body2" color="text.secondary">Accept only when you are sure both names are the same person. It is recorded against your name and stops being listed until either name changes.</Typography>
          <TextField label="Why (e.g. bank letter on file)" value={reason} onChange={(e) => setReason(e.target.value)} multiline minRows={2} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} sx={btn}>Cancel</Button>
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
  if (q.error) return <Alert severity="error">{q.error}</Alert>;
  if (!d) return <LinearProgress sx={{ borderRadius: 1 }} />;

  const display = d.display || { names: { payroll: true, registered: true, account: true }, cards: { personnel: true, gross: true, net: true, review: true }, sections: { trend: true, personnel: true, movement: true, runs: true, discrepancies: true, actions: true } };
  const ccy = d.currency;
  const reload = () => q.refresh({ fresh: 1 });
  const canAccept = can('payroll.identity.verify');
  const openNames = () => setTab('names');
  const cards = [
    display.cards.personnel && (
      <Kpi key="personnel" icon={PeopleIcon} color="#6366f1" label="Total personnel" value={d.personnel.total}>
        <Typography variant="body2" color="text.secondary">{`Drivers: ${d.personnel.drivers} | Staff: ${d.personnel.staff}`}</Typography>
      </Kpi>
    ),
    display.cards.gross && (
      <Kpi key="gross" icon={MoneyIcon} color="#16a34a" label={`Total gross pay · ${monthLabel(d.period, { month: 'short', year: 'numeric' })}`} value={money(d.current.gross, ccy)}>
        <Change value={pctChange(d.current.gross, d.previous.gross)} goodWhenUp={false} />
      </Kpi>
    ),
    display.cards.net && (
      <Kpi key="net" icon={CardIcon} color="#3b82f6" label="Net pay (total)" value={money(d.current.net, ccy)}>
        <Change value={pctChange(d.current.net, d.previous.net)} goodWhenUp={false} />
      </Kpi>
    ),
    display.cards.review && (
      <Kpi key="review" icon={WarnIcon} color="#f59e0b" label="Runs needing review" value={d.review.runs}>
        {d.review.names > 0 ? <ButtonBase onClick={openNames} sx={{ borderRadius: '8px' }}><Pill tone="error">{`${d.review.names} name mismatch${d.review.names === 1 ? '' : 'es'}`}</Pill></ButtonBase> : <Typography variant="caption" color="text.secondary">No name mismatches</Typography>}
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

      {cards.length > 0 && (
        <Box sx={{ display: 'grid', gap: 2, mb: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', lg: `repeat(${cards.length}, minmax(0, 1fr))` } }}>{cards}</Box>
      )}

      <Tabs value={current} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile sx={{ mb: 2, borderBottom: '1px solid', borderColor: 'divider', '& .MuiTab-root': { textTransform: 'none', fontWeight: 750, minHeight: 48, gap: 0.75 }, '& .MuiTabs-indicator': { height: 3, borderRadius: '3px 3px 0 0' } }}>
        {tabs.map(([key, label, Icon]) => (
          <Tab key={key} value={key} iconPosition="start" icon={<Icon fontSize="small" />}
            label={key === 'names' && d.review.names ? <Badge color="error" badgeContent={d.review.names} sx={{ '& .MuiBadge-badge': { right: -14, top: 2 } }}>{label}</Badge> : label}
          />
        ))}
      </Tabs>

      {current === 'overview' && (
        <Stack spacing={2}>
          {(s.trend || s.personnel) && (
            <Grid container spacing={2}>
              {s.trend && <Grid item xs={12} md={s.personnel ? 7 : 12} lg={s.personnel ? 8 : 12}><TrendCard d={d} months={d.trend.length} setMonths={setMonths} /></Grid>}
              {s.personnel && <Grid item xs={12} md={s.trend ? 5 : 12} lg={s.trend ? 4 : 12}><PersonnelCard personnel={d.personnel} /></Grid>}
            </Grid>
          )}
          {(s.runs || s.discrepancies) && (
            <Grid container spacing={2}>
              {s.runs && <Grid item xs={12} lg={s.discrepancies ? 6 : 12}><RecentRuns rows={d.recentRuns} currency={ccy} onOpen={(id) => nav(`/payroll/runs/${id}`)} onAll={can('payroll.run.review') || can('payroll.run.create') ? () => nav('/payroll/runs') : null} /></Grid>}
              {s.discrepancies && (
                <Grid item xs={12} lg={s.runs ? 6 : 12}>
                  <Card sx={{ ...card, p: 2.5, height: '100%', boxSizing: 'border-box' }}>
                    <SectionTitle icon={WarnIcon} title="Driver / account name discrepancies" subtitle="Licence or NIDA name against the pay account name" action={d.discrepancies.length > 0 && <ViewAll onClick={openNames}>{`View all (${d.discrepancies.length})`}</ViewAll>} />
                    <DiscrepancyTable rows={d.discrepancies} limit={4} />
                  </Card>
                </Grid>
              )}
            </Grid>
          )}
          {s.actions && <QuickActions can={can} nav={nav} openNames={openNames} names={d.review.names} />}
        </Stack>
      )}

      {current === 'movement' && <Movement d={d} display={display} />}

      {current === 'names' && (
        <Card sx={{ ...card, p: 2.5 }}>
          <SectionTitle icon={BadgeIcon} title="Name discrepancies" subtitle={`People on the ${fullMonth(d.period)} payroll whose registered name (licence for drivers, NIDA for staff) differs from their pay account name. Accept a difference once you have checked it.`} />
          <DiscrepancyTable rows={d.discrepancies} onAccept={canAccept ? setAccepting : null} />
          {!canAccept && d.discrepancies.length > 0 && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>Accepting a difference needs the identity verification permission.</Typography>}
        </Card>
      )}

      {customize && <CustomizeDialog open value={{ ...display, population: d.display?.population || 'ALL', months: d.display?.months || 6 }} onClose={() => setCustomize(false)} onSaved={() => { setCustomize(false); setPopulation(null); setMonths(null); reload(); }} />}
      <AcceptDialog row={accepting} onClose={() => setAccepting(null)} onDone={() => { setAccepting(null); reload(); }} />
    </Box>
  );
}

/*
 * The Group CFO's home: revenue, cost, profit and what drives them for a chosen
 * period, each figure beside the same-length period just before.
 *
 * All figures come from FleetOps operating records (/dashboard/cfo/period): a
 * management view, not the general ledger. Brand colours come from Settings.
 */
import { useEffect, useMemo, useState } from 'react';
import { Box, ButtonBase, IconButton, Skeleton, Stack, Tooltip, Typography, alpha } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import BarChartRoundedIcon from '@mui/icons-material/BarChartRounded';
import SavingsOutlinedIcon from '@mui/icons-material/SavingsOutlined';
import SettingsSuggestOutlinedIcon from '@mui/icons-material/SettingsSuggestOutlined';
import LeaderboardOutlinedIcon from '@mui/icons-material/LeaderboardOutlined';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import PercentRoundedIcon from '@mui/icons-material/PercentRounded';
import ShowChartRoundedIcon from '@mui/icons-material/ShowChartRounded';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import DonutLargeRoundedIcon from '@mui/icons-material/DonutLargeRounded';
import CompareArrowsRoundedIcon from '@mui/icons-material/CompareArrowsRounded';
import LocalGasStationOutlinedIcon from '@mui/icons-material/LocalGasStationOutlined';
import BuildOutlinedIcon from '@mui/icons-material/BuildOutlined';
import AltRouteRoundedIcon from '@mui/icons-material/AltRouteRounded';
import ScaleOutlinedIcon from '@mui/icons-material/ScaleOutlined';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import GroupsOutlinedIcon from '@mui/icons-material/GroupsOutlined';
import CalculateOutlinedIcon from '@mui/icons-material/CalculateOutlined';
import NotificationsNoneRoundedIcon from '@mui/icons-material/NotificationsNoneRounded';
import ArrowForwardRoundedIcon from '@mui/icons-material/ArrowForwardRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import ReportProblemOutlinedIcon from '@mui/icons-material/ReportProblemOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded';
import HourglassBottomRoundedIcon from '@mui/icons-material/HourglassBottomRounded';
import HelpOutlineRoundedIcon from '@mui/icons-material/HelpOutlineRounded';
import { api } from '../api/client.js';
import { useNavigationExperience } from '../utils/navigationExperience.js';
import { useBrand } from '../theme/brand.js';
import { useElementWidth } from '../utils/useElementWidth.js';
import { HOWO_PICTURE } from '../components/dashboard/TruckPicture.jsx';
import { DateRange } from './workshop/WorkshopDashboard.jsx';
import { CardTitle, Delta, Empty, IconTile, card, money } from './GceoDashboard.jsx';

const GREEN = '#16a34a';
const AMBER = '#d97706';
const RED = '#dc2626';
const BLUE = '#2563eb';
/** Cost lines keep their own colours whatever the brand colour. */
const LINE_COLORS = { fuel: '#7c3aed', driverMileage: '#2563eb', driverAllowances: '#f59e0b', tripExpenses: '#16a34a', companyFines: '#f43f5e', workshop: '#0891b2' };

const iso = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const short = (n) => money(n, '').trim();

export default function GcfoDashboard() {
  const B = useBrand();
  const navigate = useNavigate();
  const { filteredNav } = useNavigationExperience();
  const paths = useMemo(() => new Set(filteredNav.flatMap((entry) => {
    const items = entry.group ? entry.children.flatMap((section) => section.items) : entry.items;
    return items.flatMap((item) => [item, ...(item.inside || [])]).map((item) => item.path.split('?')[0]);
  })), [filteredNav]);
  const canOpen = (path) => paths.has(String(path || '').split('?')[0]);
  const go = (path) => { if (canOpen(path)) navigate(path); };

  const [range, setRange] = useState(() => { const to = new Date(); return { from: new Date(to.getFullYear(), to.getMonth(), to.getDate() - 29), to }; });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = (fresh = false) => {
    setLoading(true);
    setError('');
    return api.get('/dashboard/cfo/period', { params: { from: iso(range.from), to: iso(range.to), ...(fresh ? { fresh: 1 } : {}) }, _silent: true })
      .then((r) => setData(r.data?.data || null))
      .catch((e) => setError(e.response?.data?.message || 'Could not load the finance figures'))
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, [range.from.getTime(), range.to.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps

  const days = Math.round((new Date(iso(range.to)) - new Date(iso(range.from))) / 864e5) + 1;
  const ccy = data?.currency || 'TZS';
  const n = data?.now;
  const c = data?.change || {};
  const busy = loading && !data;

  const kpis = [
    { key: 'rev', icon: SavingsOutlinedIcon, color: B.main, label: 'Revenue', value: money(n?.revenue, ccy), delta: <Delta value={c.revenue} /> },
    { key: 'cost', icon: SettingsSuggestOutlinedIcon, color: '#7c3aed', label: 'Operating Cost', value: money(n?.cost, ccy), delta: <Delta value={c.cost} goodWhenUp={false} /> },
    { key: 'profit', icon: LeaderboardOutlinedIcon, color: GREEN, label: 'Gross Profit', value: money(n?.profit, ccy), delta: <Delta value={c.profit} />, hint: 'Revenue less direct operating cost' },
    { key: 'truck', icon: LocalShippingOutlinedIcon, color: BLUE, label: 'Revenue per Truck', value: money(n?.revenuePerTruck, ccy), delta: <Delta value={c.revenuePerTruck} />, hint: data ? `${data.fleetSize} trucks in the fleet` : '' },
    { key: 'margin', icon: PercentRoundedIcon, color: AMBER, label: 'Profit Margin', value: n?.marginPercent == null ? '—' : `${n.marginPercent}%`, delta: <Delta value={c.marginPercent} unit="pp" /> },
  ];

  return (
    <Box sx={{ '@keyframes gcfoFade': { from: { opacity: 0, transform: 'translateY(8px)' }, to: { opacity: 1, transform: 'none' } }, '@keyframes gcfoSpin': { to: { transform: 'rotate(360deg)' } }, animation: 'gcfoFade .4s ease both' }}>
      {/* Banner */}
      <Box sx={{ position: 'relative', overflow: 'hidden', mb: 2, borderRadius: '26px', color: '#fff', background: B.banner, boxShadow: `0 24px 48px -32px ${B.deep}` }}>
        <Box aria-hidden sx={{ position: 'absolute', top: -100, right: '18%', width: 320, height: 320, borderRadius: '50%', background: 'radial-gradient(circle, rgba(255,214,170,.35), transparent 62%)' }} />
        <Box sx={{ position: 'relative', display: 'grid', alignItems: 'center', gap: 2, p: { xs: 2.25, md: 2.75 }, gridTemplateColumns: { xs: '1fr', md: 'minmax(0,1fr) auto', lg: 'minmax(0,1fr) 300px auto' } }}>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ minWidth: 0 }}>
            <Box sx={{ width: { xs: 54, md: 66 }, height: { xs: 54, md: 66 }, borderRadius: '18px', display: 'grid', placeItems: 'center', flexShrink: 0, bgcolor: 'rgba(255,255,255,.18)', border: '1px solid rgba(255,255,255,.28)' }}>
              <BarChartRoundedIcon sx={{ fontSize: { xs: 30, md: 38 } }} />
            </Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography component="h1" sx={{ fontSize: { xs: 24, md: 32 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.1 }}>CFO Dashboard</Typography>
              <Typography sx={{ fontSize: { xs: 13, md: 15 }, opacity: 0.9, mt: 0.4 }}>Financial performance, costs, billing and fleet profitability.</Typography>
            </Box>
          </Stack>
          <Box component="img" src={HOWO_PICTURE} alt="" aria-hidden sx={{ display: { xs: 'none', lg: 'block' }, height: 118, maxWidth: '100%', objectFit: 'contain', justifySelf: 'center', my: -1.5, filter: 'drop-shadow(0 16px 16px rgba(20,16,60,.5))' }} />
          <Stack direction="row" spacing={1} alignItems="center" sx={{ justifySelf: { md: 'end' }, '& [aria-label="Date range"]': { color: 'text.primary' } }}>
            <DateRange value={range} onChange={setRange} />
            <Tooltip title="Refresh">
              <IconButton onClick={() => load(true)} disabled={loading} aria-label="Refresh dashboard"
                sx={{ width: 46, height: 46, borderRadius: '14px', color: '#fff', bgcolor: 'rgba(255,255,255,.16)', '&:hover': { bgcolor: 'rgba(255,255,255,.28)' }, '& svg': loading ? { animation: 'gcfoSpin 1s linear infinite' } : {} }}>
                <RefreshRoundedIcon />
              </IconButton>
            </Tooltip>
          </Stack>
        </Box>
      </Box>

      {error && (
        <Box sx={{ ...card, p: 1.5, mb: 2, display: 'flex', alignItems: 'center', gap: 1, borderColor: alpha(RED, 0.4) }}>
          <WarningAmberRoundedIcon sx={{ color: RED }} />
          <Typography sx={{ flex: 1, fontSize: 13.5, fontWeight: 700 }}>{error}</Typography>
          <ButtonBase onClick={() => load(true)} sx={{ px: 1.5, py: 0.75, borderRadius: '10px', fontWeight: 800, color: B.main }}>Retry</ButtonBase>
        </Box>
      )}

      {data?.restricted ? (
        <Box sx={{ ...card, p: 3 }}><Empty text="Financial figures are not shared with you. Ask ICT to grant Fleet finance view." /></Box>
      ) : (
        <>
          {/* KPI row */}
          <Box sx={{ display: 'grid', gap: 1.25, mb: 2, gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', sm: 'repeat(3, minmax(0,1fr))', md: 'repeat(5, minmax(0,1fr))' } }}>
            {kpis.map((k) => (
              <Tooltip key={k.key} title={k.hint || ''} describeChild>
                <Box sx={{ ...card, p: { xs: 1.4, md: 1.25, xl: 1.6 }, display: 'flex', alignItems: 'center', gap: { xs: 1.2, md: 1, xl: 1.4 } }}>
                  <IconTile icon={k.icon} color={k.color} size={44} />
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontSize: 12.5, fontWeight: 700, color: 'text.secondary' }} noWrap>{k.label}</Typography>
                    <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                      {busy ? <Skeleton width={90} height={34} /> : <Typography sx={{ fontSize: { xs: 20, md: 19, xl: 24 }, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.15, fontVariantNumeric: 'tabular-nums' }} noWrap>{k.value}</Typography>}
                      {k.delta}
                    </Stack>
                  </Box>
                </Box>
              </Tooltip>
            ))}
          </Box>

          {data?.unconvertedRevenue?.length > 0 && (
            <Typography sx={{ fontSize: 12.5, color: AMBER, fontWeight: 700, mb: 1.5, px: 0.5 }}>
              Revenue in {data.unconvertedRevenue.map((u) => u.currency).join(', ')} is left out of these totals: set an exchange rate in Settings to include it.
            </Typography>
          )}

          <Box sx={{ display: 'grid', gap: 1.75, mb: 1.75, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0,1fr))', lg: 'minmax(0,1.3fr) minmax(0,1fr) minmax(0,1fr)' } }}>
            <Trend rows={data?.trend || []} ccy={ccy} loading={busy} />
            <RevenueCheck data={data} ccy={ccy} loading={busy} />
            <CostBreakdown rows={data?.breakdown || []} total={n?.cost} ccy={ccy} loading={busy} go={go} canOpen={canOpen} />
          </Box>

          <Box sx={{ display: 'grid', gap: 1.75, mb: 1.75, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0,1fr))', lg: 'minmax(0,1fr) minmax(0,1.15fr) minmax(0,1fr)' } }}>
            <PeriodVsBefore data={data} ccy={ccy} loading={busy} />
            <CostPerUnit data={data} ccy={ccy} loading={busy} />
            <Billing data={data} ccy={ccy} loading={busy} />
          </Box>

          <Box sx={{ display: 'grid', gap: 1.75, mb: 2, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0,1fr))', lg: 'minmax(0,1fr) minmax(0,1.15fr) minmax(0,1fr)' } }}>
            <TopClients clients={data?.clients} ccy={ccy} days={days} loading={busy} />
            <Ratios data={data} ccy={ccy} loading={busy} />
            <Alerts rows={data?.alerts || []} loading={busy} go={go} canOpen={canOpen} />
          </Box>

          <Typography sx={{ fontSize: 11.5, color: 'text.secondary', textAlign: 'center', mt: 0.5 }}>
            {data ? `Compared with ${new Date(data.previous.from).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} – ${new Date(new Date(data.previous.to).getTime() - 1).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}. ` : ''}
            {data?.note || 'Management operating view from FleetOps module records; it is not a statutory/general-ledger P&L.'}
          </Typography>
        </>
      )}
    </Box>
  );
}

/** Six months of revenue, operating cost and gross profit as lines. */
function Trend({ rows, ccy, loading }) {
  const B = useBrand();
  const [box, W] = useElementWidth(460);
  const [hover, setHover] = useState(null);
  const series = [
    { key: 'revenue', label: 'Revenue', color: B.main },
    { key: 'cost', label: 'Operating Cost', color: B.light },
    { key: 'profit', label: 'Gross Profit', color: GREEN },
  ];
  const H = 190;
  const PL = 52;
  const PR = 12;
  const PT = 10;
  const PB = 24;
  const vals = rows.flatMap((r) => series.map((s) => r[s.key] || 0));
  const max = Math.max(1, ...vals);
  const min = Math.min(0, ...vals);
  const x = (i) => PL + (rows.length > 1 ? (i / (rows.length - 1)) * (W - PL - PR) : (W - PL - PR) / 2);
  const y = (v) => PT + (1 - (v - min) / (max - min || 1)) * (H - PT - PB);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => min + (max - min) * f);
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={ShowChartRoundedIcon} title="Financial Performance Trend" color={B.main} />
      {loading ? <Skeleton variant="rounded" height={210} sx={{ borderRadius: '14px' }} /> : !rows.length ? <Empty text="No months to show yet." /> : (
        <>
          <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap sx={{ mb: 0.75 }}>
            {series.map((s) => (
              <Stack key={s.key} direction="row" spacing={0.6} alignItems="center">
                <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: s.color }} />
                <Typography sx={{ fontSize: 12.5, fontWeight: 700 }}>{s.label}</Typography>
              </Stack>
            ))}
          </Stack>
          <Box ref={box} sx={{ position: 'relative', overflow: 'hidden' }} onMouseLeave={() => setHover(null)}>
            <svg width={W} height={H} role="img" aria-label="Revenue, cost and profit by month">
              <defs>
                <linearGradient id="gcfoRev" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={B.main} stopOpacity="0.25" /><stop offset="100%" stopColor={B.main} stopOpacity="0.01" /></linearGradient>
              </defs>
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={PL} x2={W - PR} y1={y(t)} y2={y(t)} stroke="rgba(148,163,184,.25)" strokeDasharray="3 4" />
                  <text x={PL - 6} y={y(t) + 4} fontSize="10.5" textAnchor="end" fill="currentColor" opacity="0.6">{short(t)}</text>
                </g>
              ))}
              {series.map((s) => {
                const d = rows.map((r, i) => `${i ? 'L' : 'M'}${x(i)},${y(r[s.key] || 0)}`).join(' ');
                return (
                  <g key={s.key}>
                    {s.key === 'revenue' && <path d={`${d} L${x(rows.length - 1)},${y(min)} L${x(0)},${y(min)} Z`} fill="url(#gcfoRev)" />}
                    <path d={d} fill="none" stroke={s.color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
                    {rows.map((r, i) => <circle key={r.key} cx={x(i)} cy={y(r[s.key] || 0)} r={hover === i ? 5 : 3.5} fill="#fff" stroke={s.color} strokeWidth="2" />)}
                  </g>
                );
              })}
              {rows.map((r, i) => (
                <g key={r.key} onMouseEnter={() => setHover(i)}>
                  <rect x={x(i) - 18} y={PT} width={36} height={H - PT - PB} fill="transparent" />
                  <text x={x(i)} y={H - 6} fontSize="11" textAnchor="middle" fill="currentColor" opacity="0.7">{r.month}</text>
                </g>
              ))}
            </svg>
            {hover != null && rows[hover] && (
              <Box sx={{ position: 'absolute', left: Math.min(Math.max(0, x(hover) - 80), W - 170), top: 4, width: 170, px: 1.2, py: 0.8, borderRadius: '12px', bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: '0 12px 26px -14px rgba(15,23,42,.5)', pointerEvents: 'none' }}>
                <Typography sx={{ fontSize: 12, fontWeight: 900, mb: 0.3 }}>{rows[hover].month}</Typography>
                {series.map((s) => (
                  <Stack key={s.key} direction="row" justifyContent="space-between"><Typography sx={{ fontSize: 11.5, color: s.color, fontWeight: 700 }}>{s.label}</Typography><Typography sx={{ fontSize: 11.5, fontWeight: 800 }}>{money(rows[hover][s.key], ccy)}</Typography></Stack>
                ))}
              </Box>
            )}
          </Box>
        </>
      )}
    </Box>
  );
}

/** What the delivered trips earned against what their rates said they would. */
function RevenueCheck({ data, ccy, loading }) {
  const B = useBrand();
  const r = data?.revenueCheck;
  const short_ = r && r.variance < 0;
  const color = !r?.compared ? 'text.secondary' : short_ ? RED : GREEN;
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={FactCheckOutlinedIcon} title="Revenue vs Expected" color={B.main} />
      {loading ? <Skeleton variant="rounded" height={190} sx={{ borderRadius: '14px' }} /> : !r?.compared ? (
        <Empty text="No delivered trips with a rate in this period to check." />
      ) : (
        <>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1.5 }}>
            <IconTile icon={SavingsOutlinedIcon} color={B.main} size={48} />
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary', fontWeight: 700 }}>Earned on delivered trips</Typography>
              <Stack direction="row" spacing={1} alignItems="center">
                <Typography sx={{ fontSize: 26, fontWeight: 900, letterSpacing: '-0.03em' }}>{money(r.actual, ccy)}</Typography>
                <Delta value={r.variancePercent} />
              </Stack>
            </Box>
          </Stack>
          <Stack divider={<Box sx={{ borderTop: '1px solid', borderColor: 'divider' }} />}>
            {[
              ['Expected from rates', money(r.expected, ccy), 'text.primary'],
              ['Difference', `${r.variance < 0 ? '(' : ''}${money(Math.abs(r.variance), ccy)}${r.variance < 0 ? ')' : ''}`, color],
              ['Trips checked', r.compared, 'text.primary'],
              ['Delivered with no rate', r.unpriced, r.unpriced ? RED : 'text.primary'],
            ].map(([label, value, tone]) => (
              <Stack key={label} direction="row" justifyContent="space-between" alignItems="center" sx={{ py: 0.9 }}>
                <Typography sx={{ fontSize: 13.5 }}>{label}</Typography>
                <Typography sx={{ fontSize: 13.5, fontWeight: 900, color: tone, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
              </Stack>
            ))}
          </Stack>
        </>
      )}
    </Box>
  );
}

function CostBreakdown({ rows, total, ccy, loading, go, canOpen }) {
  const B = useBrand();
  const parts = rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
  const sum = parts.reduce((s, r) => s + r.value, 0) || 1;
  const size = 156;
  const stroke = 26;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={DonutLargeRoundedIcon} title="Operating Cost Breakdown" color={B.main} />
      {loading ? <Skeleton variant="rounded" height={190} sx={{ borderRadius: '14px' }} /> : !parts.length ? <Empty text="No operating cost recorded in this period." /> : (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
          <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
            <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }} aria-hidden>
              {parts.map((p) => {
                const len = (p.value / sum) * c;
                const el = <circle key={p.key} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={LINE_COLORS[p.key] || B.main} strokeWidth={stroke} strokeDasharray={`${Math.max(0, len - 2)} ${c}`} strokeDashoffset={-offset} />;
                offset += len;
                return el;
              })}
            </svg>
            <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
              <Box>
                <Typography sx={{ fontSize: 13, fontWeight: 800, color: 'text.secondary' }}>{ccy}</Typography>
                <Typography sx={{ fontSize: 21, fontWeight: 900, letterSpacing: '-0.03em', lineHeight: 1.1 }}>{short(total)}</Typography>
              </Box>
            </Box>
          </Box>
          <Stack spacing={0.6} sx={{ flex: 1, width: '100%', minWidth: 0 }}>
            {parts.map((p) => (
              <ButtonBase key={p.key} onClick={canOpen(p.to) ? () => go(p.to) : undefined} disabled={!canOpen(p.to)}
                sx={{ gap: 1, justifyContent: 'flex-start', px: 0.5, py: 0.35, borderRadius: '8px', '&:hover': { bgcolor: alpha(B.main, 0.05) }, '&.Mui-disabled': { opacity: 1 } }}>
                <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: LINE_COLORS[p.key] || B.main, flexShrink: 0 }} />
                <Tooltip title={`${money(p.value, ccy)}${p.change != null ? ` · ${p.change > 0 ? '+' : ''}${p.change}% on the period before` : ''}`}>
                  <Typography sx={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 650, textAlign: 'left' }} noWrap>{p.name}</Typography>
                </Tooltip>
                <Typography sx={{ fontSize: 13, fontWeight: 900, fontVariantNumeric: 'tabular-nums' }}>{((p.value / sum) * 100).toFixed(1)}%</Typography>
              </ButtonBase>
            ))}
          </Stack>
        </Stack>
      )}
    </Box>
  );
}

/** This period beside the one before, line by line. */
function PeriodVsBefore({ data, ccy, loading }) {
  const B = useBrand();
  const n = data?.now;
  const b = data?.before;
  const rows = n && b ? [
    ['Revenue', n.revenue, b.revenue, true],
    ['Operating Cost', n.cost, b.cost, false],
    ['Gross Profit', n.profit, b.profit, true],
    ['Cost per Trip', n.costPerTrip, b.costPerTrip, false],
  ] : [];
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={CompareArrowsRoundedIcon} title="This Period vs Before" color={B.main} />
      {loading ? <Skeleton variant="rounded" height={170} sx={{ borderRadius: '14px' }} /> : (
        <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse', '& th': { fontSize: 12, color: 'text.secondary', fontWeight: 800, textAlign: 'right', pb: 0.75, borderBottom: '1px solid', borderColor: 'divider' }, '& th:first-of-type, & td:first-of-type': { textAlign: 'left' }, '& td': { fontSize: 13.5, py: 0.9, textAlign: 'right', borderBottom: '1px solid', borderColor: 'divider', fontVariantNumeric: 'tabular-nums' }, '& tr:last-of-type td': { borderBottom: 0 } }}>
          <thead><tr><th>Metric</th><th>Before ({ccy})</th><th>Now ({ccy})</th><th>Change</th></tr></thead>
          <tbody>
            {rows.map(([label, now, before, goodUp]) => {
              const ch = before ? Math.round(((now - before) / Math.abs(before)) * 1000) / 10 : null;
              return (
                <tr key={label}>
                  <td><b>{label}</b></td>
                  <td>{short(before)}</td>
                  <td><b>{short(now)}</b></td>
                  <td>{ch == null ? <Typography component="span" sx={{ fontSize: 12, color: 'text.secondary' }}>—</Typography> : <Delta value={ch} goodWhenUp={goodUp} />}</td>
                </tr>
              );
            })}
          </tbody>
        </Box>
      )}
      <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 1 }}>No budgets are kept in the system, so each period is measured against the one before.</Typography>
    </Box>
  );
}

function CostPerUnit({ data, ccy, loading }) {
  const B = useBrand();
  const n = data?.now;
  const c = data?.change || {};
  const tiles = n ? [
    { key: 'fuel', icon: LocalGasStationOutlinedIcon, label: 'Fuel Cost / 100km', value: money(n.fuelPer100Km, ccy), delta: c.fuelPer100Km },
    { key: 'maint', icon: BuildOutlinedIcon, label: 'Maintenance / Truck', value: money(n.maintenancePerTruck, ccy), delta: c.maintenancePerTruck },
    { key: 'trip', icon: AltRouteRoundedIcon, label: 'Cost per Trip', value: money(n.costPerTrip, ccy), delta: c.costPerTrip },
    { key: 'tonne', icon: ScaleOutlinedIcon, label: 'Cost per Tonne', value: money(n.costPerTonne, ccy), delta: c.costPerTonne },
  ] : [];
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={LocalShippingOutlinedIcon} title="Fleet Cost per Unit" color={B.main} />
      {loading ? <Skeleton variant="rounded" height={170} sx={{ borderRadius: '14px' }} /> : (
        <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(2, minmax(0,1fr))' }}>
          {tiles.map((t) => (
            <Stack key={t.key} direction="row" spacing={1.1} alignItems="center" sx={{ p: 1.25, borderRadius: '16px', bgcolor: alpha(B.main, 0.04), border: '1px solid', borderColor: alpha(B.main, 0.1), minWidth: 0 }}>
              <IconTile icon={t.icon} color={B.main} size={38} round="12px" />
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 700 }} noWrap>{t.label}</Typography>
                <Typography sx={{ fontSize: 17, fontWeight: 900, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }} noWrap>{t.value}</Typography>
                <Delta value={t.delta} goodWhenUp={false} />
              </Box>
            </Stack>
          ))}
        </Box>
      )}
    </Box>
  );
}

/** Where delivered trips stand on billing — the nearest thing to receivables the system records. */
function Billing({ data, ccy, loading }) {
  const B = useBrand();
  const b = data?.billing;
  const boxes = b ? [
    { key: 'inv', icon: TaskAltRoundedIcon, color: GREEN, label: 'Invoiced', value: money(b.invoiced.amount, ccy), sub: `${b.invoiced.trips} trip${b.invoiced.trips === 1 ? '' : 's'}` },
    { key: 'wait', icon: HourglassBottomRoundedIcon, color: AMBER, label: 'To invoice', value: money(b.toInvoice.amount, ccy), sub: `${b.toInvoice.trips} trip${b.toInvoice.trips === 1 ? '' : 's'} delivered` },
  ] : [];
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={ReceiptLongOutlinedIcon} title="Billing on Delivered Trips" color={B.main} />
      {loading ? <Skeleton variant="rounded" height={170} sx={{ borderRadius: '14px' }} /> : (
        <>
          <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(2, minmax(0,1fr))' }}>
            {boxes.map((x) => (
              <Box key={x.key} sx={{ p: 1.5, borderRadius: '16px', bgcolor: alpha(x.color, 0.07), border: '1px solid', borderColor: alpha(x.color, 0.18), minWidth: 0 }}>
                <Stack direction="row" spacing={0.75} alignItems="center"><x.icon sx={{ fontSize: 20, color: x.color }} /><Typography sx={{ fontSize: 13, fontWeight: 800 }}>{x.label}</Typography></Stack>
                <Typography sx={{ fontSize: 20, fontWeight: 900, letterSpacing: '-0.02em', mt: 0.5 }} noWrap>{x.value}</Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{x.sub}</Typography>
              </Box>
            ))}
          </Box>
          {b && (
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.25, p: 1.1, borderRadius: '12px', bgcolor: alpha(b.unpriced.trips ? RED : GREEN, 0.07) }}>
              <HelpOutlineRoundedIcon sx={{ fontSize: 19, color: b.unpriced.trips ? RED : GREEN }} />
              <Typography sx={{ fontSize: 12.5, fontWeight: 700 }}>
                {b.unpriced.trips ? `${b.unpriced.trips} delivered trip${b.unpriced.trips === 1 ? ' has' : 's have'} no price yet — not in revenue` : 'Every delivered trip has a price'}
              </Typography>
            </Stack>
          )}
        </>
      )}
    </Box>
  );
}

function TopClients({ clients, ccy, days, loading }) {
  const B = useBrand();
  const rows = clients?.rows || [];
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={GroupsOutlinedIcon} title={`Top Clients by Revenue (${days} Days)`} color={B.main} />
      {loading ? <Skeleton variant="rounded" height={170} sx={{ borderRadius: '14px' }} /> : !rows.length ? <Empty text="No delivered trips with revenue in this period." /> : (
        <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', '& th': { fontSize: 12, color: 'text.secondary', fontWeight: 800, textAlign: 'left', pb: 0.75 }, '& td': { fontSize: 13.5, py: 0.8, fontVariantNumeric: 'tabular-nums' } }}>
          <thead><tr><th style={{ width: '42%' }}>Client</th><th style={{ width: '22%' }}>Revenue ({ccy})</th><th>% of Total</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><Typography sx={{ fontSize: 13.5, fontWeight: 750 }} noWrap title={r.name}>{r.name}</Typography></td>
                <td><b>{short(r.revenue)}</b></td>
                <td>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Typography sx={{ fontSize: 13, fontWeight: 800, width: 44 }}>{r.share}%</Typography>
                    <Box sx={{ flex: 1, height: 7, borderRadius: 99, bgcolor: alpha(B.main, 0.1), overflow: 'hidden' }}><Box sx={{ width: `${r.share}%`, height: '100%', borderRadius: 99, bgcolor: r.id === '__other__' ? B.light : B.main }} /></Box>
                  </Stack>
                </td>
              </tr>
            ))}
          </tbody>
        </Box>
      )}
    </Box>
  );
}

function Ratios({ data, ccy, loading }) {
  const B = useBrand();
  const n = data?.now;
  const c = data?.change || {};
  const tiles = n ? [
    { key: 'gm', value: n.marginPercent == null ? '—' : `${n.marginPercent}%`, label: 'Gross Margin', delta: <Delta value={c.marginPercent} unit="pp" /> },
    { key: 'ctr', value: n.costToRevenue == null ? '—' : `${n.costToRevenue}%`, label: 'Cost to Revenue', delta: <Delta value={c.costToRevenue} unit="pp" goodWhenUp={false} /> },
    { key: 'fuel', value: n.fuelShare == null ? '—' : `${n.fuelShare}%`, label: 'Fuel Share of Cost', delta: <Delta value={c.fuelShare} unit="pp" goodWhenUp={false} /> },
    { key: 'rpt', value: n.trips ? money(n.revenue / n.trips, ccy) : '—', label: 'Revenue per Trip', delta: null },
  ] : [];
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={CalculateOutlinedIcon} title="Key Financial Ratios" color={B.main} />
      {loading ? <Skeleton variant="rounded" height={140} sx={{ borderRadius: '14px' }} /> : (
        <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', sm: 'repeat(4, minmax(0,1fr))' } }}>
          {tiles.map((t) => (
            <Stack key={t.key} alignItems="center" spacing={0.4} sx={{ p: 1.25, borderRadius: '16px', textAlign: 'center', bgcolor: alpha(B.main, 0.04), border: '1px solid', borderColor: alpha(B.main, 0.1), minWidth: 0 }}>
              <Typography sx={{ fontSize: 20, fontWeight: 900, letterSpacing: '-0.03em', fontVariantNumeric: 'tabular-nums' }} noWrap>{t.value}</Typography>
              <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontWeight: 650 }} noWrap>{t.label}</Typography>
              {t.delta || <Box sx={{ height: 20 }} />}
            </Stack>
          ))}
        </Box>
      )}
    </Box>
  );
}

function Alerts({ rows, loading, go, canOpen }) {
  const B = useBrand();
  const look = { critical: [ReportProblemOutlinedIcon, RED], warning: [WarningAmberRoundedIcon, AMBER], info: [InfoOutlinedIcon, BLUE] };
  return (
    <Box sx={{ ...card, p: 2 }}>
      <CardTitle icon={NotificationsNoneRoundedIcon} title="Alerts & Actions" action={canOpen('/fleet/finance') && (
        <ButtonBase onClick={() => go('/fleet/finance')} sx={{ fontSize: 13, fontWeight: 800, color: B.main, gap: 0.4, px: 0.75, py: 0.4, borderRadius: '8px' }}>View All <ArrowForwardRoundedIcon sx={{ fontSize: 16 }} /></ButtonBase>
      )} />
      {loading ? <Skeleton variant="rounded" height={140} sx={{ borderRadius: '14px' }} /> : rows.length ? (
        <Stack divider={<Box sx={{ borderTop: '1px solid', borderColor: 'divider' }} />}>
          {rows.map((r) => {
            const [Icon, color] = look[r.severity] || look.info;
            return (
              <ButtonBase key={r.key} onClick={canOpen(r.to) ? () => go(r.to) : undefined} disabled={!canOpen(r.to)}
                sx={{ py: 1, px: 0.5, gap: 1.25, justifyContent: 'flex-start', textAlign: 'left', borderRadius: '10px', '&:hover': { bgcolor: alpha(color, 0.05) }, '&.Mui-disabled': { opacity: 1 } }}>
                <Icon sx={{ fontSize: 20, color, flexShrink: 0 }} />
                <Typography sx={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 650 }}>{r.title}</Typography>
              </ButtonBase>
            );
          })}
        </Stack>
      ) : (
        <Stack alignItems="center" spacing={0.5} sx={{ py: 3 }}>
          <CheckCircleRoundedIcon sx={{ color: GREEN, fontSize: 32 }} />
          <Typography sx={{ fontSize: 13, fontWeight: 700, color: 'text.secondary' }}>Nothing needs you right now</Typography>
        </Stack>
      )}
    </Box>
  );
}

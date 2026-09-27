import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, Card, CardContent, Chip, Grid, IconButton, MenuItem, Skeleton, Stack, Table, TableBody,
  TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography, alpha, useTheme,
} from '@mui/material';
import {
  ResponsiveContainer, BarChart, Bar, LineChart, Line, AreaChart, Area, ComposedChart, PieChart, Pie, Cell, ScatterChart, Scatter,
  Treemap, XAxis, YAxis, ZAxis, CartesianGrid, Tooltip as RTooltip, ReferenceLine, LabelList,
} from 'recharts';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import BarChartRoundedIcon from '@mui/icons-material/BarChartRounded';
import ShowChartRoundedIcon from '@mui/icons-material/ShowChartRounded';
import StackedLineChartRoundedIcon from '@mui/icons-material/StackedLineChartRounded';
import AreaChartRoundedIcon from '@mui/icons-material/SsidChartRounded';
import DonutLargeRoundedIcon from '@mui/icons-material/DonutLargeRounded';
import PieChartRoundedIcon from '@mui/icons-material/PieChartRounded';
import StackedBarChartRoundedIcon from '@mui/icons-material/StackedBarChartRounded';
import DashboardRoundedIcon from '@mui/icons-material/DashboardRounded';
import WaterfallChartRoundedIcon from '@mui/icons-material/WaterfallChartRounded';
import AutoGraphRoundedIcon from '@mui/icons-material/AutoGraphRounded';
import BubbleChartRoundedIcon from '@mui/icons-material/BubbleChartRounded';
import GridOnRoundedIcon from '@mui/icons-material/GridOnRounded';
import CandlestickChartRoundedIcon from '@mui/icons-material/CandlestickChartRounded';
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded';
import TableRowsRoundedIcon from '@mui/icons-material/TableRowsRounded';
import CompareArrowsRoundedIcon from '@mui/icons-material/CompareArrowsRounded';
import LightbulbRoundedIcon from '@mui/icons-material/LightbulbRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import { useFleetPermissions } from '../utils/fleetPermissions.js';
import { BuilderChart, BuilderControls, CHART_KINDS, DEFAULT_CONFIG, builderRows, builderTitle, normalizeConfig } from './financials/ChartBuilder.jsx';
import { useApiData } from '../api/useApiData.js';
import { useAuth } from '../context/AuthContext.jsx';
import {
  correlationStrength, forecastLinear, linearRegression, mean, monthAfter, pctChange, pearson, summarize,
} from '../utils/financeStats.js';

/* ============================================================================
   Financials — the CFO's chart studio: revenue vs expenses, cost mix, profit
   waterfall, forecast, correlation, statistics and company comparison.
   ========================================================================== */

// Validated categorical palette (slots 1–8), stepped separately per mode.
const CATEGORICAL = {
  light: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#4a3aa7', '#e34948'],
  dark: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'],
};

const METRICS = {
  revenue: { name: 'Revenue', money: true },
  cost: { name: 'Operating cost', money: true },
  result: { name: 'Operating result', money: true },
  marginPercent: { name: 'Margin %', unit: '%' },
  trips: { name: 'Trips created', count: true },
  fuel: { name: 'Fuel', money: true },
  driverMileage: { name: 'Driver mileage', money: true },
  driverAllowances: { name: 'Allowances & bonuses', money: true },
  tripExpenses: { name: 'Trip expenses', money: true },
  companyFines: { name: 'Company fines', money: true },
  workshop: { name: 'Workshop & maintenance', money: true },
  amount: { name: 'Amount', money: true },
};
// Each measure keeps one colour everywhere on the page (index into CATEGORICAL).
// Cost-line order was chosen with the palette validator for pie/stack adjacency.
const MEASURE_SLOT = { revenue: 0, cost: 1, fuel: 3, driverMileage: 4, driverAllowances: 5, tripExpenses: 2, companyFines: 6, workshop: 7, trips: 6, marginPercent: 2, amount: 1 };
const CORRELATION_KEYS = ['revenue', 'cost', 'trips', 'fuel', 'driverMileage', 'tripExpenses', 'workshop', 'companyFines'];

const compact = (v) => {
  const n = Number(v || 0);
  const a = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (a >= 1e9) return `${sign}${(a / 1e9).toFixed(a >= 1e10 ? 1 : 2)}B`;
  if (a >= 1e6) return `${sign}${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e3) return `${sign}${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K`;
  return `${sign}${Math.round(a).toLocaleString()}`;
};
const full = (v) => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
const fmtMetric = (key, v, currency) => {
  const m = METRICS[key] || {};
  if (m.unit === '%') return `${Number(v || 0).toFixed(1)}%`;
  if (m.count) return full(v);
  return `${currency} ${full(v)}`;
};

const VIEWS = [
  { key: 'custom', name: 'Build your own', blurb: 'Pick what vs what', icon: TuneRoundedIcon },
  { key: 'revexp', name: 'Revenue vs expenses', blurb: 'Month by month', icon: CompareArrowsRoundedIcon },
  { key: 'mix', name: 'Cost mix', blurb: 'Where money goes', icon: DonutLargeRoundedIcon },
  { key: 'waterfall', name: 'Profit bridge', blurb: 'Revenue → result', icon: WaterfallChartRoundedIcon },
  { key: 'forecast', name: 'Forecast', blurb: 'Next months', icon: AutoGraphRoundedIcon },
  { key: 'correlation', name: 'Correlation', blurb: 'What moves together', icon: BubbleChartRoundedIcon },
  { key: 'stats', name: 'Statistics', blurb: 'Spread & averages', icon: CandlestickChartRoundedIcon },
  { key: 'companies', name: 'Companies', blurb: 'Compare the group', icon: ApartmentRoundedIcon, needsCompanies: true },
];

const CHART_TYPES = {
  revexp: [['bar', 'Bars', BarChartRoundedIcon], ['line', 'Lines', ShowChartRoundedIcon], ['area', 'Area', AreaChartRoundedIcon], ['composed', 'Bars + result', StackedLineChartRoundedIcon]],
  mix: [['donut', 'Donut', DonutLargeRoundedIcon], ['pie', 'Pie', PieChartRoundedIcon], ['stacked', 'Stacked by month', StackedBarChartRoundedIcon], ['treemap', 'Treemap', DashboardRoundedIcon]],
  correlation: [['scatter', 'Scatter', BubbleChartRoundedIcon], ['matrix', 'Matrix', GridOnRoundedIcon]],
  companies: [['bar', 'Bars', BarChartRoundedIcon], ['pie', 'Revenue share', PieChartRoundedIcon]],
};

function usePalette() {
  const t = useTheme();
  const dark = t.palette.mode === 'dark';
  const cat = CATEGORICAL[dark ? 'dark' : 'light'];
  return {
    t, dark, cat, revenue: cat[0], cost: cat[1], result: cat[2],
    grid: alpha(t.palette.text.primary, 0.07), muted: t.palette.text.secondary, ink: t.palette.text.primary,
    surface: t.palette.background.paper, neutral: alpha(t.palette.text.primary, 0.1),
    // Operating result is a derived total, drawn in ink rather than a series hue.
    colorFor: (key) => (key === 'result' ? t.palette.text.primary : cat[MEASURE_SLOT[key] ?? 0]),
  };
}

/* ------------------------------ shared pieces ------------------------------ */

function Surface({ children, sx }) {
  return <Card sx={{ height: '100%', borderRadius: 4, boxShadow: 'none', border: (t) => `1px solid ${alpha(t.palette.text.primary, 0.08)}`, ...sx }}>{children}</Card>;
}

function Legend({ items }) {
  return (
    <Stack direction="row" spacing={2} useFlexGap flexWrap="wrap" sx={{ mb: 1 }}>
      {items.map(([name, color, dashed]) => (
        <Stack key={name} direction="row" spacing={0.75} alignItems="center">
          <Box sx={dashed ? { width: 14, height: 0, borderTop: `2px dashed ${color}` } : { width: 10, height: 10, borderRadius: 0.75, bgcolor: color }} />
          <Typography variant="caption" color="text.secondary" fontWeight={600}>{name}</Typography>
        </Stack>
      ))}
    </Stack>
  );
}

function ChartTip({ active, payload, label, currency, hide = [] }) {
  if (!active || !payload?.length) return null;
  const rows = payload.filter((p) => p.value != null && !hide.includes(p.dataKey));
  if (!rows.length) return null;
  return (
    <Box sx={{ p: 1.5, borderRadius: 2.5, bgcolor: 'background.paper', boxShadow: 8, border: (t) => `1px solid ${alpha(t.palette.text.primary, 0.1)}`, minWidth: 180 }}>
      {label != null && <Typography variant="caption" fontWeight={800} sx={{ display: 'block', mb: 0.5 }}>{label}</Typography>}
      {rows.map((p) => (
        <Stack key={`${p.dataKey}-${p.name}`} direction="row" justifyContent="space-between" spacing={2} alignItems="center" sx={{ mt: 0.35 }}>
          <Stack direction="row" spacing={0.75} alignItems="center">
            <Box sx={{ width: 9, height: 9, borderRadius: 0.75, bgcolor: p.color || p.payload?.fill }} />
            <Typography variant="caption" color="text.secondary">{p.name}</Typography>
          </Stack>
          <Typography variant="caption" fontWeight={750}>{fmtMetric(p.payload?.metricKey || p.dataKey, p.value, currency)}</Typography>
        </Stack>
      ))}
    </Box>
  );
}

function Axes({ P, money = true, xKey = 'label' }) {
  return [
    <CartesianGrid key="g" vertical={false} stroke={P.grid} />,
    <XAxis key="x" dataKey={xKey} axisLine={false} tickLine={false} tick={{ fill: P.muted, fontSize: 12 }} interval="preserveStartEnd" minTickGap={12} />,
    <YAxis key="y" axisLine={false} tickLine={false} width={52} tick={{ fill: P.muted, fontSize: 12 }} tickFormatter={money ? compact : undefined} />,
  ];
}

function DataTable({ columns, rows }) {
  return (
    <Box sx={{ overflow: 'auto', maxHeight: 360 }}>
      <Table size="small" stickyHeader>
        <TableHead><TableRow>{columns.map((c) => <TableCell key={c.key} align={c.align || 'left'} sx={{ fontWeight: 800, bgcolor: 'background.paper' }}>{c.label}</TableCell>)}</TableRow></TableHead>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={r.key || r.label || i} hover>
              {columns.map((c) => <TableCell key={c.key} align={c.align || 'left'} sx={{ fontVariantNumeric: 'tabular-nums', ...(c.sx?.(r) || {}) }}>{c.render ? c.render(r) : r[c.key]}</TableCell>)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Box>
  );
}

function Delta({ value, goodWhenUp = true }) {
  if (value == null || !Number.isFinite(value)) return <Typography variant="caption" color="text.secondary">—</Typography>;
  const up = value > 0;
  const good = value === 0 ? null : up === goodWhenUp;
  const Icon = up ? ArrowUpwardRoundedIcon : ArrowDownwardRoundedIcon;
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', px: 0.6, borderRadius: 1.5, fontWeight: 800, fontSize: 12,
      color: good == null ? 'text.secondary' : good ? 'success.main' : 'error.main',
      bgcolor: (t) => (good == null ? alpha(t.palette.text.primary, 0.06) : alpha(good ? t.palette.success.main : t.palette.error.main, 0.1)) }}>
      {value !== 0 && <Icon sx={{ fontSize: 13, mr: 0.25 }} />}{Math.abs(value).toFixed(1)}%
    </Box>
  );
}

function Kpi({ label, value, sub, accent }) {
  return (
    <Surface sx={{ position: 'relative', overflow: 'hidden' }}>
      <Box sx={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, bgcolor: accent }} />
      <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
        <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ letterSpacing: 0.5, textTransform: 'uppercase' }}>{label}</Typography>
        <Typography sx={{ fontSize: 24, fontWeight: 850, mt: 0.5, lineHeight: 1.2, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
        <Box sx={{ mt: 0.75, minHeight: 20 }}>{sub}</Box>
      </CardContent>
    </Surface>
  );
}

/* --------------------------------- charts --------------------------------- */

function RevExpChart({ series, type, currency, P, ...dims }) {
  const common = { ...dims, data: series, margin: { top: 8, right: 8, left: 0, bottom: 0 } };
  const tip = <RTooltip cursor={{ fill: alpha(P.ink, 0.04) }} content={<ChartTip currency={currency} />} />;
  if (type === 'line') {
    return (
      <LineChart {...common}>{Axes({ P })}{tip}
        <Line type="monotone" dataKey="revenue" name="Revenue" stroke={P.revenue} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, fill: P.surface }} activeDot={{ r: 5 }} />
        <Line type="monotone" dataKey="cost" name="Operating cost" stroke={P.cost} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, fill: P.surface }} activeDot={{ r: 5 }} />
      </LineChart>
    );
  }
  if (type === 'area') {
    return (
      <AreaChart {...common}>
        <defs>
          {[['rev', P.revenue], ['cost', P.cost]].map(([id, c]) => (
            <linearGradient key={id} id={`fin-${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={c} stopOpacity={0.35} /><stop offset="100%" stopColor={c} stopOpacity={0.02} /></linearGradient>
          ))}
        </defs>
        {Axes({ P })}{tip}
        <Area type="monotone" dataKey="revenue" name="Revenue" stroke={P.revenue} strokeWidth={2} fill="url(#fin-rev)" />
        <Area type="monotone" dataKey="cost" name="Operating cost" stroke={P.cost} strokeWidth={2} fill="url(#fin-cost)" />
      </AreaChart>
    );
  }
  if (type === 'composed') {
    return (
      <ComposedChart {...common} barGap={2}>{Axes({ P })}{tip}
        <ReferenceLine y={0} stroke={alpha(P.ink, 0.25)} />
        <Bar dataKey="revenue" name="Revenue" fill={P.revenue} radius={[4, 4, 0, 0]} maxBarSize={24} />
        <Bar dataKey="cost" name="Operating cost" fill={P.cost} radius={[4, 4, 0, 0]} maxBarSize={24} />
        <Line type="monotone" dataKey="result" name="Operating result" stroke={P.ink} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, fill: P.surface }} />
      </ComposedChart>
    );
  }
  return (
    <BarChart {...common} barGap={2} barCategoryGap="24%">{Axes({ P })}{tip}
      <Bar dataKey="revenue" name="Revenue" fill={P.revenue} radius={[4, 4, 0, 0]} maxBarSize={28} />
      <Bar dataKey="cost" name="Operating cost" fill={P.cost} radius={[4, 4, 0, 0]} maxBarSize={28} />
    </BarChart>
  );
}

function TreemapCell(props) {
  const { x, y, width, height, name, fill, surface, share } = props;
  if (width <= 0 || height <= 0) return null;
  return (
    <g>
      <rect x={x} y={y} width={width} height={height} rx={6} fill={fill} stroke={surface} strokeWidth={2} />
      {width > 70 && height > 36 && (
        <>
          <text x={x + 10} y={y + 20} fill="#fff" fontSize={12} fontWeight={700}>{name}</text>
          <text x={x + 10} y={y + 36} fill="#fff" fontSize={12} opacity={0.9}>{share}%</text>
        </>
      )}
    </g>
  );
}

function MixChart({ series, costLines, type, currency, P, ...dims }) {
  const totals = costLines.map((c) => ({ key: c.key, name: c.name, metricKey: c.key, value: series.reduce((t, r) => t + Number(r[c.key] || 0), 0), fill: P.colorFor(c.key) }));
  const sum = totals.reduce((t, r) => t + r.value, 0);
  const slices = totals.filter((r) => r.value > 0).map((r) => ({ ...r, share: sum ? Math.round((r.value / sum) * 100) : 0 }));
  if (type === 'stacked') {
    return (
      <BarChart {...dims} data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="24%">{Axes({ P })}
        <RTooltip cursor={{ fill: alpha(P.ink, 0.04) }} content={<ChartTip currency={currency} />} />
        {costLines.map((c, i) => <Bar key={c.key} dataKey={c.key} name={c.name} stackId="mix" fill={P.colorFor(c.key)} stroke={P.surface} strokeWidth={1} maxBarSize={32}
          radius={i === costLines.length - 1 ? [4, 4, 0, 0] : 0} />)}
      </BarChart>
    );
  }
  if (type === 'treemap') {
    return <Treemap {...dims} data={slices} dataKey="value" nameKey="name" isAnimationActive={false} content={<TreemapCell surface={P.surface} />}>
      <RTooltip content={<ChartTip currency={currency} />} />
    </Treemap>;
  }
  return (
    <PieChart {...dims}>
      <RTooltip content={<ChartTip currency={currency} />} />
      <Pie data={slices} dataKey="value" nameKey="name" innerRadius={type === 'donut' ? '58%' : 0} outerRadius="85%" paddingAngle={type === 'donut' ? 2 : 0}
        stroke={P.surface} strokeWidth={2} label={({ share }) => (share >= 5 ? `${share}%` : '')} labelLine={false}>
        {slices.map((s) => <Cell key={s.key} fill={s.fill} />)}
      </Pie>
      {type === 'donut' && (
        <text x="50%" y="50%" textAnchor="middle" dominantBaseline="middle">
          <tspan x="50%" dy="-0.4em" fill={P.muted} fontSize={12}>Total cost</tspan>
          <tspan x="50%" dy="1.5em" fill={P.ink} fontSize={20} fontWeight={800}>{compact(sum)}</tspan>
        </text>
      )}
    </PieChart>
  );
}

function waterfallRows(series, costLines) {
  const revenue = series.reduce((t, r) => t + Number(r.revenue || 0), 0);
  let running = revenue;
  const rows = [{ label: 'Revenue', base: 0, value: revenue, kind: 'up', amount: revenue }];
  costLines.forEach((c) => {
    const v = series.reduce((t, r) => t + Number(r[c.key] || 0), 0);
    if (!v) return;
    const next = running - v;
    rows.push({ label: c.name, base: Math.min(running, next), value: v, kind: 'down', amount: -v });
    running = next;
  });
  rows.push({ label: 'Result', base: Math.min(0, running), value: Math.abs(running), kind: 'total', amount: running });
  return rows;
}

function WaterfallChart({ rows, currency, P, ...dims }) {
  const color = (k) => (k === 'up' ? P.revenue : k === 'down' ? P.cost : P.ink);
  return (
    <BarChart {...dims} data={rows} margin={{ top: 24, right: 8, left: 0, bottom: 0 }}>
      {Axes({ P })}
      <ReferenceLine y={0} stroke={alpha(P.ink, 0.25)} />
      <RTooltip cursor={{ fill: alpha(P.ink, 0.04) }} content={({ active, payload, label }) => (active && payload?.length ? (
        <Box sx={{ p: 1.25, borderRadius: 2, bgcolor: 'background.paper', boxShadow: 8 }}>
          <Typography variant="caption" fontWeight={800}>{label}</Typography>
          <Typography variant="body2" fontWeight={750}>{payload[0].payload.amount < 0 ? '−' : ''}{currency} {full(Math.abs(payload[0].payload.amount))}</Typography>
        </Box>
      ) : null)} />
      <Bar dataKey="base" stackId="w" fill="transparent" isAnimationActive={false} />
      <Bar dataKey="value" stackId="w" radius={[4, 4, 4, 4]} maxBarSize={56}>
        {rows.map((r) => <Cell key={r.label} fill={color(r.kind)} />)}
        <LabelList dataKey="amount" position="top" formatter={compact} style={{ fill: P.muted, fontSize: 11, fontWeight: 700 }} />
      </Bar>
    </BarChart>
  );
}

function forecastRows(series, metric, horizon) {
  const values = series.map((r) => Number(r[metric] || 0));
  const f = forecastLinear(values, horizon, { allowNegative: metric === 'result' });
  const last = series[series.length - 1];
  const rows = series.map((r, i) => ({ label: r.label, actual: Number(r[metric] || 0), ...(i === series.length - 1 ? { forecast: Number(r[metric] || 0), low: Number(r[metric] || 0), band: 0 } : {}) }));
  f.forEach((p) => rows.push({ label: monthAfter(last.key, p.step).label, forecast: p.value, low: p.low, band: p.high - p.low, high: p.high, isForecast: true }));
  return { rows, points: f };
}

function ForecastChart({ rows, metric, currency, P, color, ...dims }) {
  return (
    <ComposedChart {...dims} data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
      {Axes({ P, money: !METRICS[metric].count })}
      <RTooltip content={({ active, payload, label }) => {
        if (!active || !payload?.length) return null;
        const r = payload[0].payload;
        return (
          <Box sx={{ p: 1.5, borderRadius: 2.5, bgcolor: 'background.paper', boxShadow: 8, minWidth: 190 }}>
            <Typography variant="caption" fontWeight={800}>{label}{r.isForecast ? ' · forecast' : ''}</Typography>
            <Typography variant="body2" fontWeight={800}>{fmtMetric(metric, r.isForecast ? r.forecast : r.actual, currency)}</Typography>
            {r.isForecast && <Typography variant="caption" color="text.secondary">Likely range {fmtMetric(metric, r.low, currency)} – {fmtMetric(metric, r.high, currency)}</Typography>}
          </Box>
        );
      }} />
      {metric === 'result' && <ReferenceLine y={0} stroke={alpha(P.ink, 0.25)} />}
      <Area dataKey="low" stackId="band" stroke="none" fill="transparent" isAnimationActive={false} />
      <Area dataKey="band" stackId="band" stroke="none" fill={color} fillOpacity={0.16} isAnimationActive={false} />
      <Line type="monotone" dataKey="actual" name="Actual" stroke={color} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, fill: P.surface }} connectNulls={false} />
      <Line type="monotone" dataKey="forecast" name="Forecast" stroke={color} strokeWidth={2} strokeDasharray="6 4" dot={{ r: 4, strokeWidth: 2, fill: P.surface }} />
    </ComposedChart>
  );
}

function ScatterView({ series, x, y, currency, P, ...dims }) {
  const pts = series.map((r) => ({ x: Number(r[x] || 0), y: Number(r[y] || 0), label: r.label }));
  const reg = linearRegression(pts.map((p) => p.x), pts.map((p) => p.y));
  const xs = pts.map((p) => p.x);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const line = [{ x: minX, y: reg.intercept + reg.slope * minX }, { x: maxX, y: reg.intercept + reg.slope * maxX }];
  const fmt = (k) => (METRICS[k].money ? compact : METRICS[k].unit === '%' ? (v) => `${v}%` : (v) => full(v));
  return (
    <ScatterChart {...dims} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
      <CartesianGrid stroke={P.grid} />
      <XAxis type="number" dataKey="x" name={METRICS[x].name} axisLine={false} tickLine={false} tick={{ fill: P.muted, fontSize: 12 }} tickFormatter={fmt(x)} domain={['auto', 'auto']} />
      <YAxis type="number" dataKey="y" name={METRICS[y].name} axisLine={false} tickLine={false} width={52} tick={{ fill: P.muted, fontSize: 12 }} tickFormatter={fmt(y)} domain={['auto', 'auto']} />
      <ZAxis range={[90, 90]} />
      <RTooltip cursor={{ strokeDasharray: '3 3' }} content={({ active, payload }) => {
        const p = active && payload?.[0]?.payload;
        if (!p?.label) return null;
        return (
          <Box sx={{ p: 1.25, borderRadius: 2, bgcolor: 'background.paper', boxShadow: 8 }}>
            <Typography variant="caption" fontWeight={800}>{p.label}</Typography>
            <Typography variant="caption" sx={{ display: 'block' }}>{METRICS[x].name}: <b>{fmtMetric(x, p.x, currency)}</b></Typography>
            <Typography variant="caption" sx={{ display: 'block' }}>{METRICS[y].name}: <b>{fmtMetric(y, p.y, currency)}</b></Typography>
          </Box>
        );
      }} />
      <Scatter data={line} line={{ stroke: P.cost, strokeWidth: 2, strokeDasharray: '6 4' }} shape={() => null} legendType="none" isAnimationActive={false} />
      <Scatter data={pts} fill={P.revenue} stroke={P.surface} strokeWidth={2} />
    </ScatterChart>
  );
}

// Diverging scale: orange (−1) ↔ neutral (0) ↔ blue (+1).
function divergingColor(r, P) {
  if (r == null) return P.neutral;
  const c = r >= 0 ? P.revenue : P.cost;
  return alpha(c, 0.12 + Math.abs(r) * 0.78);
}

function CorrelationMatrix({ series, P, onPick }) {
  const keys = CORRELATION_KEYS.filter((k) => series.some((r) => Number(r[k] || 0) !== 0));
  if (keys.length < 2) return <Typography color="text.secondary" variant="body2" sx={{ py: 6, textAlign: 'center' }}>Not enough varied data to compare yet.</Typography>;
  const col = (k) => series.map((r) => Number(r[k] || 0));
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Box sx={{ display: 'grid', gridTemplateColumns: `120px repeat(${keys.length}, minmax(52px, 1fr))`, gap: '3px', minWidth: 120 + keys.length * 56 }}>
        <Box />
        {keys.map((k) => <Typography key={k} variant="caption" color="text.secondary" fontWeight={700} sx={{ textAlign: 'center', lineHeight: 1.2, alignSelf: 'end', pb: 0.5 }}>{METRICS[k].name}</Typography>)}
        {keys.map((row) => [
          <Typography key={`${row}-h`} variant="caption" color="text.secondary" fontWeight={700} sx={{ alignSelf: 'center', pr: 1 }}>{METRICS[row].name}</Typography>,
          ...keys.map((c) => {
            const r = row === c ? 1 : pearson(col(row), col(c));
            const strong = r != null && Math.abs(r) >= 0.55;
            const cell = (
              <ButtonBase key={`${row}-${c}`} disabled={row === c} onClick={() => onPick(c, row)}
                sx={{ height: 44, borderRadius: 1.5, bgcolor: divergingColor(r, P), color: strong ? '#fff' : 'text.primary', fontSize: 12, fontWeight: 750 }}>
                {r == null ? '—' : r.toFixed(2)}
              </ButtonBase>
            );
            return row === c ? cell : (
              <Tooltip key={`${row}-${c}`} title={`${METRICS[row].name} vs ${METRICS[c].name}: ${correlationStrength(r)} (r = ${r == null ? 'n/a' : r.toFixed(2)})`}>{cell}</Tooltip>
            );
          }),
        ])}
      </Box>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.5 }}>
        <Typography variant="caption" color="text.secondary">−1 opposite</Typography>
        <Box sx={{ flex: 1, maxWidth: 220, height: 8, borderRadius: 99, background: `linear-gradient(90deg, ${P.cost}, ${P.neutral}, ${P.revenue})` }} />
        <Typography variant="caption" color="text.secondary">+1 together</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>· click a cell to plot it</Typography>
      </Stack>
    </Box>
  );
}

// Box-and-whisker per metric on one shared money scale.
function BoxPlots({ series, keys, currency, P }) {
  const stats = keys.map((k) => ({ key: k, color: P.colorFor(k), ...summarize(series.map((r) => r[k])) }));
  const lo = Math.min(0, ...stats.map((s) => s.min));
  const hi = Math.max(1, ...stats.map((s) => s.max));
  const pos = (v) => `${((v - lo) / (hi - lo)) * 100}%`;
  return (
    <Stack spacing={2} sx={{ py: 1 }}>
      {stats.map((s) => (
        <Box key={s.key}>
          <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
            <Typography variant="body2" fontWeight={700}>{METRICS[s.key].name}</Typography>
            <Typography variant="caption" color="text.secondary">median <b>{compact(s.median)}</b> · avg {compact(s.mean)} · σ {compact(s.std)}</Typography>
          </Stack>
          <Tooltip title={`Min ${currency} ${full(s.min)} · Q1 ${full(s.q1)} · Median ${full(s.median)} · Q3 ${full(s.q3)} · Max ${full(s.max)}`}>
            <Box sx={{ position: 'relative', height: 22 }}>
              <Box sx={{ position: 'absolute', top: 10, height: 2, left: pos(s.min), width: `calc(${pos(s.max)} - ${pos(s.min)})`, bgcolor: alpha(s.color, 0.6) }} />
              <Box sx={{ position: 'absolute', top: 5, height: 12, width: 2, left: pos(s.min), bgcolor: s.color }} />
              <Box sx={{ position: 'absolute', top: 5, height: 12, width: 2, left: pos(s.max), bgcolor: s.color }} />
              <Box sx={{ position: 'absolute', top: 2, height: 18, left: pos(s.q1), width: `max(4px, calc(${pos(s.q3)} - ${pos(s.q1)}))`, borderRadius: 1, bgcolor: alpha(s.color, 0.28), border: `2px solid ${s.color}` }} />
              <Box sx={{ position: 'absolute', top: 0, height: 22, width: 3, borderRadius: 2, left: pos(s.median), bgcolor: P.ink }} />
            </Box>
          </Tooltip>
        </Box>
      ))}
      <Stack direction="row" justifyContent="space-between"><Typography variant="caption" color="text.secondary">{compact(lo)}</Typography><Typography variant="caption" color="text.secondary">{currency} {compact(hi)}</Typography></Stack>
    </Stack>
  );
}

function CompaniesChart({ rows, type, currency, P, ...dims }) {
  if (type === 'pie') {
    const sum = rows.reduce((t, r) => t + Math.max(0, r.revenue), 0);
    const slices = rows.filter((r) => r.revenue > 0).slice(0, 7).map((r, i) => ({ key: r.id, name: r.name, value: r.revenue, metricKey: 'revenue', fill: P.cat[i], share: sum ? Math.round((r.revenue / sum) * 100) : 0 }));
    return (
      <PieChart {...dims}>
        <RTooltip content={<ChartTip currency={currency} />} />
        <Pie data={slices} dataKey="value" nameKey="name" innerRadius="55%" outerRadius="85%" paddingAngle={2} stroke={P.surface} strokeWidth={2} label={({ share }) => (share >= 5 ? `${share}%` : '')} labelLine={false}>
          {slices.map((s) => <Cell key={s.key} fill={s.fill} />)}
        </Pie>
      </PieChart>
    );
  }
  return (
    <BarChart {...dims} data={rows} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }} barGap={2}>
      <CartesianGrid horizontal={false} stroke={P.grid} />
      <XAxis type="number" axisLine={false} tickLine={false} tick={{ fill: P.muted, fontSize: 12 }} tickFormatter={compact} />
      <YAxis type="category" dataKey="name" axisLine={false} tickLine={false} width={96} tick={{ fill: P.ink, fontSize: 12, fontWeight: 600 }} />
      <RTooltip cursor={{ fill: alpha(P.ink, 0.04) }} content={<ChartTip currency={currency} />} />
      <Bar dataKey="revenue" name="Revenue" fill={P.revenue} radius={[0, 4, 4, 0]} maxBarSize={16} />
      <Bar dataKey="cost" name="Operating cost" fill={P.cost} radius={[0, 4, 4, 0]} maxBarSize={16} />
    </BarChart>
  );
}

/* -------------------------------- insights -------------------------------- */

function buildInsights({ series, costLines, currency, totals, forecast }) {
  const out = [];
  const last = series[series.length - 1];
  const prev = series[series.length - 2];
  if (last && prev) {
    const d = pctChange(last.revenue, prev.revenue);
    if (d != null) out.push({ tone: d >= 0 ? 'success' : 'error', text: `Revenue ${d >= 0 ? 'rose' : 'fell'} ${Math.abs(d).toFixed(1)}% in ${last.month} compared with ${prev.month}.` });
  }
  out.push({ tone: totals.result >= 0 ? 'success' : 'error', text: `Over the period the fleet ${totals.result >= 0 ? 'made' : 'lost'} ${currency} ${compact(Math.abs(totals.result))} at a ${totals.margin.toFixed(1)}% operating margin.` });
  const top = costLines.map((c) => ({ ...c, v: series.reduce((t, r) => t + Number(r[c.key] || 0), 0) })).sort((a, b) => b.v - a.v)[0];
  if (top?.v && totals.cost) out.push({ tone: 'warning', text: `${top.name} is the largest cost at ${Math.round((top.v / totals.cost) * 100)}% of operating spend.` });
  const best = [...series].sort((a, b) => b.result - a.result)[0];
  if (best && series.length > 2) out.push({ tone: 'info', text: `${best.month} was the strongest month, with a result of ${currency} ${compact(best.result)}.` });
  const r = pearson(series.map((x) => x.trips), series.map((x) => x.revenue));
  if (r != null) out.push({ tone: 'info', text: `Trip volume and revenue show ${correlationStrength(r)} correlation (r = ${r.toFixed(2)}).` });
  if (forecast.revenue[0]) {
    const f = forecast.revenue[0];
    out.push({ tone: 'primary', text: `Next month's revenue is projected around ${currency} ${compact(f.value)} (likely ${compact(f.low)}–${compact(f.high)}), against cost near ${compact(forecast.cost[0]?.value)}.` });
  }
  return out;
}

/* ---------------------------------- page ---------------------------------- */

export default function Financials() {
  const P = usePalette();
  const { user } = useAuth();
  const [months, setMonths] = useState(12);
  const [view, setView] = useState('revexp');
  const [types, setTypes] = useState({ revexp: 'bar', mix: 'donut', correlation: 'scatter', companies: 'bar' });
  const [showTable, setShowTable] = useState(false);
  const [fMetric, setFMetric] = useState('revenue');
  const [horizon, setHorizon] = useState(3);
  const [xKey, setXKey] = useState('trips');
  const [yKey, setYKey] = useState('revenue');
  const [builder, setBuilder] = useState(DEFAULT_CONFIG);
  const { can: canFleet } = useFleetPermissions();
  const canExport = canFleet('fleet.financials.export');
  const { data, loading, refreshing, refresh, error } = useApiData('/dashboard/cfo/analytics', { params: { months } });

  const series = useMemo(() => data?.series || [], [data]);
  const costLines = data?.costLines || [];
  const currency = data?.currency || 'TZS';
  const companies = data?.companies || [];
  const hasData = series.some((r) => r.revenue || r.cost);

  const totals = useMemo(() => {
    const revenue = series.reduce((t, r) => t + r.revenue, 0);
    const cost = series.reduce((t, r) => t + r.cost, 0);
    return { revenue, cost, result: revenue - cost, margin: revenue ? ((revenue - cost) / revenue) * 100 : 0, avgRevenue: mean(series.map((r) => r.revenue)) };
  }, [series]);
  const forecast = useMemo(() => ({
    revenue: forecastLinear(series.map((r) => r.revenue), 3),
    cost: forecastLinear(series.map((r) => r.cost), 3),
  }), [series]);
  const insights = useMemo(() => (hasData ? buildInsights({ series, costLines, currency, totals, forecast }) : []), [hasData, series, costLines, currency, totals, forecast]);
  const last = series[series.length - 1];
  const prev = series[series.length - 2];
  const visibleViews = VIEWS.filter((v) => !v.needsCompanies || companies.length > 1);
  const activeView = visibleViews.some((v) => v.key === view) ? view : 'revexp';
  const builderCfg = normalizeConfig(builder, { hasCompanies: companies.length > 1, metrics: METRICS });
  const type = types[activeView];
  const fColor = P.colorFor(fMetric);
  const fc = useMemo(() => (series.length >= 3 ? forecastRows(series, fMetric, horizon) : { rows: [], points: [] }), [series, fMetric, horizon]);
  const wfRows = useMemo(() => waterfallRows(series, costLines), [series, costLines]);

  const downloadCsv = () => {
    const cols = ['key', 'revenue', 'cost', 'result', 'marginPercent', 'trips', ...costLines.map((c) => c.key)];
    const csv = [cols.join(','), ...series.map((r) => cols.map((c) => r[c] ?? '').join(','))].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `financials-${months}m.csv` });
    a.click();
    URL.revokeObjectURL(url);
  };

  const monthCols = (keys) => [{ key: 'label', label: 'Month' }, ...keys.map((k) => ({ key: k, label: METRICS[k]?.name || k, align: 'right', render: (r) => (METRICS[k]?.count ? full(r[k]) : METRICS[k]?.unit === '%' ? `${Number(r[k] || 0).toFixed(1)}%` : full(r[k])) }))];

  const canvas = (() => {
    if (activeView === 'custom') {
      const rows = builderRows(builderCfg, { series, companies, costLines, months });
      const kind = CHART_KINDS.find((k) => k.key === builderCfg.type);
      const measures = builderCfg.type === 'scatter' ? [builderCfg.x, builderCfg.y] : builderCfg.measures;
      const byCategory = builderCfg.groupBy === 'category';
      const sliceLegend = byCategory ? rows.map((r) => [r.label, P.colorFor(r.key)]) : rows.slice(0, 7).map((r, i) => [r.label, P.cat[i]]);
      return {
        title: builderTitle(builderCfg, METRICS),
        subtitle: `${kind.name}${builderCfg.groupBy !== 'month' && builderCfg.type !== 'scatter' ? ` · ${builderCfg.agg === 'avg' ? 'monthly average' : `${months}-month total`}` : ` · last ${months} months`}`,
        configBar: <BuilderControls cfg={builderCfg} setCfg={setBuilder} metrics={METRICS} hasCompanies={companies.length > 1} correlationKeys={[...CORRELATION_KEYS, 'result', 'marginPercent']} />,
        legend: builderCfg.type === 'scatter' ? [['Month', P.revenue], ['Trend line', P.cost, true]]
          : (kind.single || (byCategory && builderCfg.type !== 'radar')) ? sliceLegend
            : measures.map((m) => [METRICS[m].name, P.colorFor(m)]),
        chart: <BuilderChart cfg={builderCfg} rows={rows} metrics={METRICS} colorFor={P.colorFor} P={P} compact={compact} Tip={ChartTip} currency={currency} ScatterView={ScatterView} series={series} />,
        table: <DataTable columns={[{ key: 'label', label: byCategory ? 'Category' : builderCfg.groupBy === 'company' ? 'Company' : 'Month' },
          ...measures.map((k) => ({ key: k, label: METRICS[k].name, align: 'right', render: (r) => (METRICS[k].unit === '%' ? `${Number(r[k] || 0).toFixed(1)}%` : full(r[k])) }))]}
          rows={builderCfg.type === 'scatter' ? series : rows} />,
      };
    }
    if (activeView === 'revexp') {
      return {
        title: 'Revenue vs expenses', subtitle: `Trip billing against direct operating cost · ${currency}`,
        legend: [['Revenue', P.revenue], ['Operating cost', P.cost], ...(type === 'composed' ? [['Operating result', P.ink]] : [])],
        chart: <RevExpChart series={series} type={type} currency={currency} P={P} />,
        table: <DataTable columns={monthCols(['revenue', 'cost', 'result', 'marginPercent'])} rows={series} />,
      };
    }
    if (activeView === 'mix') {
      return {
        title: 'Cost mix', subtitle: `${months}-month operating cost by category · ${currency}`,
        legend: costLines.map((c) => [c.name, P.colorFor(c.key)]),
        chart: <MixChart series={series} costLines={costLines} type={type} currency={currency} P={P} />,
        table: <DataTable columns={monthCols(costLines.map((c) => c.key))} rows={series} />,
      };
    }
    if (activeView === 'waterfall') {
      return {
        title: 'Profit bridge', subtitle: `How ${months} months of revenue turn into the operating result · ${currency}`,
        legend: [['Revenue', P.revenue], ['Cost', P.cost], ['Result', P.ink]],
        chart: <WaterfallChart rows={wfRows} currency={currency} P={P} />,
        table: <DataTable columns={[{ key: 'label', label: 'Step' }, { key: 'amount', label: `Amount (${currency})`, align: 'right', render: (r) => full(r.amount) }]} rows={wfRows} />,
      };
    }
    if (activeView === 'forecast') {
      return {
        title: `${METRICS[fMetric].name} forecast`, subtitle: `Linear trend over ${months} months · shaded band is the likely (≈80%) range`,
        legend: [['Actual', fColor], ['Forecast', fColor, true], ['Likely range', alpha(fColor, 0.25)]],
        controls: (
          <Stack direction="row" spacing={1}>
            <TextField select size="small" value={fMetric} onChange={(e) => setFMetric(e.target.value)} sx={{ minWidth: 160 }} inputProps={{ 'aria-label': 'Forecast metric' }}>
              {['revenue', 'cost', 'result', 'trips'].map((k) => <MenuItem key={k} value={k}>{METRICS[k].name}</MenuItem>)}
            </TextField>
            <ToggleButtonGroup size="small" exclusive value={horizon} onChange={(_, v) => v && setHorizon(v)}>
              <ToggleButton value={3}>3 mo</ToggleButton><ToggleButton value={6}>6 mo</ToggleButton>
            </ToggleButtonGroup>
          </Stack>
        ),
        chart: series.length >= 3 ? <ForecastChart rows={fc.rows} metric={fMetric} currency={currency} P={P} color={fColor} /> : null,
        table: <DataTable columns={[{ key: 'label', label: 'Month' }, { key: 'value', label: 'Forecast', align: 'right', render: (r) => fmtMetric(fMetric, r.value, currency) }, { key: 'low', label: 'Low', align: 'right', render: (r) => fmtMetric(fMetric, r.low, currency) }, { key: 'high', label: 'High', align: 'right', render: (r) => fmtMetric(fMetric, r.high, currency) }]}
          rows={fc.points.map((p) => ({ ...p, label: monthAfter(last?.key, p.step).label }))} />,
      };
    }
    if (activeView === 'correlation') {
      const r = pearson(series.map((s) => s[xKey]), series.map((s) => s[yKey]));
      return {
        title: type === 'matrix' ? 'Correlation matrix' : `${METRICS[yKey].name} vs ${METRICS[xKey].name}`,
        subtitle: type === 'matrix' ? 'Pearson r between monthly figures — how strongly two lines move together' : `Each dot is a month · ${correlationStrength(r)} correlation${r != null ? ` (r = ${r.toFixed(2)})` : ''}`,
        legend: type === 'matrix' ? null : [['Month', P.revenue], ['Trend line', P.cost, true]],
        controls: type === 'scatter' && (
          <Stack direction="row" spacing={1}>
            {[[xKey, setXKey, 'X axis'], [yKey, setYKey, 'Y axis']].map(([val, set, label]) => (
              <TextField key={label} select size="small" label={label} value={val} onChange={(e) => set(e.target.value)} sx={{ minWidth: 150 }}>
                {[...CORRELATION_KEYS, 'result', 'marginPercent'].map((k) => <MenuItem key={k} value={k}>{METRICS[k].name}</MenuItem>)}
              </TextField>
            ))}
          </Stack>
        ),
        chart: type === 'matrix' ? null : <ScatterView series={series} x={xKey} y={yKey} currency={currency} P={P} />,
        custom: type === 'matrix' ? <CorrelationMatrix series={series} P={P} onPick={(x, y) => { setXKey(x); setYKey(y); setTypes((t) => ({ ...t, correlation: 'scatter' })); }} /> : null,
        table: <DataTable columns={monthCols([xKey, yKey])} rows={series} />,
      };
    }
    if (activeView === 'stats') {
      const keys = ['revenue', 'cost', ...costLines.map((c) => c.key).filter((k) => series.some((r) => r[k]))];
      return {
        title: 'Monthly spread', subtitle: 'Box = middle 50% of months · bar = median · whiskers = lowest to highest month',
        custom: <BoxPlots series={series} keys={keys} currency={currency} P={P} />,
        table: <DataTable columns={[{ key: 'name', label: 'Metric' }, ...['mean', 'median', 'std', 'min', 'max'].map((k) => ({ key: k, label: k === 'std' ? 'Std dev' : k[0].toUpperCase() + k.slice(1), align: 'right', render: (r) => full(r[k]) }))]}
          rows={keys.map((k) => ({ key: k, name: METRICS[k].name, ...summarize(series.map((r) => r[k])) }))} />,
      };
    }
    return {
      title: 'Company comparison', subtitle: `${months}-month revenue and cost by company · ${currency}`,
      legend: type === 'pie' ? companies.slice(0, 7).map((c, i) => [c.name, P.cat[i]]) : [['Revenue', P.revenue], ['Operating cost', P.cost]],
      chart: <CompaniesChart rows={companies} type={type} currency={currency} P={P} />,
      table: <DataTable columns={[{ key: 'name', label: 'Company' }, { key: 'revenue', label: 'Revenue', align: 'right', render: (r) => full(r.revenue) }, { key: 'cost', label: 'Cost', align: 'right', render: (r) => full(r.cost) }, { key: 'result', label: 'Result', align: 'right', render: (r) => full(r.result), sx: (r) => ({ color: r.result >= 0 ? 'success.main' : 'error.main', fontWeight: 700 }) }, { key: 'marginPercent', label: 'Margin', align: 'right', render: (r) => `${r.marginPercent}%` }]} rows={companies} />,
    };
  })();

  return (
    <Box>
      {/* Hero */}
      <Card sx={{ mb: 2.5, border: 0, borderRadius: 5, color: 'primary.contrastText', position: 'relative', overflow: 'hidden',
        background: (t) => `linear-gradient(120deg, ${t.palette.primary.dark} 0%, ${t.palette.primary.main} 58%, ${t.palette.secondary.main} 140%)` }}>
        <Box sx={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: 'radial-gradient(560px 200px at 90% -20%, rgba(255,255,255,.25), transparent 65%), radial-gradient(380px 160px at 20% 140%, rgba(255,255,255,.12), transparent 60%)' }} />
        <AutoGraphRoundedIcon sx={{ position: 'absolute', right: 28, bottom: -20, fontSize: 160, opacity: 0.08, pointerEvents: 'none' }} />
        <CardContent sx={{ p: { xs: 2.5, md: 3.25 }, position: 'relative' }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ md: 'center' }}>
            <Box>
              <Stack direction="row" spacing={1} sx={{ mb: 0.75 }} useFlexGap flexWrap="wrap">
                {data?.scope && <Chip size="small" icon={<ApartmentRoundedIcon sx={{ color: 'inherit !important' }} />} label={data.scope.label} sx={{ bgcolor: 'rgba(255,255,255,.16)', color: 'inherit', fontWeight: 700 }} />}
                <Chip size="small" label={`Last ${months} months`} sx={{ bgcolor: 'rgba(255,255,255,.12)', color: 'inherit', fontWeight: 600 }} />
              </Stack>
              <Typography component="h1" fontWeight={850} sx={{ fontSize: { xs: 26, md: 32 }, letterSpacing: -0.5 }}>Financials</Typography>
              <Typography variant="body2" sx={{ opacity: 0.88, mt: 0.25 }}>Revenue, costs and what comes next{user?.firstName ? `, ${user.firstName}` : ''}. Pick a view and a chart style below.</Typography>
            </Box>
            <Stack direction="row" spacing={1} alignItems="center">
              <ToggleButtonGroup size="small" exclusive value={months} onChange={(_, v) => v && setMonths(v)} aria-label="Period"
                sx={{ bgcolor: 'rgba(255,255,255,.14)', borderRadius: 2.5, '& .MuiToggleButton-root': { color: 'inherit', border: 0, px: 1.5, fontWeight: 700, '&.Mui-selected': { bgcolor: 'rgba(255,255,255,.95)', color: 'primary.main' } } }}>
                {[6, 12, 24].map((m) => <ToggleButton key={m} value={m}>{m}M</ToggleButton>)}
              </ToggleButtonGroup>
              {canExport && <Tooltip title="Download CSV"><span><IconButton disabled={!hasData} onClick={downloadCsv} sx={{ color: 'inherit', bgcolor: 'rgba(255,255,255,.14)' }}><DownloadRoundedIcon /></IconButton></span></Tooltip>}
              <Tooltip title={data?.generatedAt ? `Updated ${new Date(data.generatedAt).toLocaleTimeString()}` : 'Refresh'}><span>
                <IconButton disabled={refreshing} onClick={() => refresh({ fresh: 1 })} sx={{ color: 'inherit', bgcolor: 'rgba(255,255,255,.14)' }}>
                  <RefreshRoundedIcon sx={{ animation: refreshing ? 'fin-spin 1s linear infinite' : 'none', '@keyframes fin-spin': { to: { transform: 'rotate(360deg)' } } }} />
                </IconButton>
              </span></Tooltip>
            </Stack>
          </Stack>
        </CardContent>
      </Card>

      {error && !data && <Alert severity="error" sx={{ mb: 2, borderRadius: 3 }} action={<Button onClick={() => refresh()}>Retry</Button>}>{error}</Alert>}

      {/* KPI summary */}
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        {[
          { label: 'Revenue', value: `${currency} ${compact(totals.revenue)}`, accent: P.revenue, sub: <Stack direction="row" spacing={0.75} alignItems="center"><Delta value={last && prev ? pctChange(last.revenue, prev.revenue) : null} /><Typography variant="caption" color="text.secondary">last month</Typography></Stack> },
          { label: 'Operating cost', value: `${currency} ${compact(totals.cost)}`, accent: P.cost, sub: <Stack direction="row" spacing={0.75} alignItems="center"><Delta value={last && prev ? pctChange(last.cost, prev.cost) : null} goodWhenUp={false} /><Typography variant="caption" color="text.secondary">last month</Typography></Stack> },
          { label: 'Operating result', value: `${currency} ${compact(totals.result)}`, accent: totals.result >= 0 ? P.t.palette.success.main : P.t.palette.error.main, sub: <Chip size="small" label={`${totals.margin.toFixed(1)}% margin · ${totals.result >= 0 ? 'profit' : 'loss'}`} color={totals.result >= 0 ? 'success' : 'error'} variant="outlined" sx={{ height: 22, fontWeight: 700 }} /> },
          { label: 'Avg per month', value: `${currency} ${compact(totals.avgRevenue)}`, accent: P.cat[6], sub: <Typography variant="caption" color="text.secondary">revenue · {series.reduce((t, r) => t + r.trips, 0).toLocaleString()} trips</Typography> },
          { label: 'Next month (forecast)', value: forecast.revenue[0] ? `${currency} ${compact(forecast.revenue[0].value)}` : '—', accent: P.cat[2], sub: forecast.revenue[0] ? <Typography variant="caption" color="text.secondary">revenue · range {compact(forecast.revenue[0].low)}–{compact(forecast.revenue[0].high)}</Typography> : <Typography variant="caption" color="text.secondary">needs 3+ months</Typography> },
        ].map((k) => (
          <Grid item xs={12} sm={6} md={4} lg key={k.label}>
            {loading ? <Skeleton variant="rounded" height={112} sx={{ borderRadius: 4 }} /> : <Kpi {...k} />}
          </Grid>
        ))}
      </Grid>

      {/* View picker */}
      <Box sx={{ display: 'grid', gridAutoFlow: 'column', gridAutoColumns: { xs: '46%', sm: '30%', md: 'minmax(150px, 1fr)' }, gap: 1.5, overflowX: 'auto', pb: 0.5, mb: 2.5, scrollSnapType: 'x mandatory' }}>
        {visibleViews.map((v) => {
          const on = v.key === activeView;
          const Icon = v.icon;
          return (
            <ButtonBase key={v.key} onClick={() => { setView(v.key); setShowTable(false); }} aria-pressed={on}
              sx={{ scrollSnapAlign: 'start', justifyContent: 'flex-start', textAlign: 'left', p: 1.5, borderRadius: 3.5, transition: 'all .15s',
                border: (t) => `1.5px solid ${on ? t.palette.primary.main : alpha(t.palette.text.primary, 0.08)}`,
                bgcolor: (t) => (on ? alpha(t.palette.primary.main, 0.08) : t.palette.background.paper),
                '&:hover': { borderColor: 'primary.main', transform: 'translateY(-1px)' } }}>
              <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
                <Box sx={{ width: 36, height: 36, borderRadius: 2.5, flexShrink: 0, display: 'grid', placeItems: 'center',
                  color: on ? 'primary.contrastText' : 'primary.main', bgcolor: (t) => (on ? t.palette.primary.main : alpha(t.palette.primary.main, 0.1)) }}>
                  <Icon fontSize="small" />
                </Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={800} noWrap>{v.name}</Typography>
                  <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{v.blurb}</Typography>
                </Box>
              </Stack>
            </ButtonBase>
          );
        })}
      </Box>

      <Grid container spacing={2.5}>
        {/* Canvas */}
        <Grid item xs={12} lg={8}>
          <Surface>
            <CardContent sx={{ p: { xs: 2, md: 2.5 }, '&:last-child': { pb: 2.5 } }}>
              <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ md: 'flex-start' }} sx={{ mb: 1.5 }}>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="subtitle1" fontWeight={850}>{canvas.title}</Typography>
                  <Typography variant="caption" color="text.secondary">{canvas.subtitle}</Typography>
                </Box>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  {!showTable && canvas.controls}
                  {CHART_TYPES[activeView] && !showTable && (
                    <ToggleButtonGroup size="small" exclusive value={type} onChange={(_, v) => v && setTypes((t) => ({ ...t, [activeView]: v }))} aria-label="Chart type">
                      {CHART_TYPES[activeView].map(([key, label, Icon]) => <Tooltip key={key} title={label}><ToggleButton value={key} aria-label={label}><Icon fontSize="small" /></ToggleButton></Tooltip>)}
                    </ToggleButtonGroup>
                  )}
                  <Tooltip title={showTable ? 'Show chart' : 'Show table'}>
                    <ToggleButton size="small" value="table" selected={showTable} onChange={() => setShowTable((s) => !s)} aria-label="Toggle table view"><TableRowsRoundedIcon fontSize="small" /></ToggleButton>
                  </Tooltip>
                </Stack>
              </Stack>
              {canvas.configBar}
              {loading ? <Skeleton variant="rounded" height={340} sx={{ borderRadius: 3 }} /> : !hasData ? (
                <Stack alignItems="center" justifyContent="center" spacing={1} sx={{ height: 340, textAlign: 'center' }}>
                  <AutoGraphRoundedIcon sx={{ fontSize: 56, color: 'primary.main', opacity: 0.4 }} />
                  <Typography fontWeight={800}>No revenue or cost recorded in this period yet</Typography>
                  <Typography variant="body2" color="text.secondary">Charts fill in as trip billing, fuel, expenses and workshop costs are captured.</Typography>
                </Stack>
              ) : showTable ? canvas.table : (
                <>
                  {canvas.legend && <Legend items={canvas.legend} />}
                  {canvas.custom || (canvas.chart ? <Box sx={{ height: 340 }}><ResponsiveContainer width="100%" height="100%">{canvas.chart}</ResponsiveContainer></Box>
                    : <Typography variant="body2" color="text.secondary" sx={{ py: 8, textAlign: 'center' }}>At least 3 months of data are needed for this view.</Typography>)}
                </>
              )}
            </CardContent>
          </Surface>
        </Grid>

        {/* Summary */}
        <Grid item xs={12} lg={4}>
          <Surface sx={{ background: (t) => `linear-gradient(160deg, ${alpha(t.palette.primary.main, 0.06)}, transparent 55%)` }}>
            <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
                <Box sx={{ width: 32, height: 32, borderRadius: 2, display: 'grid', placeItems: 'center', color: 'primary.contrastText', bgcolor: 'primary.main' }}><LightbulbRoundedIcon fontSize="small" /></Box>
                <Box>
                  <Typography variant="subtitle1" fontWeight={850} sx={{ lineHeight: 1.2 }}>Summary</Typography>
                  <Typography variant="caption" color="text.secondary">What the numbers are saying</Typography>
                </Box>
              </Stack>
              {loading ? <Stack spacing={1}>{[1, 2, 3, 4].map((i) => <Skeleton key={i} height={40} />)}</Stack> : !insights.length ? (
                <Typography variant="body2" color="text.secondary">Insights appear once revenue or cost is recorded.</Typography>
              ) : (
                <Stack spacing={1.25}>
                  {insights.map((i) => (
                    <Stack key={i.text} direction="row" spacing={1.25} alignItems="flex-start">
                      <Box sx={{ mt: 0.75, width: 8, height: 8, borderRadius: 99, flexShrink: 0, bgcolor: `${i.tone}.main` }} />
                      <Typography variant="body2" sx={{ lineHeight: 1.55 }}>{i.text}</Typography>
                    </Stack>
                  ))}
                </Stack>
              )}
              {forecast.revenue.length > 0 && hasData && (
                <Box sx={{ mt: 2.5, p: 1.75, borderRadius: 3, bgcolor: (t) => alpha(t.palette.text.primary, 0.035) }}>
                  <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ letterSpacing: 0.5, textTransform: 'uppercase' }}>Next 3 months</Typography>
                  <Table size="small" sx={{ mt: 0.5, '& td, & th': { border: 0, px: 0.5, py: 0.4 } }}>
                    <TableHead><TableRow><TableCell /><TableCell align="right" sx={{ color: 'text.secondary', fontSize: 12 }}>Revenue</TableCell><TableCell align="right" sx={{ color: 'text.secondary', fontSize: 12 }}>Cost</TableCell><TableCell align="right" sx={{ color: 'text.secondary', fontSize: 12 }}>Result</TableCell></TableRow></TableHead>
                    <TableBody>
                      {forecast.revenue.map((f, i) => {
                        const c = forecast.cost[i]?.value || 0;
                        const res = f.value - c;
                        return (
                          <TableRow key={f.step}>
                            <TableCell sx={{ fontWeight: 700, fontSize: 13 }}>{monthAfter(last?.key, f.step).label}</TableCell>
                            <TableCell align="right" sx={{ fontSize: 13 }}>{compact(f.value)}</TableCell>
                            <TableCell align="right" sx={{ fontSize: 13 }}>{compact(c)}</TableCell>
                            <TableCell align="right" sx={{ fontSize: 13, fontWeight: 800, color: res >= 0 ? 'success.main' : 'error.main' }}>{compact(res)}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                  <Typography variant="caption" color="text.secondary">Straight-line trend projection; treat as a planning guide, not a budget.</Typography>
                </Box>
              )}
            </CardContent>
          </Surface>
        </Grid>
      </Grid>

      {data?.note && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>{data.note}</Typography>}
    </Box>
  );
}

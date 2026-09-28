import { useState } from 'react';
import {
  Box, Button, Checkbox, Chip, IconButton, ListItemIcon, ListItemText, MenuItem, Stack, TextField, Tooltip, Typography, alpha,
} from '@mui/material';
import {
  BarChart, Bar, LineChart, Line, AreaChart, Area, PieChart, Pie, Cell, RadarChart, Radar, PolarGrid, PolarAngleAxis, PolarRadiusAxis,
  XAxis, YAxis, CartesianGrid, Tooltip as RTooltip, ReferenceLine,
} from 'recharts';
import BarChartRoundedIcon from '@mui/icons-material/BarChartRounded';
import StackedBarChartRoundedIcon from '@mui/icons-material/StackedBarChartRounded';
import AlignHorizontalLeftRoundedIcon from '@mui/icons-material/AlignHorizontalLeftRounded';
import ShowChartRoundedIcon from '@mui/icons-material/ShowChartRounded';
import SsidChartRoundedIcon from '@mui/icons-material/SsidChartRounded';
import PieChartRoundedIcon from '@mui/icons-material/PieChartRounded';
import DonutLargeRoundedIcon from '@mui/icons-material/DonutLargeRounded';
import RadarRoundedIcon from '@mui/icons-material/RadarRounded';
import BubbleChartRoundedIcon from '@mui/icons-material/BubbleChartRounded';
import BookmarkAddRoundedIcon from '@mui/icons-material/BookmarkAddRounded';
import BookmarkRoundedIcon from '@mui/icons-material/BookmarkRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';

/*
 * "Build your own" chart: the CFO picks the chart type, what to compare by and
 * which measures to plot. Rules that keep every result readable:
 *   - one axis per chart, so all measures must share a unit;
 *   - pie/donut show one measure (parts of a whole);
 *   - at most four measures, each with a fixed colour that never changes.
 */

export const CHART_KINDS = [
  { key: 'bar', name: 'Bar', icon: BarChartRoundedIcon, groups: ['month', 'company', 'category'] },
  { key: 'stacked', name: 'Stacked bar', icon: StackedBarChartRoundedIcon, groups: ['month', 'company'] },
  { key: 'horizontal', name: 'Horizontal bar', icon: AlignHorizontalLeftRoundedIcon, groups: ['month', 'company', 'category'] },
  { key: 'line', name: 'Line', icon: ShowChartRoundedIcon, groups: ['month'] },
  { key: 'area', name: 'Area', icon: SsidChartRoundedIcon, groups: ['month'] },
  { key: 'pie', name: 'Pie', icon: PieChartRoundedIcon, groups: ['company', 'category'], single: true },
  { key: 'donut', name: 'Donut', icon: DonutLargeRoundedIcon, groups: ['company', 'category'], single: true },
  { key: 'radar', name: 'Radar', icon: RadarRoundedIcon, groups: ['month', 'company', 'category'] },
  { key: 'scatter', name: 'Scatter (X vs Y)', icon: BubbleChartRoundedIcon, groups: ['month'], xy: true },
];

const GROUPS = [
  { key: 'month', name: 'Month' },
  { key: 'company', name: 'Company', needsCompanies: true },
  { key: 'category', name: 'Cost category' },
];

// Measures available for each grouping. Company totals come from the period
// snapshot, so only the headline figures exist per company.
const GROUP_MEASURES = {
  month: ['revenue', 'cost', 'result', 'marginPercent', 'trips', 'fuel', 'driverMileage', 'driverAllowances', 'tripExpenses', 'companyFines', 'workshop'],
  company: ['revenue', 'cost', 'result', 'marginPercent'],
  category: ['amount'],
};
const MAX_MEASURES = 4;
const STORAGE_KEY = 'fleetops.financials.savedCharts.v1';

export const DEFAULT_CONFIG = { type: 'bar', groupBy: 'month', measures: ['revenue', 'cost'], agg: 'sum', x: 'trips', y: 'revenue' };

const unitOf = (metrics, key) => (metrics[key]?.unit === '%' ? 'percent' : metrics[key]?.count ? 'count' : 'money');

function readSaved() {
  try { return JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '[]').filter((s) => s && s.name && s.config); } catch { return []; }
}
function writeSaved(list) {
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list)); } catch { /* storage unavailable: presets last for this visit */ }
}

/** Keep a config valid after any single change (type, grouping or measures). */
export function normalizeConfig(cfg, { hasCompanies, metrics }) {
  const kind = CHART_KINDS.find((k) => k.key === cfg.type) || CHART_KINDS[0];
  const groups = kind.groups.filter((g) => g !== 'company' || hasCompanies);
  const groupBy = kind.xy ? 'month' : groups.includes(cfg.groupBy) ? cfg.groupBy : groups[0] || 'month';
  const allowed = GROUP_MEASURES[groupBy];
  let measures = (cfg.measures || []).filter((m) => allowed.includes(m));
  if (!measures.length) measures = [allowed[0]];
  const unit = unitOf(metrics, measures[0]);
  measures = measures.filter((m) => unitOf(metrics, m) === unit).slice(0, kind.single ? 1 : MAX_MEASURES);
  return { ...cfg, type: kind.key, groupBy, measures };
}

export function builderRows(cfg, { series, companies, costLines, months }) {
  const divide = (v) => (cfg.agg === 'avg' ? v / Math.max(1, months) : v);
  if (cfg.groupBy === 'company') {
    return companies.map((c) => ({ key: c.id, label: c.name, revenue: divide(c.revenue), cost: divide(c.cost), result: divide(c.result), marginPercent: c.marginPercent }));
  }
  if (cfg.groupBy === 'category') {
    return costLines.map((c) => ({ key: c.key, label: c.name, amount: divide(series.reduce((t, r) => t + Number(r[c.key] || 0), 0)) }));
  }
  return series.map((r) => ({ ...r, label: r.label }));
}

export function builderTitle(cfg, metrics) {
  if (cfg.type === 'scatter') return `${metrics[cfg.y].name} vs ${metrics[cfg.x].name}`;
  const what = cfg.groupBy === 'category' ? 'Operating cost' : cfg.measures.map((m) => metrics[m].name).join(' vs ');
  const by = GROUPS.find((g) => g.key === cfg.groupBy)?.name.toLowerCase();
  return `${what} by ${by}`;
}

/* --------------------------------- chart --------------------------------- */

export function BuilderChart({ cfg, rows, metrics, colorFor, P, compact, Tip, currency, ScatterView, series, ...dims }) {
  const byCategory = cfg.groupBy === 'category';
  const ms = cfg.measures;
  const money = unitOf(metrics, ms[0]) === 'money';
  const tickFmt = money ? compact : metrics[ms[0]]?.unit === '%' ? (v) => `${v}%` : undefined;
  const tip = <RTooltip cursor={{ fill: alpha(P.ink, 0.04) }} content={<Tip currency={currency} />} />;
  const cellColor = (row, i) => (byCategory ? colorFor(row.key) : P.cat[i % P.cat.length]);
  const grid = <CartesianGrid vertical={false} stroke={P.grid} />;
  const xAxis = <XAxis key="x" dataKey="label" axisLine={false} tickLine={false} tick={{ fill: P.muted, fontSize: P.t.typography.pxToRem(12) }} interval="preserveStartEnd" minTickGap={10} />;
  const yAxis = <YAxis key="y" axisLine={false} tickLine={false} width={52 * (P.t.typography.fontSize / 14)} tick={{ fill: P.muted, fontSize: P.t.typography.pxToRem(12) }} tickFormatter={tickFmt} />;
  const zero = ms.some((m) => rows.some((r) => Number(r[m]) < 0)) ? <ReferenceLine y={0} stroke={alpha(P.ink, 0.25)} /> : null;

  if (cfg.type === 'scatter') return <ScatterView series={series} x={cfg.x} y={cfg.y} currency={currency} P={P} {...dims} />;

  if (cfg.type === 'pie' || cfg.type === 'donut') {
    const m = ms[0];
    const positive = rows.filter((r) => Number(r[m]) > 0);
    const top = positive.sort((a, b) => b[m] - a[m]);
    // Past seven slices, fold the tail into "Other" rather than inventing hues.
    const slices = (top.length > 7 ? [...top.slice(0, 6), { key: '__other', label: 'Other', [m]: top.slice(6).reduce((t, r) => t + r[m], 0) }] : top)
      .map((r, i) => ({ key: r.key, name: r.label, value: r[m], metricKey: byCategory ? 'amount' : m, fill: r.key === '__other' ? alpha(P.ink, 0.35) : cellColor(r, i) }));
    const sum = slices.reduce((t, s) => t + s.value, 0);
    return (
      <PieChart {...dims}>
        {tip}
        <Pie data={slices} dataKey="value" nameKey="name" innerRadius={cfg.type === 'donut' ? '58%' : 0} outerRadius="85%" paddingAngle={cfg.type === 'donut' ? 2 : 0}
          stroke={P.surface} strokeWidth={2} labelLine={false} label={({ value }) => (sum && value / sum >= 0.05 ? `${Math.round((value / sum) * 100)}%` : '')}>
          {slices.map((s) => <Cell key={s.key} fill={s.fill} />)}
        </Pie>
      </PieChart>
    );
  }

  if (cfg.type === 'radar') {
    return (
      <RadarChart {...dims} data={rows} outerRadius="72%">
        <PolarGrid stroke={P.grid} />
        <PolarAngleAxis dataKey="label" tick={{ fill: P.muted, fontSize: P.t.typography.pxToRem(11) }} />
        <PolarRadiusAxis tick={false} axisLine={false} />
        {tip}
        {ms.map((m) => <Radar key={m} dataKey={m} name={metrics[m].name} stroke={colorFor(m)} strokeWidth={2} fill={colorFor(m)} fillOpacity={0.15} dot={{ r: 3 }} />)}
      </RadarChart>
    );
  }

  if (cfg.type === 'line' || cfg.type === 'area') {
    const Chart = cfg.type === 'line' ? LineChart : AreaChart;
    return (
      <Chart {...dims} data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        {grid}{xAxis}{yAxis}{zero}{tip}
        {ms.map((m) => (cfg.type === 'line'
          ? <Line key={m} type="monotone" dataKey={m} name={metrics[m].name} stroke={colorFor(m)} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, fill: P.surface }} />
          : <Area key={m} type="monotone" dataKey={m} name={metrics[m].name} stroke={colorFor(m)} strokeWidth={2} fill={colorFor(m)} fillOpacity={0.14} />))}
      </Chart>
    );
  }

  const horizontal = cfg.type === 'horizontal';
  const stacked = cfg.type === 'stacked';
  return (
    <BarChart {...dims} data={rows} layout={horizontal ? 'vertical' : 'horizontal'} margin={{ top: 8, right: 16, left: horizontal ? 8 : 0, bottom: 0 }} barGap={2} barCategoryGap="22%">
      <CartesianGrid vertical={horizontal} horizontal={!horizontal} stroke={P.grid} />
      {horizontal
        ? [<XAxis key="x" type="number" axisLine={false} tickLine={false} tick={{ fill: P.muted, fontSize: P.t.typography.pxToRem(12) }} tickFormatter={tickFmt} />,
          <YAxis key="y" type="category" dataKey="label" axisLine={false} tickLine={false} width={110 * (P.t.typography.fontSize / 14)} tick={{ fill: P.ink, fontSize: P.t.typography.pxToRem(12) }} />]
        : [xAxis, yAxis]}
      {zero}{tip}
      {ms.map((m, i) => (
        <Bar key={m} dataKey={m} name={byCategory ? 'Amount' : metrics[m].name} fill={colorFor(m)} stackId={stacked ? 'stack' : undefined}
          stroke={stacked ? P.surface : undefined} strokeWidth={stacked ? 1 : 0} maxBarSize={horizontal ? 18 : 30}
          radius={stacked ? (i === ms.length - 1 ? (horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]) : 0) : (horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0])}>
          {byCategory && rows.map((r, idx) => <Cell key={r.key} fill={cellColor(r, idx)} />)}
        </Bar>
      ))}
    </BarChart>
  );
}

/* -------------------------------- controls -------------------------------- */

export function BuilderControls({ cfg, setCfg, metrics, hasCompanies, correlationKeys }) {
  const [saved, setSaved] = useState(readSaved);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const kind = CHART_KINDS.find((k) => k.key === cfg.type);
  const update = (patch) => setCfg((c) => normalizeConfig({ ...c, ...patch }, { hasCompanies, metrics }));
  const allowedMeasures = GROUP_MEASURES[cfg.groupBy];
  const unit = unitOf(metrics, cfg.measures[0]);

  const toggleMeasure = (m) => {
    if (kind.single) return update({ measures: [m] });
    const on = cfg.measures.includes(m);
    if (on && cfg.measures.length === 1) return undefined;
    // Picking a measure with another unit starts a fresh selection: one axis per chart.
    if (!on && unitOf(metrics, m) !== unit) return update({ measures: [m] });
    return update({ measures: on ? cfg.measures.filter((x) => x !== m) : [...cfg.measures, m] });
  };

  const save = () => {
    const label = name.trim() || builderTitle(cfg, metrics);
    const next = [{ name: label, config: cfg }, ...saved.filter((s) => s.name !== label)].slice(0, 12);
    setSaved(next); writeSaved(next); setNaming(false); setName('');
  };
  const remove = (label) => { const next = saved.filter((s) => s.name !== label); setSaved(next); writeSaved(next); };

  const selectSx = { minWidth: 160, '& .MuiOutlinedInput-root': { borderRadius: 2.5, bgcolor: 'background.paper' } };
  return (
    <Box sx={{ p: 1.75, mb: 2, borderRadius: 3, bgcolor: (t) => alpha(t.palette.primary.main, 0.05), border: (t) => `1px dashed ${alpha(t.palette.primary.main, 0.3)}` }}>
      <Stack direction="row" spacing={1.25} useFlexGap flexWrap="wrap" alignItems="flex-start">
        <TextField select size="small" label="Chart type" value={cfg.type} onChange={(e) => update({ type: e.target.value })} sx={selectSx}
          SelectProps={{ renderValue: (v) => { const k = CHART_KINDS.find((x) => x.key === v); const I = k.icon; return <Stack direction="row" spacing={1} alignItems="center"><I fontSize="small" color="primary" /><span>{k.name}</span></Stack>; } }}>
          {CHART_KINDS.map((k) => { const I = k.icon; return <MenuItem key={k.key} value={k.key}><ListItemIcon><I fontSize="small" /></ListItemIcon><ListItemText>{k.name}</ListItemText></MenuItem>; })}
        </TextField>

        {kind.xy ? (
          [['x', 'X axis'], ['y', 'Y axis']].map(([axis, label]) => (
            <TextField key={axis} select size="small" label={label} value={cfg[axis]} onChange={(e) => update({ [axis]: e.target.value })} sx={selectSx}>
              {correlationKeys.map((m) => <MenuItem key={m} value={m}>{metrics[m].name}</MenuItem>)}
            </TextField>
          ))
        ) : (
          <>
            <TextField select size="small" label="Compare by" value={cfg.groupBy} onChange={(e) => update({ groupBy: e.target.value })} sx={selectSx}>
              {GROUPS.map((g) => {
                const disabled = !kind.groups.includes(g.key) || (g.needsCompanies && !hasCompanies);
                return <MenuItem key={g.key} value={g.key} disabled={disabled}>{g.name}{g.needsCompanies && !hasCompanies ? ' (select All companies)' : ''}</MenuItem>;
              })}
            </TextField>
            {cfg.groupBy !== 'category' && (
              <TextField select size="small" label={kind.single ? 'Measure' : `Measures (up to ${MAX_MEASURES})`} value={cfg.measures}
                onChange={(e) => { const next = e.target.value; const changed = next.find((m) => !cfg.measures.includes(m)) || cfg.measures.find((m) => !next.includes(m)); if (changed) toggleMeasure(changed); }} sx={{ ...selectSx, minWidth: 240, maxWidth: 420 }}
                SelectProps={{
                  multiple: true,
                  renderValue: (vals) => <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">{vals.map((v) => <Chip key={v} size="small" label={metrics[v].name} sx={{ height: 22, fontWeight: 700, bgcolor: (t) => alpha(t.palette.text.primary, 0.06), '& .MuiChip-label': { display: 'flex', alignItems: 'center', gap: 0.5 } }} />)}</Stack>,
                  MenuProps: { PaperProps: { sx: { maxHeight: 380 } } },
                }}>
                {allowedMeasures.map((m) => {
                  const on = cfg.measures.includes(m);
                  const otherUnit = unitOf(metrics, m) !== unit;
                  const full = !on && !kind.single && cfg.measures.length >= MAX_MEASURES && !otherUnit;
                  return (
                    <MenuItem key={m} value={m} disabled={full}>
                      <Checkbox size="small" checked={on} sx={{ p: 0.5, mr: 1 }} />
                      <ListItemText primary={metrics[m].name} secondary={otherUnit ? 'Different unit: replaces the current selection' : null} secondaryTypographyProps={{ fontSize: (t) => t.typography.pxToRem(11) }} />
                    </MenuItem>
                  );
                })}
              </TextField>
            )}
            {cfg.groupBy !== 'month' && (
              <TextField select size="small" label="Values" value={cfg.agg} onChange={(e) => update({ agg: e.target.value })} sx={selectSx}>
                <MenuItem value="sum">Period total</MenuItem>
                <MenuItem value="avg">Monthly average</MenuItem>
              </TextField>
            )}
          </>
        )}

        <Box sx={{ flex: 1 }} />
        {naming ? (
          <Stack direction="row" spacing={1} alignItems="center">
            <TextField size="small" autoFocus placeholder={builderTitle(cfg, metrics)} value={name} onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setNaming(false); }} sx={{ ...selectSx, minWidth: 220 }} inputProps={{ 'aria-label': 'Chart name' }} />
            <Button variant="contained" disableElevation onClick={save} sx={{ borderRadius: 2.5, fontWeight: 700 }}>Save</Button>
            <IconButton size="small" onClick={() => setNaming(false)} aria-label="Cancel"><CloseRoundedIcon fontSize="small" /></IconButton>
          </Stack>
        ) : (
          <Button startIcon={<BookmarkAddRoundedIcon />} onClick={() => setNaming(true)} sx={{ borderRadius: 2.5, fontWeight: 700 }}>Save this chart</Button>
        )}
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
        {kind.xy ? 'Each dot is a month; the dashed line is the trend.' : kind.single ? 'Pie and donut show one measure as parts of the whole; negative values are left out.' : 'Measures on one chart share a unit (money, trips or %), so they can be read against a single axis.'}
      </Typography>
      {saved.length > 0 && (
        <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mt: 1.25 }}>
          <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ mr: 0.5 }}>My charts</Typography>
          {saved.map((s) => (
            <Tooltip key={s.name} describeChild title={builderTitle(normalizeConfig(s.config, { hasCompanies, metrics }), metrics)}>
              <Chip size="small" icon={<BookmarkRoundedIcon />} label={s.name} onClick={() => setCfg(normalizeConfig(s.config, { hasCompanies, metrics }))}
                onDelete={() => remove(s.name)} color="primary" variant="outlined" sx={{ fontWeight: 700, bgcolor: 'background.paper' }} />
            </Tooltip>
          ))}
        </Stack>
      )}
    </Box>
  );
}

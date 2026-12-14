/*
 * Stores & Procurement → Usage & Control: what the stores issued in a period
 * (by month, truck, department and item, with ABC classes), stock-outs, slow
 * and dead stock with the money tied up, and reorder levels suggested from
 * actual use (a manager can apply them). Figures come from stock movements.
 */
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, Chip, Grid, Stack, Tooltip, Typography } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from 'recharts';
import PaidIcon from '@mui/icons-material/PaidOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import HourglassIcon from '@mui/icons-material/HourglassBottomOutlined';
import InsightsIcon from '@mui/icons-material/InsightsOutlined';
import LocalShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import GroupsIcon from '@mui/icons-material/GroupsOutlined';
import AssistantIcon from '@mui/icons-material/AutoAwesomeOutlined';
import Inventory2Icon from '@mui/icons-material/Inventory2Outlined';
import RemoveShoppingCartIcon from '@mui/icons-material/RemoveShoppingCartOutlined';
import TuneIcon from '@mui/icons-material/TuneOutlined';
import SnoozeIcon from '@mui/icons-material/SnoozeOutlined';
import { api } from '../../api/client.js';
import { useApiData } from '../../api/useApiData.js';
import { useToast } from '../../context/ToastContext.jsx';
import { askAi } from '../../components/ai/AiAssistant.jsx';
import { ModernTable } from '../finance/modernUi.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { Stat, StoresCard, useTextScale } from './StoresDashboard.jsx';
import { errText } from './StoresParts.jsx';

const btn = { textTransform: 'none', fontWeight: 800 };
// One series, one hue (validated palette): light and dark steps.
const BAR = { light: '#2563eb', dark: '#3b82f6' };
const fmt = (v) => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 0 });
const short = (v) => { const x = Number(v || 0); const a = Math.abs(x); return a >= 1e6 ? `${(x / 1e6).toFixed(1)}M` : a >= 1e3 ? `${Math.round(x / 1e3)}K` : fmt(x); };
const iso = (d) => d.toISOString().slice(0, 10);
const VERDICT = { RAISE: ['Raise the level', 'error'], LOWER: ['Level too high', 'warning'], NOT_USED: ['Not used', 'default'], OK: ['Running low', 'info'] };
const CLASS_TONE = { A: 'error', B: 'warning', C: 'default' };

/** The period for a preset (pure). */
export function presetRange(key, now = new Date()) {
  const to = iso(now);
  const back = (days) => iso(new Date(now.getTime() - days * 864e5));
  if (key === '30') return { from: back(30), to };
  if (key === '90') return { from: back(90), to };
  if (key === '365') return { from: back(365), to };
  if (key === 'year') return { from: `${now.getFullYear()}-01-01`, to };
  return { from: back(180), to };
}
const PRESETS = [['30', 'Last 30 days'], ['90', 'Last 90 days'], ['180', 'Last 6 months'], ['year', 'This year'], ['365', 'Last 12 months']];

function Bars({ rows, color, valueLabel }) {
  const max = Math.max(...rows.map((r) => r.value), 0);
  if (!rows.length) return <Typography variant="body2" color="text.secondary">Nothing issued in this period.</Typography>;
  return (
    <Stack spacing={1}>
      {rows.map((r) => (
        <Box key={r.key}>
          <Stack direction="row" justifyContent="space-between"><Typography variant="body2" fontWeight={700} noWrap sx={{ mr: 1 }}>{r.label}</Typography><Typography variant="body2">{valueLabel(r.value)}</Typography></Stack>
          <Box sx={{ height: 6, borderRadius: '4px', bgcolor: (t) => alpha(t.palette.text.primary, 0.06) }}>
            <Box sx={{ height: 6, borderRadius: '4px', width: `${max > 0 ? Math.max(2, (r.value / max) * 100) : 0}%`, bgcolor: color }} />
          </Box>
        </Box>
      ))}
    </Stack>
  );
}

export default function StoresAnalytics({ canManage = false, currency = 'TZS' }) {
  const theme = useTheme();
  const ts = useTextScale();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const [preset, setPreset] = useState(params.get('from') ? 'custom' : '180');
  const range = preset === 'custom' ? { from: params.get('from'), to: params.get('to') || iso(new Date()) } : presetRange(preset);
  const res = useApiData('/stores/analytics', { params: range });
  const d = res.data;
  const color = BAR[theme.palette.mode] || BAR.light;
  const money = (v) => `${d?.currency || currency} ${fmt(v)}`;
  const [applied, setApplied] = useState({});
  const choose = (key) => { setPreset(key); const next = new URLSearchParams(params); next.delete('from'); next.delete('to'); setParams(next, { replace: true }); };
  const apply = async (r) => {
    try {
      await api.patch(`/stores/items/${r.itemId}`, { reorderLevel: r.suggestedLevel }, { _silent: true });
      setApplied((a) => ({ ...a, [r.itemId]: r.suggestedLevel }));
      toast.success(`${r.name}: reorder level set to ${r.suggestedLevel}`);
    } catch (e) { toast.error(errText(e, 'Could not change the level')); }
  };
  const months = useMemo(() => (d?.usage?.byMonth || []).map((m) => ({ ...m, label: new Date(`${m.month}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' }) })), [d]);

  return (
    <Box>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ flex: 1 }}>
          {PRESETS.map(([k, label]) => <Chip key={k} label={label} color={preset === k ? 'primary' : 'default'} variant={preset === k ? 'filled' : 'outlined'} onClick={() => choose(k)} />)}
          {preset === 'custom' && <Chip label={`${range.from} to ${range.to}`} color="primary" />}
        </Stack>
        <Button startIcon={<AssistantIcon />} onClick={() => askAi(`Review stores usage and control from ${d?.period?.from || range.from} to ${d?.period?.to || range.to}: what drives consumption, which items run out, what stock is dead, and which reorder levels should change?`)} sx={btn}>Ask AI about this</Button>
      </Stack>
      {res.error && <Alert severity="error" sx={{ mb: 2 }}>{res.error}</Alert>}
      {d?.truncated && <Alert severity="warning" sx={{ mb: 2 }}>Very many stock movements in this period: choose a shorter one for exact figures.</Alert>}

      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Grid item xs={6} lg={3}><Stat icon={InsightsIcon} tone="primary" label="Used in the period" value={money(d?.usage?.total)} foot={<Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{d ? `Issued less returned, at cost · ${d.period.days} days` : ' '}</Typography>} /></Grid>
        <Grid item xs={6} lg={3}><Stat icon={PaidIcon} tone="info" label="Stock value now" value={money(d?.stockValue)} foot={<Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>At average cost</Typography>} /></Grid>
        <Grid item xs={6} lg={3}><Stat icon={WarningIcon} tone="error" label="Out of stock now" value={d?.outNow ?? 0} foot={<Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{d ? `${d.stockOuts.length} item${d.stockOuts.length === 1 ? '' : 's'} ran out in the period` : ' '}</Typography>} /></Grid>
        <Grid item xs={6} lg={3}><Stat icon={HourglassIcon} tone="warning" label="Dead stock" value={money(d?.tiedUp?.dead)} foot={<Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{d ? `Not issued for ${d.rules.deadDays}+ days · slow ${money(d.tiedUp.slow)}` : ' '}</Typography>} /></Grid>
      </Grid>

      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Grid item xs={12} lg={6}>
          <StoresCard icon={InsightsIcon} title="Used each month" hint="Issued less returned, at cost" loading={res.loading}>
            <Box sx={{ height: 240 }} role="img" aria-label="Stores usage by month">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={months} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
                  <XAxis dataKey="label" tick={{ fontSize: TYPE.small * ts }} tickLine={false} axisLine={false} />
                  <YAxis tickFormatter={short} tick={{ fontSize: TYPE.small * ts }} width={48} tickLine={false} axisLine={false} />
                  <RTooltip formatter={(v) => [money(v), 'Used']} cursor={{ fill: alpha(theme.palette.text.primary, 0.04) }} />
                  <Bar dataKey="value" name="Used" fill={color} radius={[4, 4, 0, 0]} maxBarSize={36} />
                </BarChart>
              </ResponsiveContainer>
            </Box>
          </StoresCard>
        </Grid>
        <Grid item xs={12} sm={6} lg={3}><StoresCard icon={LocalShippingIcon} title="By truck" hint="Top 8" loading={res.loading}><Bars rows={(d?.usage?.byTruck || []).slice(0, 8)} color={color} valueLabel={short} /></StoresCard></Grid>
        <Grid item xs={12} sm={6} lg={3}><StoresCard icon={GroupsIcon} title="By department" hint="From the requisition" loading={res.loading}><Bars rows={(d?.usage?.byDepartment || []).slice(0, 8)} color={color} valueLabel={short} /></StoresCard></Grid>
      </Grid>

      {d && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }}>
          {d.abc.map((c) => (
            <Box key={c.class} sx={{ flex: 1, p: 1.5, borderRadius: '12px', border: 1, borderColor: 'divider' }}>
              <Stack direction="row" spacing={1} alignItems="center"><Chip size="small" color={CLASS_TONE[c.class]} label={`Class ${c.class}`} /><Typography variant="body2" fontWeight={800}>{`${c.items} item${c.items === 1 ? '' : 's'}`}</Typography></Stack>
              <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{`${c.sharePct}% of what was used · ${money(c.value)}${c.class === 'A' ? ' · watch these most closely' : ''}`}</Typography>
            </Box>
          ))}
        </Stack>
      )}

      <Grid container spacing={1.5}>
        <Grid item xs={12} lg={6}>
          <StoresCard icon={Inventory2Icon} title="Most used items" hint="By value, with ABC class" loading={res.loading}>
            <ModernTable rows={d?.usage?.byItem || []} rowKey="key" noun="items" empty="Nothing issued in this period." dense columns={[
              { key: 'label', label: 'Item', render: (r) => <Stack><Typography fontWeight={800} fontSize={TYPE.body}>{r.label}</Typography><Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{r.sku || ''}</Typography></Stack> },
              { key: 'class', label: 'Class', render: (r) => (r.class ? <Chip size="small" color={CLASS_TONE[r.class]} label={r.class} /> : '—') },
              { key: 'qty', label: 'Used', align: 'right', render: (r) => `${fmt(r.qty)} ${r.unit || ''}` },
              { key: 'issues', label: 'Issues', align: 'right', render: (r) => r.issues },
              { key: 'value', label: 'Value', align: 'right', render: (r) => money(r.value) },
            ]} />
          </StoresCard>
        </Grid>
        <Grid item xs={12} lg={6}>
          <StoresCard icon={RemoveShoppingCartIcon} title="Stock-outs" hint="When the total stock was zero" loading={res.loading}>
            <ModernTable rows={d?.stockOuts || []} rowKey="itemId" noun="items" empty="Nothing ran out in this period." dense columns={[
              { key: 'name', label: 'Item', render: (r) => <Stack direction="row" spacing={0.75} alignItems="center"><Typography fontWeight={800} fontSize={TYPE.body}>{r.name}</Typography>{r.class && <Chip size="small" color={CLASS_TONE[r.class]} label={r.class} />}</Stack> },
              { key: 'times', label: 'Times out', align: 'right', render: (r) => r.times },
              { key: 'days', label: 'Days out', align: 'right', render: (r) => r.daysOut },
              { key: 'now', label: 'Now', render: (r) => (r.outNow ? <Chip size="small" color="error" label="Out of stock" /> : <Chip size="small" variant="outlined" label="In stock" />) },
            ]} />
          </StoresCard>
        </Grid>
        <Grid item xs={12}>
          <StoresCard icon={TuneIcon} title="Reorder levels" hint={d ? `Suggested from daily use: enough for ${d.rules.leadDays} days' lead time plus ${d.rules.safetyDays} safety days; order quantity covers ${d.rules.coverDays} days` : ''} loading={res.loading}>
            <ModernTable rows={d?.reorder || []} rowKey="itemId" noun="items" empty="Reorder levels match how fast stock is used." columns={[
              { key: 'name', label: 'Item', render: (r) => <Stack><Typography fontWeight={800} fontSize={TYPE.body}>{r.name}</Typography><Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{r.sku || ''}</Typography></Stack> },
              { key: 'free', label: 'Free now', align: 'right', render: (r) => `${fmt(r.free)} ${r.unit || ''}` },
              { key: 'daily', label: 'Used a day', align: 'right', render: (r) => (r.dailyUse ? `${r.dailyUse}` : '—') },
              { key: 'cover', label: 'Days of cover', align: 'right', render: (r) => (r.daysOfCover == null ? '—' : <Typography fontSize={TYPE.body} fontWeight={r.daysOfCover < (d?.rules?.leadDays || 7) ? 800 : 400} color={r.daysOfCover < (d?.rules?.leadDays || 7) ? 'error.main' : 'text.primary'}>{r.daysOfCover}</Typography>) },
              { key: 'level', label: 'Level now', align: 'right', render: (r) => applied[r.itemId] ?? r.reorderLevel },
              { key: 'suggested', label: 'Suggested', align: 'right', render: (r) => <Typography fontSize={TYPE.body} fontWeight={800}>{r.suggestedLevel}</Typography> },
              { key: 'order', label: 'Order', align: 'right', render: (r) => (r.suggestedOrderQty ? `${fmt(r.suggestedOrderQty)} ${r.unit || ''}` : '—') },
              { key: 'verdict', label: '', render: (r) => <Chip size="small" variant="outlined" color={VERDICT[r.verdict]?.[1]} label={VERDICT[r.verdict]?.[0] || r.verdict} /> },
              ...(canManage ? [{ key: 'apply', label: '', align: 'right', render: (r) => (applied[r.itemId] != null ? <Typography variant="caption" color="success.main">Set</Typography>
                : r.levelFromStores ? <Tooltip title="This item's level is set per store: change it on the store's stock line"><span><Button size="small" disabled sx={btn}>Per store</Button></span></Tooltip>
                  : r.verdict === 'RAISE' || r.verdict === 'LOWER' ? <Button size="small" onClick={() => apply(r)} sx={btn}>{`Use ${r.suggestedLevel}`}</Button> : null) }] : []),
            ]} />
          </StoresCard>
        </Grid>
        <Grid item xs={12} lg={6}>
          <StoresCard icon={HourglassIcon} title="Dead stock" hint={d ? `In stock, not issued for ${d.rules.deadDays}+ days (or never)` : ''} loading={res.loading}>
            <ModernTable rows={d?.deadStock || []} rowKey="itemId" noun="items" empty="No dead stock." dense columns={[
              { key: 'name', label: 'Item', render: (r) => r.name },
              { key: 'qty', label: 'On hand', align: 'right', render: (r) => `${fmt(r.quantity)} ${r.unit || ''}` },
              { key: 'idle', label: 'Idle', align: 'right', render: (r) => (r.idleDays == null ? 'never issued' : `${r.idleDays} days`) },
              { key: 'value', label: 'Value', align: 'right', render: (r) => money(r.value) },
            ]} />
          </StoresCard>
        </Grid>
        <Grid item xs={12} lg={6}>
          <StoresCard icon={SnoozeIcon} title="Slow-moving" hint={d ? `Not issued for ${d.rules.slowDays}–${d.rules.deadDays} days` : ''} loading={res.loading}>
            <ModernTable rows={d?.slowMoving || []} rowKey="itemId" noun="items" empty="Nothing slow-moving." dense columns={[
              { key: 'name', label: 'Item', render: (r) => r.name },
              { key: 'qty', label: 'On hand', align: 'right', render: (r) => `${fmt(r.quantity)} ${r.unit || ''}` },
              { key: 'idle', label: 'Idle', align: 'right', render: (r) => `${r.idleDays} days` },
              { key: 'value', label: 'Value', align: 'right', render: (r) => money(r.value) },
            ]} />
          </StoresCard>
        </Grid>
      </Grid>
    </Box>
  );
}

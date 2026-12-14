/*
 * Stores & Procurement dashboard: a header, five headline figures (purchase
 * orders this month, inventory value, items in stock, low stock, purchases
 * waiting), the purchase spend trend, spend by category, inventory status,
 * the latest purchase orders and quick actions. Live from /stores/dashboard.
 */
import { useState } from 'react';
import {
  Alert, Box, Button, ButtonBase, Card, Chip, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from 'recharts';
import CartIcon from '@mui/icons-material/ShoppingCartOutlined';
import BoxIcon from '@mui/icons-material/ViewInArOutlined';
import LayersIcon from '@mui/icons-material/LayersOutlined';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';
import ClockIcon from '@mui/icons-material/ScheduleOutlined';
import CategoryIcon from '@mui/icons-material/DonutLargeOutlined';
import WarehouseIcon from '@mui/icons-material/WarehouseOutlined';
import ShippingIcon from '@mui/icons-material/LocalShippingOutlined';
import InventoryIcon from '@mui/icons-material/Inventory2Outlined';
import CheckIcon from '@mui/icons-material/CheckCircleRounded';
import RefreshIcon from '@mui/icons-material/AutorenewRounded';
import ErrorIcon from '@mui/icons-material/ReportRounded';
import OrdersIcon from '@mui/icons-material/AssignmentOutlined';
import BoltIcon from '@mui/icons-material/BoltOutlined';
import ArrowIcon from '@mui/icons-material/ArrowForwardRounded';
import UpIcon from '@mui/icons-material/ArrowUpwardRounded';
import DownIcon from '@mui/icons-material/ArrowDownwardRounded';
import AddCartIcon from '@mui/icons-material/AddShoppingCartOutlined';
import ReceiptIcon from '@mui/icons-material/ReceiptLongOutlined';
import LedgerIcon from '@mui/icons-material/ListAltOutlined';
import ReorderIcon from '@mui/icons-material/PlaylistAddCheckOutlined';
import ApproveIcon from '@mui/icons-material/HowToRegOutlined';
import { useApiData } from '../../api/useApiData.js';
import { TYPE } from '../../theme/typeScale.js';

/** The Text size setting's scale, for chart labels (SVG text is sized in pixels, not by the theme). */
export const useTextScale = () => parseFloat(useTheme().typography.body1.fontSize) || 1;

// Validated categorical palette (light / dark steps); one series uses slot 1.
const SERIES = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#6a4ce2'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#9887ef'],
};
const fmt = (v) => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 0 });
const short = (v) => { const x = Number(v || 0); const a = Math.abs(x); return a >= 1e9 ? `${(x / 1e9).toFixed(1)}B` : a >= 1e6 ? `${(x / 1e6).toFixed(1)}M` : a >= 1e3 ? `${Math.round(x / 1e3)}K` : fmt(x); };
const monthLabel = (k) => new Date(`${k}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' });
const PO_LABEL = { ISSUED: ['Ordered', 'primary'], PARTIALLY_RECEIVED: ['Part received', 'warning'], RECEIVED: ['Received', 'success'], CLOSED: ['Closed', 'default'], CANCELLED: ['Cancelled', 'default'] };
const cardSx = { borderRadius: '18px', border: 1, borderColor: 'divider', boxShadow: 'none', p: 2.25, height: '100%', boxSizing: 'border-box' };

function Delta({ value, suffix }) {
  if (value == null) return suffix ? <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{suffix}</Typography> : null;
  const up = value >= 0;
  return (
    <Stack direction="row" spacing={0.75} alignItems="center">
      <Chip size="small" icon={up ? <UpIcon sx={{ fontSize: '14px !important' }} /> : <DownIcon sx={{ fontSize: '14px !important' }} />} label={`${up ? '+' : ''}${value}%`} color={up ? 'success' : 'warning'} variant="outlined" sx={{ height: 22, fontWeight: 800, fontSize: TYPE.tiny, '& .MuiChip-label': { px: 0.75 } }} />
      {suffix && <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{suffix}</Typography>}
    </Stack>
  );
}

function Stat({ icon: Icon, tone, label, value, foot, onClick, selected = false }) {
  const theme = useTheme();
  const c = theme.palette[tone]?.main || theme.palette.primary.main;
  return (
    <ButtonBase onClick={onClick} disabled={!onClick} aria-label={onClick ? `Open ${label}` : undefined} aria-pressed={onClick && selected ? true : undefined}
      sx={{ display: 'block', textAlign: 'left', width: '100%', height: '100%', borderRadius: '18px', border: selected ? 2 : 1, borderColor: selected ? c : alpha(c, 0.25), p: 2, bgcolor: alpha(c, 0.05), transition: 'box-shadow 150ms', '&:hover': onClick ? { boxShadow: `0 6px 18px ${alpha(c, 0.18)}` } : undefined }}>
      <Stack direction="row" spacing={1.5} alignItems="flex-start">
        <Box sx={{ width: 44, height: 44, borderRadius: '12px', display: 'grid', placeItems: 'center', bgcolor: alpha(c, 0.14), color: c, flexShrink: 0 }}><Icon /></Box>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ fontSize: TYPE.body, fontWeight: 700 }}>{label}</Typography>
          <Typography sx={{ fontSize: TYPE.figure, fontWeight: 900, lineHeight: 1.2, letterSpacing: '-0.02em', wordBreak: 'break-word' }}>{value}</Typography>
          <Box sx={{ mt: 0.5, minHeight: 22 }}>{foot}</Box>
        </Box>
      </Stack>
    </ButtonBase>
  );
}

function Title({ icon: Icon, title, action }) {
  return (
    <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1.5, minHeight: 32 }}>
      <Box sx={{ width: 32, height: 32, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'primary.main' }}><Icon fontSize="small" /></Box>
      <Typography fontWeight={850} sx={{ flex: 1, fontSize: TYPE.section }}>{title}</Typography>
      {action}
    </Stack>
  );
}

function StatusRow({ icon: Icon, tone, label, value, onClick }) {
  const theme = useTheme();
  const c = theme.palette[tone].main;
  return (
    <ButtonBase onClick={onClick} sx={{ width: '100%', justifyContent: 'flex-start', borderRadius: '12px', px: 1.75, py: 1.5, bgcolor: alpha(c, 0.08), '&:hover': { bgcolor: alpha(c, 0.14) } }} aria-label={`${label}: ${value}`}>
      <Icon sx={{ color: c, mr: 1.5 }} />
      <Typography fontWeight={700} sx={{ flex: 1, textAlign: 'left', fontSize: TYPE.body }}>{label}</Typography>
      <Typography sx={{ fontSize: TYPE.section + 4, fontWeight: 900, color: tone === 'success' ? 'text.primary' : c }}>{fmt(value)}</Typography>
    </ButtonBase>
  );
}

function Action({ icon: Icon, tone, label, onClick, disabled }) {
  const theme = useTheme();
  const c = theme.palette[tone].main;
  return (
    <ButtonBase onClick={onClick} disabled={disabled}
      sx={{ flexDirection: 'column', gap: 1, borderRadius: '16px', py: 2.25, px: 1, width: '100%', bgcolor: alpha(c, 0.08), color: c, border: 1, borderColor: alpha(c, 0.18), opacity: disabled ? 0.5 : 1, '&:hover': { bgcolor: alpha(c, 0.14) } }}>
      <Icon sx={{ fontSize: 30 }} />
      <Typography fontWeight={800} sx={{ color: c, fontSize: TYPE.body, textAlign: 'center' }}>{label}</Typography>
    </ButtonBase>
  );
}

/** The header card of a Stores & Procurement page: icon, title, a line under it, and the page's actions inside. */
export function StoresBanner({ icon: Icon, title, subtitle, actions = null, scene = null }) {
  const theme = useTheme();
  const palette = SERIES[theme.palette.mode] || SERIES.light;
  return (
    <Card sx={{ ...cardSx, p: 0, overflow: 'hidden', position: 'relative', backgroundImage: `linear-gradient(110deg, ${alpha(theme.palette.primary.main, 0.10)} 0%, ${alpha(theme.palette.primary.main, 0.03)} 45%, ${alpha(palette[5], 0.16)} 100%)` }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.75} alignItems={{ xs: 'flex-start', md: 'center' }} sx={{ px: { xs: 2, md: 2.5 }, py: 1.5, position: 'relative', zIndex: 1 }}>
        <Stack direction="row" spacing={1.75} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ width: 44, height: 44, borderRadius: '12px', display: 'grid', placeItems: 'center', color: '#fff', backgroundImage: `linear-gradient(135deg, ${theme.palette.primary.main}, ${palette[5]})`, boxShadow: `0 6px 14px ${alpha(theme.palette.primary.main, 0.25)}`, flexShrink: 0 }}><Icon /></Box>
          <Box>
            <Typography component="h1" sx={{ fontSize: TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.2 }}>{title}</Typography>
            {subtitle && <Typography color="text.secondary" sx={{ fontSize: TYPE.lede }}>{subtitle}</Typography>}
          </Box>
        </Stack>
        {actions && <Box sx={{ flexShrink: 0 }}>{actions}</Box>}
      </Stack>
      {/* Decorative scene: a warehouse unless the page gives its own */}
      <Box aria-hidden sx={{ position: 'absolute', right: { md: '42%', lg: '40%' }, bottom: -8, display: { xs: 'none', md: 'flex' }, alignItems: 'flex-end', gap: 0.5, color: alpha(theme.palette.primary.main, 0.12), pointerEvents: 'none' }}>
        {scene || (
          <>
            <ShippingIcon sx={{ fontSize: 40 }} />
            <WarehouseIcon sx={{ fontSize: 72 }} />
            <InventoryIcon sx={{ fontSize: 32 }} />
          </>
        )}
      </Box>
    </Card>
  );
}

/** A Stores & Procurement content card: icon tile, title, a hint, an action, and its content. */
export function StoresCard({ icon: Icon, title, hint, action, children, sx }) {
  return (
    <Card sx={{ ...cardSx, ...sx }}>
      {(title || action) && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} alignItems={{ sm: 'center' }} sx={{ mb: 1.75 }}>
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
            {Icon && <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'primary.main', flexShrink: 0 }}><Icon fontSize="small" /></Box>}
            <Box sx={{ minWidth: 0 }}>
              <Typography fontWeight={850} sx={{ fontSize: TYPE.section }}>{title}</Typography>
              {hint && <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{hint}</Typography>}
            </Box>
          </Stack>
          {action}
        </Stack>
      )}
      {children}
    </Card>
  );
}

/** A row of headline cards (used as filters on most Stores pages). */
export function StatRow({ children, columns = 4 }) {
  return <Box sx={{ display: 'grid', gap: 1.5, mb: 1.5, gridTemplateColumns: { xs: '1fr 1fr', lg: `repeat(${columns}, 1fr)` } }}>{children}</Box>;
}

export { Stat, Delta, SERIES };

export default function StoresDashboard({ can = {}, onOpen, onReceive, onReorder, onNewRequisition, actions = null }) {
  const theme = useTheme();
  const ts = useTextScale();
  const [months, setMonths] = useState(6);
  const res = useApiData('/stores/dashboard', { params: { months } });
  const d = res.data;
  const ccy = d?.currency || 'TZS';
  const money = (v) => `${ccy} ${fmt(v)}`;
  const palette = SERIES[theme.palette.mode] || SERIES.light;
  const line = palette[0];
  const trend = (d?.spend?.trend || []).map((t) => ({ ...t, label: monthLabel(t.month) }));
  const cats = d?.spend?.byCategory || [];
  const low = (d?.status?.atReorder || 0) + (d?.status?.outOfStock || 0);

  return (
    <Stack spacing={2}>
      <StoresBanner icon={CartIcon} title="Procurement & Stores" subtitle="Plan purchases, manage suppliers and control inventory." actions={actions} />
      {res.error && <Alert severity="error">{res.error}</Alert>}

      {/* Headline figures */}
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(5, 1fr)' } }}>
        <Stat icon={CartIcon} tone="primary" label="Purchase orders" value={fmt(d?.purchaseOrders?.thisMonth)} foot={<Delta value={d?.purchaseOrders?.changePct} suffix={d ? `this month · ${d.purchaseOrders.lastMonth} last month` : ''} />} onClick={() => onOpen('purchasing')} />
        <Stat icon={BoxIcon} tone="info" label="Total inventory value" value={money(d?.inventory?.value)} foot={<Delta value={d?.inventory?.changePct} suffix="vs 30 days ago" />} onClick={() => onOpen('stock')} />
        <Stat icon={LayersIcon} tone="success" label="Items in stock" value={fmt(d?.inventory?.itemsInStock)} foot={<Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{d ? `of ${fmt(d.inventory.items)} stock items` : ''}</Typography>} onClick={() => onOpen('stock')} />
        <Stat icon={WarningIcon} tone="warning" label="Low stock items" value={fmt(low)} foot={<Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{d ? `${d.status.outOfStock} out of stock` : ''}</Typography>} onClick={() => onOpen('stock', 'low')} />
        <Stat icon={ClockIcon} tone="error" label="Pending purchases" value={fmt(d?.pending?.total)} foot={<Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{d ? `${d.pending.awaitingApproval} awaiting approval · ${d.pending.toOrder} to order` : ''}</Typography>} onClick={() => onOpen('purchasing')} />
      </Box>

      {/* Charts and status */}
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', lg: '1.35fr 1.15fr 0.9fr' } }}>
        <Card sx={cardSx}>
          <Title icon={CartIcon} title="Procurement spend trend" action={(
            <TextField select size="small" value={months} onChange={(e) => setMonths(Number(e.target.value))} inputProps={{ 'aria-label': 'Spend period' }} sx={{ minWidth: 150, '& .MuiInputBase-input': { fontSize: TYPE.small } }}>
              <MenuItem value={6} sx={{ fontSize: TYPE.body }}>Last 6 months</MenuItem><MenuItem value={12} sx={{ fontSize: TYPE.body }}>Last 12 months</MenuItem>
            </TextField>
          )} />
          <Box sx={{ height: 230, position: 'relative' }} role="img" aria-label={`Purchase order spend by month, last ${months} months`}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trend} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <defs><linearGradient id="spendFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={line} stopOpacity={0.25} /><stop offset="100%" stopColor={line} stopOpacity={0.02} /></linearGradient></defs>
                <CartesianGrid vertical={false} stroke={alpha(theme.palette.text.primary, 0.08)} />
                <XAxis dataKey="label" tick={{ fontSize: TYPE.small * ts }} tickLine={false} axisLine={false} />
                <YAxis tickFormatter={(v) => `${ccy} ${short(v)}`} tick={{ fontSize: TYPE.small * ts }} width={78} tickLine={false} axisLine={false} />
                <RTooltip formatter={(v) => [money(v), 'Spend']} labelFormatter={(l) => l} cursor={{ stroke: alpha(theme.palette.text.primary, 0.25), strokeDasharray: '3 3' }} />
                <Area type="monotone" dataKey="value" name="Spend" stroke={line} strokeWidth={2} fill="url(#spendFill)" dot={{ r: 4, strokeWidth: 2, fill: theme.palette.background.paper }} activeDot={{ r: 6 }} />
              </AreaChart>
            </ResponsiveContainer>
            {d && !d.spend.total && <Typography color="text.secondary" sx={{ fontSize: TYPE.body, position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>{`No purchase orders in the last ${months} months`}</Typography>}
          </Box>
          {d?.spend?.unconvertedOrders > 0 && <Typography color="warning.main" sx={{ fontSize: TYPE.small }}>{`${d.spend.unconvertedOrders} order${d.spend.unconvertedOrders === 1 ? '' : 's'} without an exchange rate left out`}</Typography>}
        </Card>

        <Card sx={cardSx}>
          <Title icon={CategoryIcon} title="Spend by category" />
          {cats.length ? (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems="center">
              <Box sx={{ width: 190, height: 190, position: 'relative', flexShrink: 0 }} role="img" aria-label="Purchase spend by category">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={cats} dataKey="value" nameKey="label" innerRadius="62%" outerRadius="100%" paddingAngle={cats.length > 1 ? 1.5 : 0} stroke={theme.palette.background.paper} strokeWidth={2} isAnimationActive={false}>
                      {cats.map((c, i) => <Cell key={c.key} fill={palette[i % palette.length]} />)}
                    </Pie>
                    <RTooltip formatter={(v, n) => [money(v), n]} />
                  </PieChart>
                </ResponsiveContainer>
                <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center', pointerEvents: 'none' }}>
                  <Box><Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{ccy}</Typography><Typography sx={{ fontSize: TYPE.figure - 4, fontWeight: 900, lineHeight: 1.1 }}>{short(d.spend.total)}</Typography><Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>Total</Typography></Box>
                </Box>
              </Box>
              <Stack spacing={1} sx={{ flex: 1, width: '100%' }}>
                {cats.map((c, i) => (
                  <Stack key={c.key} direction="row" spacing={1} alignItems="center">
                    <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: palette[i % palette.length], flexShrink: 0 }} />
                    <Typography sx={{ flex: 1, fontSize: TYPE.body }}>{c.label}</Typography>
                    <Typography fontWeight={800} sx={{ fontSize: TYPE.body }}>{`${c.sharePct}%`}</Typography>
                  </Stack>
                ))}
              </Stack>
            </Stack>
          ) : <Typography color="text.secondary" sx={{ fontSize: TYPE.body, py: 6, textAlign: 'center' }}>{`No purchase spend in the last ${months} months`}</Typography>}
        </Card>

        <Card sx={cardSx}>
          <Title icon={WarehouseIcon} title="Inventory status" />
          <Stack spacing={1.25}>
            <StatusRow icon={CheckIcon} tone="success" label="In stock" value={d?.status?.inStock || 0} onClick={() => onOpen('stock')} />
            <StatusRow icon={RefreshIcon} tone="warning" label="At reorder level" value={d?.status?.atReorder || 0} onClick={() => onOpen('stock', 'low')} />
            <StatusRow icon={ErrorIcon} tone="error" label="Out of stock" value={d?.status?.outOfStock || 0} onClick={() => onOpen('stock', 'empty')} />
            {/* Purchases waiting for someone's approval, so they are not missed. */}
            <StatusRow icon={ApproveIcon} tone="primary" label="Purchases to approve" value={d?.pending?.awaitingApproval || 0} onClick={() => onOpen('purchasing', 'approve')} />
          </Stack>
        </Card>
      </Box>

      {/* Recent orders and quick actions */}
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', lg: '2.4fr 1fr' } }}>
        <Card sx={cardSx}>
          <Title icon={OrdersIcon} title="Recent purchase orders" action={<Button size="small" endIcon={<ArrowIcon />} onClick={() => onOpen('purchasing')} sx={{ textTransform: 'none', fontWeight: 800, fontSize: TYPE.body }}>View all</Button>} />
          {d?.recentOrders?.length ? (
            <TableContainer>
              <Table size="small" sx={{ '& th': { fontWeight: 800, bgcolor: (t) => alpha(t.palette.text.primary, 0.03), borderBottom: 0 }, '& td, & th': { px: 1.5, py: 1.1, fontSize: TYPE.body } }}>
                <TableHead><TableRow><TableCell>PO no.</TableCell><TableCell>Supplier</TableCell><TableCell>Item / description</TableCell><TableCell align="right">{`Amount (${ccy})`}</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
                <TableBody>
                  {d.recentOrders.map((o) => {
                    const [label, tone] = o.late ? ['Late', 'error'] : (PO_LABEL[o.status] || [o.status, 'default']);
                    return (
                      <TableRow key={o.id} hover sx={{ cursor: 'pointer' }} onClick={() => onOpen('purchasing', null, o.id)}>
                        <TableCell sx={{ fontWeight: 700 }}>{o.number}</TableCell>
                        <TableCell>{o.supplier}</TableCell>
                        <TableCell sx={{ maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.description}</TableCell>
                        <TableCell align="right">{o.currency === ccy ? fmt(o.total) : `${o.currency} ${fmt(o.total)}`}</TableCell>
                        <TableCell><Chip size="small" label={label} color={tone} variant={tone === 'default' ? 'outlined' : 'filled'} sx={{ fontWeight: 800, minWidth: 92, fontSize: TYPE.small }} /></TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          ) : <Typography color="text.secondary" sx={{ fontSize: TYPE.body, py: 4, textAlign: 'center' }}>No purchase orders yet. Approved purchase requisitions are ordered from Purchasing.</Typography>}
        </Card>

        <Card sx={cardSx}>
          <Title icon={BoltIcon} title="Quick actions" />
          <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: '1fr 1fr' }}>
            <Action icon={AddCartIcon} tone="primary" label={can.buy ? 'Create purchase order' : 'Purchase requisition'} onClick={() => (can.buy ? onOpen('purchasing') : onNewRequisition?.())} disabled={!can.buy && !can.request} />
            <Action icon={ReceiptIcon} tone="info" label="Receive goods (GRN)" onClick={onReceive} disabled={!can.operate} />
            <Action icon={LedgerIcon} tone="warning" label="View stock ledger" onClick={() => onOpen('movements')} />
            <Action icon={ReorderIcon} tone="success" label="Reorder items" onClick={onReorder} disabled={!can.request} />
          </Box>
        </Card>
      </Box>
    </Stack>
  );
}

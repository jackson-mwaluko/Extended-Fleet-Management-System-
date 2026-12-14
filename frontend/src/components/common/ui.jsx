import { Box, Card, CardContent, Typography, Chip, Stack, alpha, useTheme, LinearProgress, useMediaQuery } from '@mui/material';
import { Dialog } from './ModernDialog.jsx';
import { useNavigate } from 'react-router-dom';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import TrendingDownIcon from '@mui/icons-material/TrendingDown';
import InboxIcon from '@mui/icons-material/Inbox';
import { prefetchRoute } from '../../utils/prefetchRoute.js';
import { useNavigationLoading } from '../../navigation/navigationController.jsx';

export function PageHeader({ title, subtitle, action }) {
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={2} sx={{ mb: 2.75 }}>
      <Stack direction="row" spacing={1.4} alignItems="flex-start" sx={{ minWidth: 0 }}>
        <Box sx={{ width: 4, height: 36, mt: 0.25, borderRadius: 999, flexShrink: 0, bgcolor: 'primary.main' }} />
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h5" fontWeight={850} sx={{ lineHeight: 1.18 }}>{title}</Typography>
          {subtitle && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.45, maxWidth: 760, lineHeight: 1.55 }}>{subtitle}</Typography>}
        </Box>
      </Stack>
      {action && <Box sx={{ flexShrink: 0 }}>{action}</Box>}
    </Stack>
  );
}

// Shared filter surface for list and register screens. Pages supply their
// existing controls, so this changes presentation without changing query logic.
export function FilterBar({ title = 'Filters', subtitle, children, actions }) {
  return (
    <Card sx={{ mb: 2, overflow: 'hidden' }}>
      <CardContent sx={{ py: 1.75, '&:last-child': { pb: 1.75 } }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.4} alignItems={{ md: 'center' }}>
          <Box sx={{ minWidth: { md: 176 } }}>
            <Typography variant="body2" fontWeight={850}>{title}</Typography>
            {subtitle && <Typography variant="caption" color="text.secondary">{subtitle}</Typography>}
          </Box>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ flex: 1, minWidth: 0 }}>
            {children}
          </Stack>
          {actions && <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>{actions}</Stack>}
        </Stack>
      </CardContent>
    </Card>
  );
}

// Dialogs become full-screen work surfaces on phones, preventing clipped form
// fields and unreachable actions while preserving their desktop dimensions.
export function ResponsiveDialog({ children, ...props }) {
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down('sm'));
  return <Dialog {...props} fullScreen={mobile || props.fullScreen}>{children}</Dialog>;
}

// Premium metric tile: quiet by default, colour reserved for the accent rail,
// icon tint and trend — hierarchy comes from spacing and type, not decoration.
function splitMetricValue(value) {
  if (value == null || value === '') return { prefix: null, amount: '—' };
  if (typeof value !== 'string') return { prefix: null, amount: value };
  const m = value.match(/^([A-Z]{3})\s+(.+)$/);
  return m ? { prefix: m[1], amount: m[2] } : { prefix: null, amount: value };
}

export function StatCard({ label, value, icon: Icon, color = 'primary', hint, trend, trendLabel, onClick, to }) {
  const theme = useTheme();
  const navigate = useNavigate();
  const navLoad = useNavigationLoading();
  const light = theme.palette.mode === 'light';
  const c = theme.palette[color]?.main || theme.palette.primary.main;
  const handleClick = onClick || (to ? () => { navLoad?.start?.(); prefetchRoute(to); navigate(to); } : undefined);
  const clickable = typeof handleClick === 'function';
  const warm = () => { if (to) prefetchRoute(to); };
  const up = typeof trend === 'number' && trend > 0;
  const down = typeof trend === 'number' && trend < 0;
  const { prefix, amount } = splitMetricValue(value);
  return (
    <Card
      onClick={handleClick}
      onPointerEnter={clickable ? warm : undefined}
      onFocus={clickable ? warm : undefined}
      onKeyDown={clickable ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleClick(); } } : undefined}
      tabIndex={clickable ? 0 : undefined}
      role={clickable ? 'button' : undefined}
      aria-label={clickable && typeof label === 'string' ? `${label}: ${value ?? '—'}` : undefined}
      sx={{
        height: '100%', position: 'relative', overflow: 'hidden',
        animation: 'fleetopsFadeUp .14s ease both',
        cursor: clickable ? 'pointer' : 'default',
        backgroundImage: `radial-gradient(130% 150% at 105% -10%, ${alpha(c, light ? 0.09 : 0.18)}, transparent 62%)`,
        transition: 'transform .22s cubic-bezier(.2,.8,.2,1), box-shadow .22s ease, border-color .22s ease',
        ...(clickable && {
          '&:hover': { transform: 'translateY(-3px)', borderColor: alpha(c, 0.4), boxShadow: theme.fleetops?.shadow?.medium || `0 16px 32px -16px ${alpha(c, 0.4)}` },
          '&:hover .fleetops-pulse-bar': { opacity: 1 },
          '&:active': { transform: 'translateY(-1px) scale(.99)' },
          '&:focus-visible': { outline: '3px solid', outlineColor: alpha(c, 0.35), outlineOffset: 2 },
        }),
      }}
    >
      <CardContent sx={{ p: 2.5 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
          <Typography variant="caption" color="text.secondary" fontWeight={700} title={typeof label === 'string' ? label : undefined} sx={{
            display: 'block', minWidth: 0, pr: 0.5, textTransform: 'uppercase', letterSpacing: '0.06em', lineHeight: 1.3, whiteSpace: 'normal',
          }}>
            {label}
          </Typography>
          {Icon && (
            <Box sx={{
              width: 38, height: 38, borderRadius: '50%', display: 'grid', placeItems: 'center', color: c, flexShrink: 0,
              bgcolor: alpha(c, light ? 0.13 : 0.2), border: '1px solid', borderColor: alpha(c, 0.22),
            }}>
              <Icon sx={{ fontSize: 18 }} />
            </Box>
          )}
        </Stack>
        <Stack direction="row" alignItems="baseline" spacing={0.75} sx={{ mt: 1.4, minWidth: 0, flexWrap: 'wrap' }}>
          <Typography component="div" fontWeight={800} sx={{
            lineHeight: 1.1, letterSpacing: '-0.03em', fontVariantNumeric: 'tabular-nums',
            fontSize: { xs: '1.4rem', sm: '1.55rem' }, whiteSpace: 'nowrap',
          }}>
            {prefix && (
              <Box component="span" sx={{ fontSize: '0.52em', fontWeight: 800, color: 'text.secondary', mr: 0.7, letterSpacing: '0.04em' }}>{prefix}</Box>
            )}
            {amount}
          </Typography>
          {(up || down) && (
            <Stack direction="row" spacing={0.2} alignItems="center" sx={{
              flexShrink: 0,
              color: up ? 'success.main' : 'error.main',
              bgcolor: (t) => alpha(t.palette[up ? 'success' : 'error'].main, 0.12),
              borderRadius: 999, px: 0.6, py: 0.1,
            }}>
              {up ? <TrendingUpIcon sx={{ fontSize: 13 }} /> : <TrendingDownIcon sx={{ fontSize: 13 }} />}
              <Typography variant="caption" fontWeight={800} sx={{ fontSize: 11 }}>{up ? '+' : ''}{trend}{trendLabel ? ` ${trendLabel}` : ''}</Typography>
            </Stack>
          )}
        </Stack>
        {hint && <Typography variant="caption" color="text.secondary" title={hint} sx={{ display: 'block', mt: 0.6, lineHeight: 1.35, whiteSpace: 'normal' }}>{hint}</Typography>}
      </CardContent>
      <Box className="fleetops-pulse-bar" sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, bgcolor: c, opacity: clickable ? 0.4 : 0.6, transition: 'opacity .22s ease' }} />
    </Card>
  );
}

// Compact clickable stat tile — used to turn plain summary chips/pills into
// tappable cards (headline snapshots, focus queues) without full StatCard weight.
export function MiniStatTile({ label, value, icon: Icon, color = 'default', onClick }) {
  const theme = useTheme();
  const neutral = color === 'default';
  const c = neutral ? theme.palette.text.secondary : (theme.palette[color]?.main || theme.palette.primary.main);
  const clickable = typeof onClick === 'function';
  return (
    <Box
      onClick={onClick}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      onKeyDown={(e) => { if (clickable && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onClick(); } }}
      sx={{
        p: 1.4, borderRadius: 3, position: 'relative', overflow: 'hidden',
        border: '1px solid', borderColor: neutral ? 'divider' : alpha(c, 0.28),
        bgcolor: neutral ? alpha(theme.palette.text.primary, 0.035) : alpha(c, 0.1),
        cursor: clickable ? 'pointer' : 'default',
        transition: 'transform .18s ease, box-shadow .18s ease, border-color .18s ease',
        ...(clickable && { '&:hover': { transform: 'translateY(-2px)', boxShadow: `0 10px 24px -14px ${alpha(c, 0.55)}`, borderColor: alpha(c, 0.45) } }),
      }}
    >
      <Stack direction="row" alignItems="center" spacing={1.1}>
        {Icon && (
          <Box sx={{ width: 30, height: 30, borderRadius: 2, display: 'grid', placeItems: 'center', color: c, bgcolor: neutral ? alpha(theme.palette.text.primary, 0.06) : alpha(c, 0.16), flexShrink: 0 }}>
            <Icon sx={{ fontSize: 16 }} />
          </Box>
        )}
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h6" fontWeight={900} lineHeight={1.05} sx={{ color: neutral ? 'text.primary' : c }}>{value ?? 0}</Typography>
          <Typography variant="caption" color="text.secondary" fontWeight={700} title={label} sx={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, overflow: 'hidden', lineHeight: 1.2, mt: 0.15 }}>{label}</Typography>
        </Box>
      </Stack>
    </Box>
  );
}

// Friendly empty placeholder used across list/detail views.
export function EmptyState({ icon: Icon = InboxIcon, title = 'Nothing here yet', subtitle, action }) {
  return (
    <Box sx={{ textAlign: 'center', py: 6, px: 3 }}>
      <Box sx={{ width: 64, height: 64, borderRadius: '50%', mx: 'auto', mb: 2, display: 'grid', placeItems: 'center', bgcolor: 'action.hover', color: 'text.secondary' }}>
        <Icon />
      </Box>
      <Typography variant="subtitle1" fontWeight={700}>{title}</Typography>
      {subtitle && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, maxWidth: 420, mx: 'auto' }}>{subtitle}</Typography>}
      {action && <Box sx={{ mt: 2.5 }}>{action}</Box>}
    </Box>
  );
}

// Color maps shared across modules.
export const STATUS_COLORS = {
  OPEN: 'info', ASSIGNED: 'secondary', IN_PROGRESS: 'warning', WAITING_USER: 'warning',
  RESOLVED: 'success', CLOSED: 'default',
  IN_STOCK: 'success', IN_REPAIR: 'warning', UNDER_REPAIR: 'warning', RETIRED: 'default', DISPOSED: 'default', LOST: 'error',
  ACTIVE: 'success', RETURNED: 'info', TRANSFERRED: 'info',
  EXPIRING_SOON: 'warning', EXPIRED: 'error', CANCELLED: 'default',
  SCHEDULED: 'info', COMPLETED: 'success', OVERDUE: 'error',
  PASS: 'success', FAIL: 'error', NEEDS_REVIEW: 'warning',
  PENDING: 'warning', APPROVED: 'success', REJECTED: 'error',
  PLANNING: 'info', ON_HOLD: 'default',
  DRAFT: 'default', SUBMITTED: 'info', PENDING_MANAGER: 'warning', PENDING_HR: 'warning',
  PENDING_FINAL_APPROVAL: 'warning', RECALLED: 'secondary',
};

export const PRIORITY_COLORS = { CRITICAL: 'error', HIGH: 'warning', MEDIUM: 'info', LOW: 'default' };

export function StatusChip({ value, type = 'status' }) {
  if (!value) return null;
  const map = type === 'priority' ? PRIORITY_COLORS : STATUS_COLORS;
  const label = String(value).replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  // Always filled: outlined default chips were washing out against light
  // backgrounds. Neutral statuses get a readable grey via the theme.
  return <Chip size="small" label={label} color={map[value] || 'default'} variant="filled" />;
}

// ── M365-style metric card ───────────────────────────────────────────────────
// Rich KPI card: icon, big value, ↑/↓ trend, status pill, sub text, last-updated.
const STATUS_META = {
  healthy: { label: 'Healthy', color: 'success' },
  warning: { label: 'Attention', color: 'warning' },
  critical: { label: 'Critical', color: 'error' },
  approval: { label: 'Needs approval', color: 'warning' },
  info: { label: 'Info', color: 'info' },
};
// "healthy" means nothing needs attention, so it stays quiet rather than
// adding another green chip to a grid where most cards are already fine.
const QUIET_STATUS = new Set(['healthy']);

export function MetricCard({ label, value, icon: Icon, color = 'primary', status, delta, deltaLabel, sub, updatedAt, onClick }) {
  const theme = useTheme();
  const meta = STATUS_META[status] || null;
  const flagged = Boolean(meta) && !QUIET_STATUS.has(status);
  const c = theme.palette[color]?.main || theme.palette.primary.main;
  const accent = flagged ? theme.palette[meta.color].main : c;
  const clickable = typeof onClick === 'function';
  const up = typeof delta === 'number' && delta > 0;
  const down = typeof delta === 'number' && delta < 0;
  return (
    <Card onClick={onClick} sx={{
      height: '100%', position: 'relative', overflow: 'hidden', animation: 'fleetopsFadeUp .4s ease both',
      cursor: clickable ? 'pointer' : 'default',
      transition: 'transform .22s ease, box-shadow .22s ease, border-color .22s ease',
      '&::before': {
        content: '""', position: 'absolute', insetInlineStart: 0, top: 0, bottom: 0, width: 3, bgcolor: accent, opacity: flagged ? 1 : 0.5,
      },
      ...(clickable && {
        '&:hover': { transform: 'translateY(-3px)', boxShadow: `0 16px 32px -14px ${alpha(accent, 0.55)}`, borderColor: alpha(accent, 0.35) },
      }),
    }}>
      <CardContent sx={{ p: 2.25, pl: 2.75 }}>
        <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={1.5}>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary" fontWeight={700} noWrap title={label} sx={{ display: 'block', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              {label}
            </Typography>
            <Stack direction="row" alignItems="baseline" spacing={0.85} sx={{ mt: 0.5, minWidth: 0 }}>
              <Typography variant="h4" fontWeight={800} noWrap sx={{ lineHeight: 1, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>
                {value ?? '—'}
              </Typography>
              {(up || down) && (
                <Stack direction="row" spacing={0.2} alignItems="center" sx={{
                  flexShrink: 0,
                  color: up ? 'success.main' : 'error.main',
                  bgcolor: (t) => alpha(t.palette[up ? 'success' : 'error'].main, 0.12),
                  borderRadius: 999, px: 0.6, py: 0.1,
                }}>
                  {up ? <TrendingUpIcon sx={{ fontSize: 13 }} /> : <TrendingDownIcon sx={{ fontSize: 13 }} />}
                  <Typography variant="caption" fontWeight={800} sx={{ fontSize: 11 }}>{up ? '+' : ''}{delta}{deltaLabel ? ` ${deltaLabel}` : ''}</Typography>
                </Stack>
              )}
            </Stack>
            {sub && <Typography variant="caption" color="text.secondary" noWrap title={sub} sx={{ display: 'block', mt: 0.35 }}>{sub}</Typography>}
          </Box>
          {Icon && (
            <Box sx={{
              width: 40, height: 40, borderRadius: 2.25, display: 'grid', placeItems: 'center', color: c, flexShrink: 0,
              bgcolor: alpha(c, 0.12), border: `1px solid ${alpha(c, 0.16)}`,
            }}>
              <Icon fontSize="small" />
            </Box>
          )}
        </Stack>
        {(flagged || updatedAt) && (
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 1.4, pt: 1, borderTop: '1px dashed', borderColor: 'divider' }}>
            {flagged
              ? <Chip size="small" label={meta.label} color={meta.color} variant="outlined" sx={{ height: 20, borderRadius: 1, fontSize: 10.5, fontWeight: 800 }} />
              : <span />}
            {updatedAt && (
              <Typography variant="caption" color="text.disabled" sx={{ fontSize: 10 }}>
                {new Date(updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </Typography>
            )}
          </Stack>
        )}
      </CardContent>
    </Card>
  );
}

// ── Circular health gauge (0–100) ────────────────────────────────────────────
export function HealthGauge({ value = 0, label, size = 120 }) {
  const theme = useTheme();
  const v = Math.max(0, Math.min(100, Math.round(value)));
  const color = v >= 80 ? theme.palette.success.main : v >= 50 ? theme.palette.warning.main : theme.palette.error.main;
  const deg = v * 3.6;
  return (
    <Stack alignItems="center" spacing={1}>
      <Box sx={{ width: size, height: size, borderRadius: '50%', display: 'grid', placeItems: 'center', background: `conic-gradient(${color} ${deg}deg, ${alpha(theme.palette.text.primary, 0.08)} ${deg}deg)` }}>
        <Box sx={{ width: size - 22, height: size - 22, borderRadius: '50%', bgcolor: 'background.paper', display: 'grid', placeItems: 'center' }}>
          <Typography variant="h5" fontWeight={800} sx={{ color }}>{v}%</Typography>
        </Box>
      </Box>
      {label && <Typography variant="body2" fontWeight={700} color="text.secondary">{label}</Typography>}
    </Stack>
  );
}

// ── Mini stat row for summary panels ─────────────────────────────────────────
export function SummaryRow({ label, value, color = 'text.primary' }) {
  return (
    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ py: 0.75, borderBottom: '1px solid', borderColor: 'divider' }}>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography variant="body2" fontWeight={700} sx={{ color }}>{value ?? '—'}</Typography>
    </Stack>
  );
}

// Standard premium surface for detail pages across every module.
export function SectionCard({ title, subtitle, icon: Icon, action, children, sx, contentSx }) {
  return (
    <Card sx={{ overflow: 'hidden', ...sx }}>
      {(title || subtitle || action) && (
        <Box sx={{ px: { xs: 2, md: 2.5 }, py: 1.75, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
          <Stack direction="row" spacing={1.2} alignItems="center" sx={{ minWidth: 0 }}>
            {Icon && <Box sx={{ width: 36, height: 36, borderRadius: 2.25, display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), flexShrink: 0 }}><Icon fontSize="small" /></Box>}
            <Box sx={{ minWidth: 0 }}>
              {title && <Typography variant="subtitle1" fontWeight={800}>{title}</Typography>}
              {subtitle && <Typography variant="caption" color="text.secondary">{subtitle}</Typography>}
            </Box>
          </Stack>
          {action && <Box sx={{ flexShrink: 0 }}>{action}</Box>}
        </Box>
      )}
      <CardContent sx={contentSx}>{children}</CardContent>
    </Card>
  );
}

export function DetailGrid({ children, minColumnWidth = 220, sx }) {
  return <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${minColumnWidth}px), 1fr))`, gap: 1.25, ...sx }}>{children}</Box>;
}

export function DetailItem({ label, value, icon: Icon, emphasis = false, sx }) {
  const displayValue = value === null || value === undefined || value === '' ? '—' : value;
  return (
    <Box sx={{ minWidth: 0, p: 1.5, borderRadius: 2.5, border: '1px solid', borderColor: 'divider', bgcolor: (t) => alpha(t.palette.text.primary, 0.018), ...sx }}>
      <Stack direction="row" spacing={1} alignItems="flex-start">
        {Icon && <Icon sx={{ mt: 0.15, fontSize: 17, color: 'text.secondary' }} />}
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.3 }}>{label}</Typography>
          <Typography variant={emphasis ? 'subtitle1' : 'body2'} fontWeight={emphasis ? 800 : 700} sx={{ overflowWrap: 'anywhere' }}>{displayValue}</Typography>
        </Box>
      </Stack>
    </Box>
  );
}

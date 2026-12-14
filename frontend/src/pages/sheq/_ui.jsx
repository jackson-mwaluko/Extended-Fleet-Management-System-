import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, DialogContent, Divider, ListItemIcon, ListItemText, Menu, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography, IconButton, Tooltip,
} from '@mui/material';
import { Dialog, DialogActions, DialogTitle } from '../../components/common/ModernDialog.jsx';
import { alpha, useTheme } from '@mui/material/styles';
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDownOutlined';
import AssignmentIndIcon from '@mui/icons-material/AssignmentIndOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNewOutlined';
import ReplyIcon from '@mui/icons-material/ReplyOutlined';
import TrendingUpIcon from '@mui/icons-material/TrendingUpOutlined';
import { softCard, tooltipStyle as fleetTooltipStyle } from '../fleet/_ui.jsx';
import { Deck } from '../../components/dashboard/commandUi.jsx';
import { PageTitle } from '../../components/dashboard/FigureTile.jsx';
import HealthAndSafetyOutlinedIcon from '@mui/icons-material/HealthAndSafetyOutlined';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import { pretty } from '../fleet/_shared.js';
import { INVESTIGATION_STEPS, investigationStepLabel, investigationUiStatus } from './investigationWorkflow.js';
import { settingsPanelGrey, settingsHeaderGrey } from '../settings/_ui.jsx';

export const sheqPageSx = {
  '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } },
  animation: 'fleetopsFadeUp .42s ease both',
  '& .MuiCard-root:not(.fleetops-hero)': {
    borderRadius: 3,
    border: '1px solid',
    borderColor: (t) => alpha(t.palette.text.primary, t.palette.mode === 'light' ? 0.08 : 0.12),
    boxShadow: (t) => t.fleetops?.shadow?.low || 'none',
    backgroundImage: 'none',
  },
  '& .MuiOutlinedInput-root': { borderRadius: '10px' },
  '& .MuiButton-root': { borderRadius: '10px', textTransform: 'none', fontWeight: 700 },
  '& .MuiChip-root': { borderRadius: '999px' },
};

export const sheqTableSx = {
  '& .MuiTableHead-root .MuiTableCell-root': {
    position: 'sticky',
    top: 0,
    zIndex: 2,
    fontWeight: 800,
    fontSize: 10.5,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    py: 1.1,
    bgcolor: (t) => (t.palette.mode === 'light' ? '#fff' : t.palette.background.paper),
    boxShadow: (t) => `0 1px 0 ${t.palette.divider}`,
    color: 'text.secondary',
  },
  '& .MuiTableBody-root .MuiTableCell-root': {
    py: 1.15,
    borderColor: (t) => alpha(t.palette.divider, 0.6),
    verticalAlign: 'middle',
  },
  '& .MuiTableBody-root .MuiTableRow-root:hover': {
    bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.035 : 0.07),
  },
};

export const sheqDialogTitleSx = {
  background: (t) => settingsHeaderGrey(t),
  borderBottom: 1,
  borderColor: 'divider',
  fontWeight: 850,
};

export function useSheqCharts() {
  const theme = useTheme();
  return {
    gridStroke: alpha(theme.palette.divider, theme.palette.mode === 'light' ? 0.85 : 0.4),
    tick: { fontSize: 11, fill: theme.palette.text.secondary },
    tooltipStyle: {
      ...fleetTooltipStyle,
      background: theme.palette.background.paper,
      color: theme.palette.text.primary,
      boxShadow: theme.shadows[8],
    },
    primary: theme.palette.primary.main,
    warning: theme.palette.warning.main,
    barFill: theme.palette.mode === 'light' ? theme.palette.primary.main : theme.palette.primary.light,
  };
}

export function SheqPageHeader({ title, subtitle, action, icon: Icon }) {
  return (
    <Box sx={{ mb: 1.5, pb: 1.25, borderBottom: 1, borderColor: 'divider' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={2}>
        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
          {Icon && (
            <Box sx={{
              width: 36, height: 36, borderRadius: 1, display: 'grid', placeItems: 'center', flexShrink: 0,
              color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1),
              border: '1px solid', borderColor: (t) => alpha(t.palette.primary.main, 0.18),
            }}>
              <Icon sx={{ fontSize: 20 }} />
            </Box>
          )}
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="h6" fontWeight={850} lineHeight={1.2} letterSpacing="-0.02em">{title}</Typography>
            {subtitle && <Typography variant="caption" color="text.secondary" sx={{ mt: 0.2, display: 'block' }}>{subtitle}</Typography>}
          </Box>
        </Stack>
        {action && <Box sx={{ flexShrink: 0, '& .MuiButton-root': { minHeight: 38, px: 2, boxShadow: 'none' } }}>{action}</Box>}
      </Stack>
    </Box>
  );
}

export function sheqChipSx(color = 'default') {
  const base = {
    fontWeight: 800,
    height: 23,
    fontSize: 11,
    borderRadius: '999px',
    maxWidth: '100%',
    letterSpacing: '0.01em',
    '& .MuiChip-label': {
      px: 1.1,
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      lineHeight: 1,
    },
  };
  if (!color || color === 'default') {
    return { ...base, bgcolor: (t) => alpha(t.palette.text.primary, 0.07), color: 'text.secondary', border: '1px solid', borderColor: (t) => alpha(t.palette.text.primary, 0.12) };
  }
  return { ...base, bgcolor: (t) => alpha(t.palette[color].main, t.palette.mode === 'light' ? 0.12 : 0.2), color: `${color}.main`, border: '1px solid', borderColor: (t) => alpha(t.palette[color].main, 0.24) };
}

export function SheqShell({ title, subtitle, action, status, refreshing, onRefresh, refreshLabel, icon = HealthAndSafetyOutlinedIcon, children }) {
  return (
    <Deck label={title}>
      <PageTitle icon={icon} title={title} lede={subtitle}>
        {status}
        {onRefresh && (
          <Tooltip title="Refresh"><span><IconButton aria-label={refreshLabel || 'Refresh'} onClick={onRefresh} disabled={refreshing} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '12px', width: 38, height: 38 }}><RefreshRoundedIcon sx={{ fontSize: 18 }} /></IconButton></span></Tooltip>
        )}
        {action}
      </PageTitle>
      <Box sx={sheqPageSx}>{children}</Box>
    </Deck>
  );
}

/** Compact horizontal stat strip — one row, minimal height (desk / queue pages). */
export function SheqStatStrip({ items = [] }) {
  const theme = useTheme();
  const light = theme.palette.mode === 'light';
  return (
    <Box sx={{
      ...softCard,
      display: 'flex',
      flexWrap: 'wrap',
      alignItems: 'stretch',
      overflow: 'hidden',
      mb: 1.75,
    }}>
      {items.map((item, i) => {
        const c = theme.palette[item.color || 'primary']?.main || theme.palette.primary.main;
        const flagged = item.status === 'warning' || item.status === 'critical';
        const Icon = item.icon;
        return (
          <Box
            key={item.label}
            onClick={item.onClick}
            role={item.onClick ? 'button' : undefined}
            tabIndex={item.onClick ? 0 : undefined}
            sx={{
              flex: '1 1 120px',
              minWidth: 0,
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              px: 1.5,
              py: 1,
              cursor: item.onClick ? 'pointer' : 'default',
              borderRight: i < items.length - 1 ? 1 : 0,
              borderColor: 'divider',
              transition: 'background-color .15s ease',
              ...(item.onClick && {
                '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, light ? 0.04 : 0.08) },
                '&:focus-visible': { outline: '2px solid', outlineColor: alpha(c, 0.4), outlineOffset: -2 },
              }),
            }}
          >
            {Icon && (
              <Box sx={{
                width: 28, height: 28, borderRadius: 1.25, flexShrink: 0,
                display: 'grid', placeItems: 'center',
                color: flagged ? c : c,
                bgcolor: alpha(c, light ? 0.1 : 0.16),
              }}>
                <Icon sx={{ fontSize: 15 }} />
              </Box>
            )}
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="subtitle2" fontWeight={800} lineHeight={1} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                {item.value ?? '—'}
              </Typography>
              <Typography variant="caption" color="text.secondary" fontWeight={600} sx={{ display: 'block', lineHeight: 1.25, fontSize: 11, wordBreak: 'break-word' }}>
                {item.label}
              </Typography>
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}

/** Primary KPI — premium tile with a tinted corner wash and a lift-on-hover. */
export function SheqKpiCard({ label, value, icon: Icon, color = 'primary', status, sub, onClick }) {
  const theme = useTheme();
  const flagged = status === 'critical' || status === 'warning';
  const accentColor = status === 'critical' ? 'error' : status === 'warning' ? 'warning' : color;
  const c = theme.palette[accentColor]?.main || theme.palette.primary.main;
  const light = theme.palette.mode === 'light';
  return (
    <Card onClick={onClick} onKeyDown={(event) => { if (onClick && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onClick(); } }} tabIndex={onClick ? 0 : undefined} role={onClick ? 'button' : undefined} aria-label={onClick ? `${label}: ${value ?? '—'}` : undefined} sx={{
      ...softCard, height: '100%', cursor: onClick ? 'pointer' : 'default', position: 'relative', overflow: 'hidden',
      transition: 'transform .22s cubic-bezier(.2,.8,.2,1), box-shadow .22s ease, border-color .22s ease',
      backgroundImage: `radial-gradient(130% 150% at 105% -10%, ${alpha(c, light ? 0.09 : 0.18)}, transparent 62%)`,
      borderLeft: '3px solid', borderLeftColor: flagged ? c : alpha(c, 0.35),
      ...(onClick && {
        '&:hover': { transform: 'translateY(-3px)', borderColor: alpha(c, 0.4), boxShadow: `0 16px 30px -18px ${alpha(c, 0.5)}` },
        '&:active': { transform: 'translateY(-1px) scale(.99)' },
        '&:focus-visible': { outline: '3px solid', outlineColor: alpha(c, 0.35), outlineOffset: 2 },
      }),
    }}>
      <CardContent sx={{ p: 1.4, '&:last-child': { pb: 1.4 } }}>
        <Stack direction="row" alignItems="center" spacing={1.1}>
          {Icon && (
            <Box sx={{ width: 34, height: 34, borderRadius: 2, display: 'grid', placeItems: 'center', color: c, flexShrink: 0, bgcolor: alpha(c, light ? 0.13 : 0.2), border: '1px solid', borderColor: alpha(c, 0.22) }}>
              <Icon sx={{ fontSize: 18 }} />
            </Box>
          )}
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Typography variant="h6" fontWeight={850} lineHeight={1} letterSpacing="-0.01em" sx={{ fontVariantNumeric: 'tabular-nums' }}>{value ?? '—'}</Typography>
            <Typography variant="caption" color="text.secondary" fontWeight={650} sx={{ display: 'block', lineHeight: 1.3, mt: 0.25, wordBreak: 'break-word' }}>{label}</Typography>
            {sub && <Typography variant="caption" color="text.disabled" sx={{ display: 'block', lineHeight: 1.15, fontSize: 10.5, mt: 0.1 }}>{sub}</Typography>}
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
}

/** Secondary mini tile — same premium treatment, one size down. */
export function SheqMiniCard({ label, value, icon: Icon, color = 'primary', sub, alert, onClick, selected = false }) {
  const theme = useTheme();
  const c = theme.palette[color]?.main || theme.palette.primary.main;
  const light = theme.palette.mode === 'light';
  return (
    <Card onClick={onClick} onKeyDown={(event) => { if (onClick && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onClick(); } }} tabIndex={onClick ? 0 : undefined} role={onClick ? 'button' : undefined} aria-label={onClick ? `${label}: ${value ?? '—'}` : undefined} aria-pressed={onClick ? selected : undefined} sx={{
      ...softCard, height: '100%', minHeight: 76, cursor: onClick ? 'pointer' : 'default', position: 'relative', overflow: 'hidden',
      borderRadius: '14px !important',
      transition: 'transform .22s cubic-bezier(.2,.8,.2,1), box-shadow .22s ease, border-color .22s ease',
      backgroundImage: `linear-gradient(135deg, ${alpha(c, light ? 0.045 : 0.1)}, transparent 68%)`,
      '&::after': { content: '""', position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, bgcolor: selected ? c : 'transparent', transition: 'background-color .18s ease' },
      ...(selected && {
        borderColor: `${alpha(c, 0.38)} !important`,
        boxShadow: `0 10px 24px -18px ${alpha(c, 0.55)} !important`,
        bgcolor: alpha(c, light ? 0.035 : 0.07),
      }),
      ...(onClick && {
        '&:hover': { transform: 'translateY(-2px)', borderColor: alpha(c, 0.35), boxShadow: `0 14px 26px -16px ${alpha(c, 0.45)}` },
        '&:active': { transform: 'translateY(0) scale(.99)' },
        '&:focus-visible': { outline: '3px solid', outlineColor: alpha(c, 0.35), outlineOffset: 2 },
      }),
    }}>
      <CardContent sx={{ p: 1.35, '&:last-child': { pb: 1.35 } }}>
        <Stack direction="row" alignItems="center" spacing={1}>
          {Icon && (
            <Box sx={{ width: 34, height: 34, borderRadius: 2, display: 'grid', placeItems: 'center', color: c, flexShrink: 0, bgcolor: alpha(c, light ? 0.1 : 0.18), border: '1px solid', borderColor: alpha(c, 0.18) }}>
              <Icon sx={{ fontSize: 16 }} />
            </Box>
          )}
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Stack direction="row" alignItems="baseline" spacing={0.75}>
              <Typography variant="subtitle1" fontWeight={800} lineHeight={1} sx={{ fontVariantNumeric: 'tabular-nums' }}>{value ?? '—'}</Typography>
              {sub && <Typography variant="caption" color={alert ? 'error.main' : 'text.disabled'} sx={{ fontSize: 10.5 }}>{sub}</Typography>}
            </Stack>
            <Typography variant="caption" color="text.secondary" fontWeight={650} sx={{ display: 'block', lineHeight: 1.3, mt: 0.2, wordBreak: 'break-word' }}>{label}</Typography>
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
}

export function SheqSectionLabel({ children }) {
  return (
    <Typography variant="caption" fontWeight={800} color="text.secondary" letterSpacing="0.06em" sx={{ display: 'block', mt: 2, mb: 0.85, textTransform: 'uppercase' }}>
      {children}
    </Typography>
  );
}

export function SheqChartPanel({ title, action, height = 268, children }) {
  return (
    <Card sx={{ ...softCard, height: '100%', display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ px: 1.75, py: 1.1, background: (t) => settingsHeaderGrey(t), borderBottom: 1, borderColor: 'divider' }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
          <Typography variant="subtitle2" fontWeight={850}>{title}</Typography>
          {action}
        </Stack>
      </Box>
      <Box sx={{ flex: 1, p: 1.5, minHeight: height }}>{children}</Box>
    </Card>
  );
}

export const sheqActionBtnSx = {
  borderRadius: '6px !important',
  minWidth: 0,
  px: 1.15,
  py: 0.35,
  fontSize: 12,
  fontWeight: 700,
  lineHeight: 1.45,
  boxShadow: 'none !important',
  whiteSpace: 'nowrap',
};

/** Case action menu — one control avoids accidental clicks; shows current status. */
export function SheqCaseActionMenu({
  status,
  severity,
  showTake = false,
  showAssign = false,
  showEscalate = false,
  showOpen = true,
  onTake,
  onRespond,
  onOpen,
  onAssign,
  onEscalate,
  size = 'small',
  label = 'Actions',
}) {
  const [anchor, setAnchor] = useState(null);
  const close = () => setAnchor(null);
  const run = (fn) => (e) => { e?.stopPropagation?.(); close(); fn?.(); };

  return (
    <>
      <Button
        size={size}
        variant="outlined"
        endIcon={<ArrowDropDownIcon />}
        onClick={(e) => { e.stopPropagation(); setAnchor(e.currentTarget); }}
        sx={{ ...sheqActionBtnSx, minHeight: 28, borderColor: (t) => alpha(t.palette.divider, 0.95) }}
      >
        {label}
      </Button>
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={close} onClick={(e) => e.stopPropagation()} PaperProps={{ sx: { minWidth: 220, borderRadius: 2 } }}>
        <Box sx={{ px: 2, py: 1.25 }}>
          <Typography variant="caption" color="text.secondary" display="block">Case progress</Typography>
          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
            {status && <Chip size="small" label={pretty(status)} color="primary" variant="outlined" />}
            {severity && <Chip size="small" label={severity} color={severity === 'CRITICAL' ? 'error' : 'default'} variant="outlined" />}
          </Stack>
        </Box>
        <Divider />
        {showTake && (
          <MenuItem onClick={run(onTake)}>
            <ListItemIcon><AssignmentIndIcon fontSize="small" /></ListItemIcon>
            <ListItemText primary="Take case" secondary="Assign to yourself" />
          </MenuItem>
        )}
        {showAssign && (
          <MenuItem onClick={run(onAssign)}>
            <ListItemIcon><AssignmentIndIcon fontSize="small" /></ListItemIcon>
            <ListItemText primary="Assign" secondary="Route to a SHEQ officer" />
          </MenuItem>
        )}
        <MenuItem onClick={run(onRespond)}>
          <ListItemIcon><ReplyIcon fontSize="small" /></ListItemIcon>
          <ListItemText primary="Respond" secondary="Acknowledge or update status" />
        </MenuItem>
        {showEscalate && (
          <MenuItem onClick={run(onEscalate)}>
            <ListItemIcon><TrendingUpIcon fontSize="small" color="warning" /></ListItemIcon>
            <ListItemText primary="Escalate" secondary="Raise severity or management" />
          </MenuItem>
        )}
        {showOpen && (
          <>
            <Divider />
            <MenuItem onClick={run(onOpen)}>
              <ListItemIcon><OpenInNewIcon fontSize="small" /></ListItemIcon>
              <ListItemText primary="Open case" secondary="Full record & investigation" />
            </MenuItem>
          </>
        )}
      </Menu>
    </>
  );
}

const DESK_STATUS = { SUBMITTED: 'info', ACKNOWLEDGED: 'info', ASSIGNED: 'primary', IN_PROGRESS: 'primary', WAITING_REPORTER: 'warning', WAITING_EXTERNAL: 'warning', CONTAINED: 'info', UNDER_INVESTIGATION: 'secondary', CORRECTIVE_ACTION_REQUIRED: 'warning', PENDING_VERIFICATION: 'secondary', RESOLVED: 'success', REOPENED: 'warning' };
const DESK_SEV = { MINOR: 'default', MODERATE: 'info', SERIOUS: 'warning', CRITICAL: 'error' };

/** Inbox-style case card for the SHEQ desk — info on top, compact action bar below. */
export function SheqDeskCaseCard({
  reportNumber,
  createdAt,
  source,
  headline,
  category,
  truck,
  trailer,
  summary,
  status,
  severity,
  slaText,
  overdue = false,
  showTake = false,
  accent = null,
  onOpen,
  onTake,
  onRespond,
}) {
  const stop = (fn) => (e) => { e.stopPropagation(); fn?.(); };
  const accentColor = accent === 'critical' ? 'error.main' : accent === 'overdue' ? 'warning.main' : null;

  return (
    <Box
      sx={{
        position: 'relative',
        borderRadius: '14px',
        border: '1px solid',
        borderColor: (t) => alpha(t.palette.divider, 0.85),
        bgcolor: 'background.paper',
        overflow: 'hidden',
        transition: 'border-color .18s ease, box-shadow .18s ease, transform .18s ease',
        '&::before': { content: '""', position: 'absolute', zIndex: 1, top: 0, bottom: 0, left: 0, width: 4, bgcolor: accentColor || 'primary.main' },
        '&:hover': {
          transform: 'translateY(-1px)',
          borderColor: (t) => alpha(t.palette.primary.main, 0.3),
          boxShadow: (t) => `0 14px 30px -22px ${alpha(t.palette.common.black, 0.42)}`,
        },
      }}
    >
      <Box
        role="button"
        tabIndex={0}
        onClick={onOpen}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen?.(); } }}
        sx={{
          px: { xs: 1.5, sm: 2.25 },
          py: { xs: 1.4, sm: 1.65 },
          cursor: 'pointer',
          '&:hover .sheq-desk-open-hint': { color: 'primary.main' },
        }}
      >
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 1, sm: 1.5 }} justifyContent="space-between" alignItems={{ sm: 'flex-start' }}>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Stack direction="row" spacing={1} alignItems="baseline" flexWrap="wrap" useFlexGap>
              <Typography variant="body2" fontWeight={850} color="primary.main" sx={{ fontSize: 13.5, letterSpacing: '-0.01em' }}>{reportNumber}</Typography>
              <Typography variant="caption" color="text.secondary">{createdAt}</Typography>
              {source && <Typography variant="caption" color="text.disabled">· {source}</Typography>}
            </Stack>
            <Typography variant="subtitle1" fontWeight={850} sx={{ mt: 0.6, lineHeight: 1.3, wordBreak: 'break-word', letterSpacing: '-0.015em' }}>
              {headline}
            </Typography>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
              {truck && <Chip size="small" label={truck} color="primary" variant="outlined" sx={{ height: 24, fontWeight: 800, fontSize: 11.5 }} />}
              {trailer && <Chip size="small" label={`Trailer ${trailer}`} variant="outlined" sx={{ height: 24, fontWeight: 700, fontSize: 11.5 }} />}
              {category && headline?.toLowerCase() !== category.toLowerCase() && (
                <Chip size="small" label={category} color={severity === 'CRITICAL' ? 'error' : 'default'} sx={{ height: 24, fontWeight: 700, fontSize: 11.5 }} />
              )}
            </Stack>
            {summary && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.65, fontSize: 12.5, lineHeight: 1.45 }}>
                {summary}
              </Typography>
            )}
          </Box>
          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap alignItems="center" sx={{ flexShrink: 0 }}>
            <Chip size="small" label={pretty(status)} sx={sheqChipSx(DESK_STATUS[status])} />
            <Chip size="small" label={severity} sx={sheqChipSx(DESK_SEV[severity])} />
            <Typography variant="caption" fontWeight={800} color={overdue ? 'error.main' : 'text.secondary'} sx={{ ml: 0.25, whiteSpace: 'nowrap' }}>
              {slaText}
            </Typography>
          </Stack>
        </Stack>
      </Box>
      <Stack
        direction="row"
        alignItems="center"
        spacing={0.75}
        flexWrap="wrap"
        useFlexGap
        onClick={(e) => e.stopPropagation()}
        sx={{
          px: { xs: 1.5, sm: 2.25 },
          py: 1,
          borderTop: '1px solid',
          borderColor: (t) => alpha(t.palette.divider, 0.7),
          bgcolor: 'background.paper',
        }}
      >
        {showTake && (
          <Button variant="contained" size="small" startIcon={<AssignmentIndIcon sx={{ fontSize: '15px !important' }} />} onClick={stop(onTake)} sx={{ ...sheqActionBtnSx, minHeight: 30, px: 1.5 }}>
            Take case
          </Button>
        )}
        <Button variant={showTake ? 'outlined' : 'contained'} size="small" startIcon={<ReplyIcon sx={{ fontSize: '15px !important' }} />} onClick={stop(onRespond)} sx={{ ...sheqActionBtnSx, minHeight: 30, px: 1.5 }}>
          Respond
        </Button>
        <Box sx={{ flex: 1, minWidth: 8 }} />
        <Button
          variant="text"
          size="small"
          endIcon={<OpenInNewIcon sx={{ fontSize: '15px !important' }} />}
          onClick={stop(onOpen)}
          className="sheq-desk-open-hint"
          sx={{ ...sheqActionBtnSx, minHeight: 30, color: 'text.secondary', fontWeight: 700 }}
        >
          Open case
        </Button>
      </Stack>
    </Box>
  );
}

export function SheqDeskCaseList({ rows, emptyMessage = 'No cases in this queue.', renderCard }) {
  if (!rows.length) {
    return (
      <Box sx={{ px: 2, py: 3 }}>
        <Typography variant="body2" color="text.secondary" textAlign="center">{emptyMessage}</Typography>
      </Box>
    );
  }
  return (
    <Stack spacing={1.1} sx={{ p: { xs: 1.25, sm: 1.5 }, maxHeight: 580, overflow: 'auto', bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.012 : 0.025) }}>
      {rows.map((row) => renderCard(row))}
    </Stack>
  );
}

export function SheqQueueTabs({ tabs, value, onChange, action }) {
  return (
    <Box sx={{ px: { xs: 1.25, sm: 1.75 }, borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="stretch" spacing={1}>
        <Stack direction="row" sx={{ overflowX: 'auto', flex: 1, minWidth: 0, '&::-webkit-scrollbar': { display: 'none' }, scrollbarWidth: 'none' }}>
          {tabs.map((tab) => {
            const active = value === tab.key;
            const flagged = tab.count > 0 && (tab.key === 'critical' || tab.key === 'overdue' || tab.key === 'unassigned');
            return (
              <Box
                key={tab.key}
                component="button"
                type="button"
                onClick={() => onChange(tab.key)}
                sx={{
                  border: 0,
                  borderBottom: '2px solid',
                  borderColor: active ? 'primary.main' : 'transparent',
                  cursor: 'pointer',
                  bgcolor: 'transparent',
                  color: active ? 'text.primary' : 'text.secondary',
                  borderRadius: 0,
                  px: { xs: 1.25, sm: 1.75 },
                  py: 1.2,
                  minWidth: 'max-content',
                  font: 'inherit',
                  mb: '-1px',
                  transition: 'color .15s ease, border-color .15s ease',
                  '&:hover': { color: 'text.primary', bgcolor: (t) => alpha(t.palette.primary.main, 0.045) },
                  '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 },
                }}
              >
                <Stack direction="row" alignItems="center" spacing={0.75}>
                  <Typography variant="body2" fontWeight={active ? 800 : 600} letterSpacing="-0.01em" sx={{ lineHeight: 1.2 }}>
                    {tab.label}
                  </Typography>
                  {tab.count != null && (
                    <Box component="span" sx={{
                      px: 0.65,
                      py: 0.05,
                      borderRadius: 0.75,
                      fontSize: 10.5,
                      fontWeight: 800,
                      lineHeight: 1.45,
                      fontVariantNumeric: 'tabular-nums',
                      bgcolor: (t) => alpha(flagged && !active ? t.palette.error.main : t.palette.primary.main, active ? 0.14 : 0.08),
                      color: flagged && !active ? 'error.main' : active ? 'primary.main' : 'text.secondary',
                    }}>
                      {tab.count}
                    </Box>
                  )}
                </Stack>
              </Box>
            );
          })}
        </Stack>
        {action && <Box sx={{ flexShrink: 0, display: 'flex', alignItems: 'center', py: 0.35 }}>{action}</Box>}
      </Stack>
    </Box>
  );
}

/** Case detail tabs — same visual language as desk queue tabs. */
export function SheqCaseTabs({ tabs, value, onChange }) {
  return (
    <Card sx={{ overflow: 'hidden', borderRadius: 2 }}>
      <Box sx={{ px: { xs: 0.5, sm: 1 }, borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
        <Stack direction="row" sx={{ overflowX: 'auto', '&::-webkit-scrollbar': { display: 'none' }, scrollbarWidth: 'none' }}>
          {tabs.map((tab) => {
            const active = value === tab.key;
            const Icon = tab.icon;
            return (
              <Box
                key={tab.key}
                component="button"
                type="button"
                onClick={() => onChange(tab.key)}
                sx={{
                  border: 0,
                  borderBottom: '2px solid',
                  borderColor: active ? 'primary.main' : 'transparent',
                  cursor: 'pointer',
                  bgcolor: 'transparent',
                  color: active ? 'text.primary' : 'text.secondary',
                  borderRadius: 0,
                  px: { xs: 1.1, sm: 1.5 },
                  py: 1.1,
                  minWidth: 'max-content',
                  font: 'inherit',
                  mb: '-1px',
                  '&:hover': { color: 'text.primary', bgcolor: (t) => alpha(t.palette.primary.main, 0.04) },
                }}
              >
                <Stack direction="row" alignItems="center" spacing={0.75}>
                  {Icon && <Icon sx={{ fontSize: 17, opacity: active ? 1 : 0.72 }} />}
                  <Typography variant="body2" fontWeight={active ? 800 : 600}>{tab.label}</Typography>
                  {tab.count != null && (
                    <Box component="span" sx={{
                      px: 0.55, py: 0.05, borderRadius: 0.75, fontSize: 10, fontWeight: 800,
                      bgcolor: (t) => alpha(t.palette.primary.main, active ? 0.14 : 0.08),
                      color: active ? 'primary.main' : 'text.secondary',
                    }}>
                      {tab.count}
                    </Box>
                  )}
                </Stack>
              </Box>
            );
          })}
        </Stack>
      </Box>
    </Card>
  );
}

/** Full investigation step picker — Not started / Investigating / Complete. */
export function SheqInvestigationStatusSelect({ status, onApply, busy = false }) {
  const uiStatus = investigationUiStatus(status);
  const [selected, setSelected] = useState(uiStatus);
  useEffect(() => { setSelected(investigationUiStatus(status)); }, [status]);
  const legacy = ['PENDING_APPROVAL', 'APPROVED', 'REJECTED'].includes(status);

  return (
    <Box sx={{ mt: 1.5, p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'divider', bgcolor: (t) => alpha(t.palette.primary.main, 0.03) }}>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
        Current step: <strong>{investigationStepLabel(status)}</strong>
        {legacy && ' (legacy approval status — pick a step below to continue)'}
      </Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'flex-start' }}>
        <TextField
          select
          fullWidth
          size="small"
          label="Investigation step"
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
          helperText="Choose where this investigation is — no separate approval step."
        >
          {INVESTIGATION_STEPS.map((s) => (
            <MenuItem key={s.value} value={s.value}>
              <ListItemText primary={s.label} secondary={s.description} primaryTypographyProps={{ fontWeight: 700 }} />
            </MenuItem>
          ))}
        </TextField>
        <Button
          variant="contained"
          size="small"
          disabled={busy || selected === uiStatus}
          onClick={() => onApply?.(selected)}
          sx={{ whiteSpace: 'nowrap', minWidth: { sm: 120 }, mt: { xs: 0, sm: 0.25 } }}
        >
          {busy ? 'Saving…' : 'Update step'}
        </Button>
      </Stack>
    </Box>
  );
}

/** Pick a workflow step from a dropdown, then confirm — avoids accidental status clicks. */
export function SheqWorkflowStepSelect({ currentStatus, nextSteps = [], onAdvance, label = 'Next step', confirmLabel = 'Apply step' }) {
  const [step, setStep] = useState('');
  if (!nextSteps.length) return null;
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ mt: 1 }}>
      {currentStatus && <Chip size="small" color="secondary" label={pretty(currentStatus)} sx={{ alignSelf: { xs: 'flex-start', sm: 'center' } }} />}
      <TextField
        select
        size="small"
        label={label}
        value={step}
        onChange={(e) => setStep(e.target.value)}
        sx={{ minWidth: { sm: 220 }, flex: 1 }}
      >
        <MenuItem value=""><em>Select next step…</em></MenuItem>
        {nextSteps.map((s) => <MenuItem key={s} value={s}>{pretty(s)}</MenuItem>)}
      </TextField>
      <Button variant="contained" size="small" disabled={!step} onClick={() => { onAdvance?.(step); setStep(''); }} sx={{ whiteSpace: 'nowrap' }}>
        {confirmLabel}
      </Button>
    </Stack>
  );
}

// `columnWidths` (percentages summing to 100) locks column proportions.
// Set `wrapCells` when cells contain multi-line text (descriptions, titles).
export function SheqDeskTable({ headers, columnWidths, rows, renderRow, emptyMessage = 'No records found.', maxHeight, onRowClick, getRowSx, wrapCells = true }) {
  const cellSx = columnWidths ? {
    whiteSpace: wrapCells ? 'normal' : 'nowrap',
    wordBreak: wrapCells ? 'break-word' : undefined,
    overflow: wrapCells ? 'visible' : 'hidden',
    textOverflow: wrapCells ? undefined : 'ellipsis',
    verticalAlign: wrapCells ? 'top' : 'middle',
    py: wrapCells ? 1.35 : 1.15,
    lineHeight: 1.45,
  } : undefined;

  const headerCellSx = columnWidths?.map((w) => (wrapCells ? { minWidth: w, width: w } : { width: w }));

  return (
    <TableContainer sx={{ ...(maxHeight ? { maxHeight, overflow: 'auto' } : {}), overflowX: 'auto', bgcolor: (t) => settingsPanelGrey(t) }}>
      <Table stickyHeader size="small" sx={{ ...sheqTableSx, ...(columnWidths ? { tableLayout: wrapCells ? 'auto' : 'fixed', width: '100%', minWidth: wrapCells ? 720 : undefined } : {}) }}>
        <TableHead>
          <TableRow>{headers.map((h, i) => <TableCell key={h} sx={headerCellSx?.[i]}>{h}</TableCell>)}</TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => (
            <TableRow
              key={row.id}
              hover
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              sx={{
                ...(onRowClick ? { cursor: 'pointer' } : {}),
                ...(getRowSx?.(row) || {}),
              }}
            >
              {renderRow(row).map((cell, i) => <TableCell key={`${row.id}-${i}`} sx={cellSx}>{cell}</TableCell>)}
            </TableRow>
          ))}
          {!rows.length && (
            <TableRow>
              <TableCell colSpan={headers.length}>
                <Typography variant="body2" color="text.secondary" sx={{ py: 2.5, textAlign: 'center' }}>{emptyMessage}</Typography>
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

/** Premium in-app dialog — replaces window.prompt() in SHEQ flows. */
export function SheqFormDialog({
  open, title, warning, warningSeverity = 'warning', onClose, onSubmit, submitLabel = 'Save',
  submitColor = 'primary', disableSubmit, children, loading,
}) {
  return (
    <Dialog open={open} onClose={() => !loading && onClose?.()} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
      <DialogTitle sx={sheqDialogTitleSx}>{title}</DialogTitle>
      <DialogContent dividers>
        {warning && <Alert severity={warningSeverity} sx={{ mb: 1.5 }}>{warning}</Alert>}
        {children}
      </DialogContent>
      <DialogActions sx={{ px: 2, py: 1 }}>
        <Button onClick={onClose} disabled={loading}>Cancel</Button>
        <Button variant="contained" color={submitColor} onClick={onSubmit} disabled={loading || disableSubmit}>
          {loading ? 'Saving…' : submitLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export const ROOT_CAUSE_CATEGORIES = [
  'HUMAN_ERROR', 'PROCEDURE_NOT_FOLLOWED', 'EQUIPMENT_FAILURE',
  'MANAGEMENT_SYSTEM_WEAKNESS', 'ENVIRONMENTAL', 'OTHER',
];

const TRANSITION_WARNINGS = {
  REJECTED: { severity: 'error', text: 'This case will be rejected. Your reason is saved and shown to the reporter.' },
  REOPENED: { severity: 'warning', text: 'This case will reopen. Explain why it cannot stay closed.' },
  WAITING_REPORTER: { severity: 'info', text: 'The case will wait on the reporter. Tell them exactly what you need.' },
  CANCELLED: { severity: 'warning', text: 'This case will be cancelled. The reason is recorded in the audit trail.' },
};

export function transitionWarning(status) {
  return TRANSITION_WARNINGS[status] || { severity: 'info', text: 'Add a clear reason for this status change.' };
}

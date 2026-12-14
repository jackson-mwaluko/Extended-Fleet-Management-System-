/*
 * The ICT Operations page kit, in the same style as the ICT dashboard and the
 * Stores & Procurement pages: a banner card at the top, tinted figure tiles,
 * rounded content cards, modern tables and pill filters. Every ICT page is
 * built from these, so changing them here restyles the whole module. Text
 * sizes are plain numbers from TYPE so they follow the Text size setting.
 */
import {
  Box, Card, Chip, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import DevicesIcon from '@mui/icons-material/DevicesOtherOutlined';
import LaptopIcon from '@mui/icons-material/LaptopMacOutlined';
import RouterIcon from '@mui/icons-material/RouterOutlined';
import ShieldIcon from '@mui/icons-material/ShieldOutlined';
import InfoIcon from '@mui/icons-material/InfoOutlined';
import { useSheqCharts, sheqChipSx } from '../sheq/_ui.jsx';
import { Stat, StatRow, StoresBanner } from '../workshop/StoresDashboard.jsx';
import { TYPE } from '../../theme/typeScale.js';
import { FieldTheme } from '../../components/common/FormShell.jsx';

/** A rounded content card (tables, filters, forms). */
export const ictPanelSx = {
  borderRadius: '18px',
  border: 1,
  borderColor: 'divider',
  bgcolor: 'background.paper',
  boxShadow: 'none',
  backgroundImage: 'none',
  overflow: 'hidden',
};

export const ictPageSx = {
  '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } },
  animation: 'fleetopsFadeUp .42s ease both',
  '& .MuiCard-root': {
    borderRadius: '18px',
    border: '1px solid',
    borderColor: 'divider',
    boxShadow: 'none',
    backgroundImage: 'none',
  },
  '& .MuiOutlinedInput-root': { borderRadius: '10px' },
  '& .MuiButton-root': { borderRadius: '10px', textTransform: 'none', fontWeight: 800 },
  '& .MuiToggleButton-root': { borderRadius: '10px' },
};

/** A header or toolbar button. */
export const ictActionBtnSx = {
  borderRadius: '10px !important',
  minWidth: 0,
  px: 1.5,
  fontWeight: 800,
  textTransform: 'none',
  boxShadow: 'none !important',
  whiteSpace: 'nowrap',
};

export const ictChipSx = sheqChipSx;
export const useIctCharts = useSheqCharts;

/** The ICT scene drawn faintly in the banner. */
const ICT_SCENE = (
  <>
    <RouterIcon sx={{ fontSize: 36 }} />
    <LaptopIcon sx={{ fontSize: 72 }} />
    <ShieldIcon sx={{ fontSize: 34 }} />
  </>
);

/** The header card of an ICT page: icon, title, a line under it, and the page's actions. */
export function IctBanner({ icon = DevicesIcon, title, subtitle, actions = null }) {
  return <StoresBanner icon={icon} title={title} subtitle={subtitle} actions={actions} scene={ICT_SCENE} />;
}

/** The banner with the gap under it, for pages that keep their own wrapper. */
export function IctPageHeader({ icon, title, subtitle, action }) {
  return (
    <Box sx={{ mb: 1.5 }}>
      <IctBanner icon={icon || DevicesIcon} title={title} subtitle={subtitle} actions={action} />
    </Box>
  );
}

/** An ICT page: the banner, then the page's content. */
export function IctShell({ title, subtitle, action, icon, children }) {
  return (
    <Box sx={ictPageSx}>
      <Box sx={{ mb: 1.5 }}>
        <IctBanner icon={icon || DevicesIcon} title={title} subtitle={subtitle} actions={action} />
      </Box>
      {/* Filter-row and form field labels at the shared body size */}
      <FieldTheme>{children}</FieldTheme>
    </Box>
  );
}

/** A row of figure tiles. */
export { StatRow as IctStatRow };

/** A figure tile: icon, label, number and a line under it; clickable when it filters the page. */
export function IctMiniCard({ label, value, icon, color = 'primary', sub, alert, onClick, selected = false }) {
  return (
    <Stat
      icon={icon || InfoIcon}
      tone={alert ? 'error' : color}
      label={label}
      value={value ?? '—'}
      selected={selected}
      onClick={onClick}
      foot={sub ? <Typography color={alert ? 'error.main' : 'text.secondary'} sx={{ fontSize: TYPE.small }}>{sub}</Typography> : null}
    />
  );
}

/** A strip of small figures without icons. Items are { label, value, sub, alert }. */
export function IctStatStrip({ items, sx }) {
  const theme = useTheme();
  return (
    <Box sx={{ display: 'grid', gap: 1.5, mb: 1.5, gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', ...sx }}>
      {items.map((item) => {
        const c = item.alert ? theme.palette.error.main : theme.palette.primary.main;
        return (
          <Box key={item.label} sx={{ borderRadius: '14px', border: 1, borderColor: alpha(c, 0.22), bgcolor: alpha(c, 0.05), px: 1.75, py: 1.25 }}>
            <Typography color="text.secondary" sx={{ fontSize: TYPE.small, fontWeight: 700 }}>{item.label}</Typography>
            <Stack direction="row" alignItems="baseline" spacing={0.75}>
              <Typography sx={{ fontSize: TYPE.section + 4, fontWeight: 900, lineHeight: 1.25, fontVariantNumeric: 'tabular-nums', color: item.alert ? 'error.main' : 'text.primary' }}>
                {item.value ?? '—'}
              </Typography>
              {item.sub && <Typography color="text.secondary" sx={{ fontSize: TYPE.tiny }}>{item.sub}</Typography>}
            </Stack>
          </Box>
        );
      })}
    </Box>
  );
}

/** A small heading between sections. */
export function IctSectionLabel({ children }) {
  return (
    <Typography color="text.secondary" sx={{ display: 'block', mt: 2, mb: 1, fontSize: TYPE.small, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase' }}>
      {children}
    </Typography>
  );
}

/** A content card with a title, an optional icon, hint and action. */
export function IctCard({ icon: Icon, title, hint, action, children, sx }) {
  return (
    <Card sx={{ ...ictPanelSx, p: 2.25, height: '100%', boxSizing: 'border-box', overflow: 'visible', ...sx }}>
      {(title || action) && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} alignItems={{ sm: 'center' }} sx={{ mb: 1.75 }}>
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
            {Icon && <Box sx={{ width: 34, height: 34, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'primary.main', flexShrink: 0 }}><Icon fontSize="small" /></Box>}
            <Box sx={{ minWidth: 0 }}>
              {title && <Typography fontWeight={850} sx={{ fontSize: TYPE.section }}>{title}</Typography>}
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

/** A chart card: title, an action, and a chart area of at least `height`. */
export function IctChartPanel({ title, action, height = 268, children, icon: Icon }) {
  return (
    <Card sx={{ ...ictPanelSx, p: 2.25, height: '100%', boxSizing: 'border-box', display: 'flex', flexDirection: 'column' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ mb: 1.25, minHeight: 32 }}>
        <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
          {Icon && <Box sx={{ width: 32, height: 32, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'primary.main', flexShrink: 0 }}><Icon fontSize="small" /></Box>}
          <Typography fontWeight={850} sx={{ fontSize: TYPE.section }}>{title}</Typography>
        </Stack>
        {action}
      </Stack>
      <Box sx={{ flex: 1, minHeight: height }}>{children}</Box>
    </Card>
  );
}

/** Filter pills with counts. Tabs are { key, label, count }. */
export function IctQueueTabs({ tabs, value, onChange, action }) {
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider' }}>
      <Stack direction="row" spacing={1} sx={{ flex: 1, minWidth: 0, flexWrap: 'wrap', rowGap: 1 }}>
        {tabs.map((tab) => {
          const on = value === tab.key;
          const flagged = tab.count > 0 && ['critical', 'overdue', 'unassigned'].includes(tab.key);
          return (
            <Chip
              key={tab.key}
              clickable
              onClick={() => onChange(tab.key)}
              aria-pressed={on}
              label={(
                <Stack direction="row" spacing={0.75} alignItems="center">
                  <span>{tab.label}</span>
                  {tab.count != null && (
                    <Box component="span" sx={{ minWidth: 20, px: 0.6, borderRadius: '6px', fontSize: TYPE.small, fontWeight: 800, textAlign: 'center', fontVariantNumeric: 'tabular-nums', bgcolor: on ? 'rgba(255,255,255,.25)' : (t) => alpha(flagged ? t.palette.error.main : t.palette.primary.main, tab.count ? 0.14 : 0.06), color: on ? 'inherit' : flagged ? 'error.main' : tab.count ? 'primary.main' : 'text.secondary' }}>
                      {tab.count}
                    </Box>
                  )}
                </Stack>
              )}
              sx={{ height: 32, borderRadius: '8px', fontWeight: 700, fontSize: TYPE.body, ...(on ? { bgcolor: 'primary.main', color: 'primary.contrastText', '&:hover': { bgcolor: 'primary.dark' } } : { bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' }) }}
            />
          );
        })}
      </Stack>
      {action && <Box sx={{ flexShrink: 0 }}>{action}</Box>}
    </Stack>
  );
}

const tableSx = {
  '& .MuiTableHead-root .MuiTableCell-root': {
    fontSize: TYPE.tiny,
    fontWeight: 800,
    letterSpacing: '0.05em',
    textTransform: 'uppercase',
    color: 'text.secondary',
    bgcolor: (t) => (t.palette.mode === 'light' ? '#f6f7f9' : alpha(t.palette.common.white, 0.05)),
    borderBottom: 0,
    py: 1.25,
    whiteSpace: 'nowrap',
  },
  '& .MuiTableHead-root .MuiTableCell-root:first-of-type': { borderTopLeftRadius: 8, borderBottomLeftRadius: 8 },
  '& .MuiTableHead-root .MuiTableCell-root:last-of-type': { borderTopRightRadius: 8, borderBottomRightRadius: 8 },
  '& .MuiTableBody-root .MuiTableCell-root': {
    fontSize: TYPE.body,
    py: 1.25,
    borderColor: (t) => alpha(t.palette.divider, 0.5),
    verticalAlign: 'middle',
    fontVariantNumeric: 'tabular-nums',
  },
  '& .MuiTableBody-root .MuiTableRow-root:hover': {
    bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'light' ? 0.035 : 0.07),
  },
};

/** A modern table: headers, optional column widths, and a renderRow that returns the cells. */
export function IctDeskTable({ headers, columnWidths, rows, renderRow, emptyMessage = 'No records found.', maxHeight, onRowClick, getRowSx, wrapCells = true }) {
  const cellSx = columnWidths ? {
    whiteSpace: wrapCells ? 'normal' : 'nowrap',
    wordBreak: wrapCells ? 'break-word' : undefined,
    overflow: wrapCells ? 'visible' : 'hidden',
    textOverflow: wrapCells ? undefined : 'ellipsis',
    verticalAlign: wrapCells ? 'top' : 'middle',
    lineHeight: 1.45,
  } : undefined;
  const headerCellSx = columnWidths?.map((w) => (wrapCells ? { minWidth: w, width: w } : { width: w }));
  return (
    <TableContainer sx={{ px: 1.5, py: 1, ...(maxHeight ? { maxHeight, overflow: 'auto' } : {}), overflowX: 'auto' }}>
      <Table stickyHeader size="small" sx={{ ...tableSx, ...(columnWidths ? { tableLayout: wrapCells ? 'auto' : 'fixed', width: '100%', minWidth: wrapCells ? 720 : undefined } : {}) }}>
        <TableHead>
          <TableRow>{headers.map((h, i) => <TableCell key={h || i} sx={headerCellSx?.[i]}>{h}</TableCell>)}</TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => (
            <TableRow
              key={row.id}
              hover
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              sx={{ ...(onRowClick ? { cursor: 'pointer' } : {}), ...(getRowSx?.(row) || {}) }}
            >
              {renderRow(row).map((cell, i) => <TableCell key={`${row.id}-${i}`} sx={cellSx}>{cell}</TableCell>)}
            </TableRow>
          ))}
          {!rows.length && (
            <TableRow>
              <TableCell colSpan={headers.length}>
                <Typography color="text.secondary" sx={{ py: 3, textAlign: 'center', fontSize: TYPE.body }}>{emptyMessage}</Typography>
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

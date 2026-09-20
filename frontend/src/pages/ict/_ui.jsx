import { Box, Card, CardContent, Stack, Typography } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import {
  SheqPageHeader,
  SheqSectionLabel,
  SheqChartPanel,
  SheqDeskTable,
  SheqQueueTabs,
  useSheqCharts,
  sheqChipSx,
  sheqActionBtnSx,
} from '../sheq/_ui.jsx';

/** Flat enterprise panel — no pill rounding. */
export const ictPanelSx = {
  borderRadius: '6px',
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.divider, 0.9),
  bgcolor: 'background.paper',
  boxShadow: 'none',
  backgroundImage: 'none',
  overflow: 'hidden',
};

export const ictPageSx = {
  '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } },
  animation: 'fleetopsFadeUp .42s ease both',
  '& .MuiCard-root': {
    borderRadius: '6px !important',
    border: '1px solid',
    borderColor: (t) => alpha(t.palette.divider, 0.9),
    boxShadow: 'none !important',
    backgroundImage: 'none',
  },
  '& .MuiOutlinedInput-root': { borderRadius: '6px' },
  '& .MuiButton-root': { borderRadius: '6px', textTransform: 'none', fontWeight: 700 },
  '& .MuiChip-root': { borderRadius: '4px' },
};

export function IctStatStrip({ items, sx }) {
  return (
    <Box sx={{ ...ictPanelSx, display: 'flex', flexWrap: 'wrap', mb: 1.25, ...sx }}>
      {items.map((item, i) => (
        <Box
          key={item.label}
          sx={{
            flex: '1 1 0', minWidth: 88, px: 1.15, py: 0.55,
            borderRight: i < items.length - 1 ? 1 : 0, borderColor: 'divider',
          }}
        >
          <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10, fontWeight: 650, textTransform: 'uppercase', letterSpacing: '0.04em', display: 'block', lineHeight: 1.2 }}>
            {item.label}
          </Typography>
          <Stack direction="row" alignItems="baseline" spacing={0.5}>
            <Typography variant="body2" fontWeight={800} sx={{ fontVariantNumeric: 'tabular-nums', fontSize: 15, lineHeight: 1.2, color: item.alert ? 'error.main' : 'text.primary' }}>
              {item.value ?? '—'}
            </Typography>
            {item.sub && <Typography variant="caption" color="text.disabled" sx={{ fontSize: 10 }}>{item.sub}</Typography>}
          </Stack>
        </Box>
      ))}
    </Box>
  );
}

export function IctShell({ title, subtitle, action, icon, children }) {
  return (
    <Box sx={ictPageSx}>
      <SheqPageHeader icon={icon} title={title} subtitle={subtitle} action={action} />
      {children}
    </Box>
  );
}

/** Compact flat KPI tile — no softCard pill rounding. */
export function IctMiniCard({ label, value, icon: Icon, color = 'primary', sub, alert, onClick }) {
  const theme = useTheme();
  const c = theme.palette[color]?.main || theme.palette.primary.main;
  const light = theme.palette.mode === 'light';
  return (
    <Card
      onClick={onClick}
      sx={{
        ...ictPanelSx,
        height: '100%',
        cursor: onClick ? 'pointer' : 'default',
        borderLeft: '3px solid',
        borderLeftColor: alert ? c : alpha(c, 0.35),
        transition: 'border-color .15s ease, bgcolor .15s ease',
        ...(onClick && { '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.03), borderColor: alpha(c, 0.35) } }),
      }}
    >
      <CardContent sx={{ p: 1.25, '&:last-child': { pb: 1.25 } }}>
        <Stack direction="row" alignItems="center" spacing={1}>
          {Icon && (
            <Box sx={{ width: 28, height: 28, borderRadius: '6px', display: 'grid', placeItems: 'center', color: c, flexShrink: 0, bgcolor: alpha(c, light ? 0.1 : 0.18), border: '1px solid', borderColor: alpha(c, 0.2) }}>
              <Icon sx={{ fontSize: 15 }} />
            </Box>
          )}
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Stack direction="row" alignItems="baseline" spacing={0.75}>
              <Typography variant="subtitle1" fontWeight={800} lineHeight={1} sx={{ fontVariantNumeric: 'tabular-nums' }}>{value ?? '—'}</Typography>
              {sub && <Typography variant="caption" color={alert ? 'error.main' : 'text.disabled'} sx={{ fontSize: 10.5 }}>{sub}</Typography>}
            </Stack>
            <Typography variant="caption" color="text.secondary" fontWeight={650} sx={{ display: 'block', lineHeight: 1.25, mt: 0.2 }}>{label}</Typography>
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
}

export {
  SheqSectionLabel as IctSectionLabel,
  SheqChartPanel as IctChartPanel,
  SheqDeskTable as IctDeskTable,
  SheqQueueTabs as IctQueueTabs,
  useSheqCharts as useIctCharts,
  sheqChipSx as ictChipSx,
  sheqActionBtnSx as ictActionBtnSx,
};

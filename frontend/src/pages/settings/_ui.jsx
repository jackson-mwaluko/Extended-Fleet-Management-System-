import { Box, Card, CardContent, Stack, Typography, Paper } from '@mui/material';
import { alpha } from '@mui/material/styles';

export const settingsPageSx = {
  '& .MuiCard-root:not(.settings-hero):not(.fleetops-hero)': {
    borderRadius: 3,
    border: '1px solid',
    borderColor: (t) => alpha(t.palette.text.primary, t.palette.mode === 'light' ? 0.08 : 0.12),
    boxShadow: (t) => t.fleetops?.shadow?.low || 'none',
    backgroundImage: 'none',
  },
  '& .MuiOutlinedInput-root': { borderRadius: '12px' },
  '& .MuiButton-root': { borderRadius: '12px', textTransform: 'none', fontWeight: 700 },
  '& .MuiChip-root': { borderRadius: '9px' },
};

export const settingsTableSx = {
  '& .MuiTableHead-root .MuiTableCell-root': {
    position: 'sticky',
    top: 0,
    zIndex: 2,
    fontWeight: 800,
    fontSize: 12.5,
    py: 1,
    bgcolor: (t) => alpha(t.palette.info.main, t.palette.mode === 'light' ? 0.15 : 0.24),
    boxShadow: (t) => `0 1px 0 ${alpha(t.palette.info.main, 0.2)}`,
  },
  '& .MuiTableBody-root .MuiTableCell-root': {
    py: 0.85,
    borderColor: (t) => alpha(t.palette.divider, 0.55),
  },
};

export const settingsPanelGrey = (t) => (t.palette.mode === 'light' ? t.palette.grey[50] : alpha(t.palette.common.white, 0.04));

export const settingsHeaderGrey = (t) => (t.palette.mode === 'light'
  ? `linear-gradient(180deg, ${t.palette.grey[100]}, ${t.palette.grey[200]})`
  : `linear-gradient(180deg, ${alpha(t.palette.grey[800], 0.95)}, ${alpha(t.palette.grey[900], 0.98)})`);

export function SettingsIconBadge({ icon: Icon, color = 'primary', size = 40 }) {
  const paletteColor = color === 'muted' ? null : color;
  return (
    <Box sx={{
      width: size, height: size, borderRadius: 2.5, display: 'grid', placeItems: 'center', flexShrink: 0,
      color: paletteColor ? `${paletteColor}.main` : 'text.secondary',
      bgcolor: (t) => (paletteColor && t.palette[paletteColor]?.main
        ? alpha(t.palette[paletteColor].main, 0.14)
        : alpha(t.palette.text.primary, t.palette.mode === 'light' ? 0.08 : 0.14)),
    }}>
      <Icon fontSize="small" />
    </Box>
  );
}

export function SettingsSection({ title, subtitle, icon: Icon, children, action, accent = 'primary', dense = false }) {
  return (
    <Card sx={{ height: '100%', overflow: 'hidden' }}>
      <Box sx={{ px: dense ? 2 : 2.25, py: dense ? 1.35 : 1.6, background: settingsHeaderGrey, borderBottom: 1, borderColor: 'divider' }}>
        <Stack direction="row" spacing={1.25} alignItems="center" justifyContent="space-between">
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
            {Icon && <SettingsIconBadge icon={Icon} color={accent} />}
            <Box sx={{ minWidth: 0 }}>
              <Typography fontWeight={850} lineHeight={1.2}>{title}</Typography>
              {subtitle && <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25 }}>{subtitle}</Typography>}
            </Box>
          </Stack>
          {action}
        </Stack>
      </Box>
      <CardContent sx={{ p: dense ? 2 : 2.25, '&:last-child': { pb: dense ? 2 : 2.25 } }}>{children}</CardContent>
    </Card>
  );
}

export function SettingsTabShell({ tabs, value, onChange }) {
  return (
    <Paper variant="outlined" sx={{ mb: 2.5, borderRadius: 3, overflow: 'hidden' }}>
      <Box sx={{ px: 1, borderBottom: 1, borderColor: 'divider', bgcolor: (t) => settingsPanelGrey(t) }}>
        <Stack direction="row" spacing={0.5} sx={{ overflowX: 'auto', py: 0.5 }}>
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = value === tab.key;
            return (
              <Box
                key={tab.key}
                component="button"
                type="button"
                onClick={() => onChange(null, tab.key)}
                sx={{
                  border: 0, cursor: 'pointer', bgcolor: active ? 'background.paper' : 'transparent',
                  color: active ? 'primary.main' : 'text.secondary',
                  borderRadius: 2.5, px: 1.75, py: 1.1, minWidth: 'max-content',
                  boxShadow: active ? 1 : 0, font: 'inherit',
                  '&:hover': { bgcolor: active ? 'background.paper' : 'action.hover' },
                }}
              >
                <Stack direction="row" spacing={0.85} alignItems="center">
                  {Icon && <Icon sx={{ fontSize: 18 }} />}
                  <Typography variant="body2" fontWeight={active ? 800 : 600}>{tab.label}</Typography>
                </Stack>
              </Box>
            );
          })}
        </Stack>
      </Box>
    </Paper>
  );
}

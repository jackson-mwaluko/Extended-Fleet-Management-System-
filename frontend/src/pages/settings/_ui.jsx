import { Box, Card, CardContent, Stack, Typography, Paper } from '@mui/material';
import { alpha } from '@mui/material/styles';

export const settingsPageSx = {
  '& .MuiCard-root:not(.settings-hero):not(.fleetops-hero)': {
    borderRadius: '20px',
    border: '1px solid',
    borderColor: (t) => alpha(t.palette.text.primary, t.palette.mode === 'light' ? 0.08 : 0.12),
    boxShadow: (t) => t.fleetops?.shadow?.low || 'none',
    backgroundImage: 'none',
  },
  '& .MuiOutlinedInput-root': { borderRadius: '12px' },
  '& .MuiButton-root': { borderRadius: '12px', textTransform: 'none', fontWeight: 700 },
  '& .MuiChip-root': { borderRadius: '9px' },
  '& .MuiAlert-root': { borderRadius: '12px' },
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
      width: size, height: size, borderRadius: '12px', display: 'grid', placeItems: 'center', flexShrink: 0,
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
      <Box sx={{ px: dense ? 2 : 2.25, pt: dense ? 1.5 : 1.75, pb: dense ? 1.1 : 1.25, borderBottom: 1, borderColor: 'divider' }}>
        <Stack direction="row" spacing={1.25} alignItems="center" justifyContent="space-between">
          <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
            {Icon && <SettingsIconBadge icon={Icon} color={accent} />}
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontWeight: 850, fontSize: 15, lineHeight: 1.25 }}>{title}</Typography>
              {subtitle && <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.25 }}>{subtitle}</Typography>}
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
    <Stack direction="row" spacing={0.6} sx={{ mb: 1.75, overflowX: 'auto', pb: 0.25 }} role="tablist">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const active = value === tab.key;
        return (
          <Box
            key={tab.key}
            component="button"
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(null, tab.key)}
            sx={{
              all: 'unset', boxSizing: 'border-box', cursor: 'pointer', flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 0.85,
              px: 1.5, py: 0.9, borderRadius: '12px', fontSize: 13.5, fontWeight: active ? 800 : 700,
              border: '1.5px solid', borderColor: active ? 'primary.main' : 'divider',
              color: active ? '#fff' : 'text.primary', bgcolor: active ? 'primary.main' : 'background.paper',
              boxShadow: active ? (t) => `0 10px 20px -14px ${t.palette.primary.main}` : 'none',
              transition: 'background-color .15s, border-color .15s',
              '&:hover': { borderColor: 'primary.main' },
              '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
            }}
          >
            {Icon && <Icon sx={{ fontSize: 18 }} />}{tab.label}
          </Box>
        );
      })}
    </Stack>
  );
}

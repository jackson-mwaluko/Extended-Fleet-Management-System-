import { Box, Card, CardContent, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import DashboardCustomizeOutlinedIcon from '@mui/icons-material/DashboardCustomizeOutlined';

// ---------------------------------------------------------------------------
// Shared "sleek + cute" house style for all Fleet screens.
// Import { PageHero, pageSx } and the style tokens from here so the look is
// maintained in ONE place instead of being copy-pasted into every page.
// ---------------------------------------------------------------------------

// Soft card look (rounded, hairline border, diffused shadow).
export const softCard = {
  borderRadius: (t) => `${t.fleetops?.radius?.lg || 20}px`,
  border: '1px solid',
  borderColor: (t) => alpha(t.palette.text.primary, t.palette.mode === 'light' ? 0.085 : 0.12),
  boxShadow: (t) => t.fleetops?.shadow?.low,
  backgroundImage: 'none',
};

// Rounded, shadowless tooltip for recharts.
export const tooltipStyle = { borderRadius: 14, border: 'none', boxShadow: '0 8px 24px -8px rgba(0,0,0,.25)' };

// Page wrapper sx — apply to the root <Box> of a screen. It fades the page in
// and softens every descendant card / input / chip / button so the whole
// screen picks up the new format without touching each element.
export const pageSx = {
  '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(10px)' }, to: { opacity: 1, transform: 'none' } },
  animation: 'fleetopsFadeUp .42s ease both',
  '& .MuiCard-root:not(.fleetops-hero)': {
    borderRadius: (t) => `${t.fleetops?.radius?.lg || 20}px`,
    border: '1px solid',
    borderColor: (t) => alpha(t.palette.text.primary, t.palette.mode === 'light' ? 0.085 : 0.12),
    boxShadow: (t) => t.fleetops?.shadow?.low,
    backgroundImage: 'none',
  },
  '& .MuiOutlinedInput-root': { borderRadius: '12px' },
  '& .MuiChip-root': { borderRadius: '9px' },
  '& .MuiButton-root': { borderRadius: '12px', textTransform: 'none' },
};

// Tinted "squircle" icon badge used across tiles.
export function IconBadge({ icon: Icon, color = 'primary', size = 42 }) {
  return (
    <Box sx={{ width: size, height: size, borderRadius: 2.75, display: 'grid', placeItems: 'center', color: `${color}.main`, bgcolor: (t) => alpha(t.palette[color].main, 0.14), flexShrink: 0 }}>
      <Icon fontSize="small" />
    </Box>
  );
}

// Gradient hero — a drop-in replacement for the old <PageHeader/>. Accepts the
// same title / subtitle / action props (plus an optional icon), so swapping the
// component name is all that's needed.
export function PageHero({ title, subtitle, action, icon: Icon = DashboardCustomizeOutlinedIcon, compact = false }) {
  return (
    <Card className="fleetops-hero" sx={{
      mb: compact ? 1.5 : 2.5, position: 'relative', overflow: 'hidden', color: 'primary.contrastText',
      borderRadius: '20px !important', border: '0 !important',
      background: (t) => `linear-gradient(125deg, ${t.palette.primary.dark}, ${t.palette.primary.main} 72%, ${alpha(t.palette.primary.light, 0.92)})`,
      boxShadow: (t) => `${t.fleetops?.shadow?.medium || `0 20px 45px -22px ${alpha(t.palette.primary.main, 0.55)}`} !important`,
      '& .MuiButton-root': {
        color: '#fff', fontWeight: 700, backdropFilter: 'blur(6px)',
        border: '1px solid', borderColor: (t) => alpha(t.palette.common.white, 0.4),
        bgcolor: (t) => alpha(t.palette.common.white, 0.16),
        '&:hover': { bgcolor: (t) => alpha(t.palette.common.white, 0.28) },
      },
    }}>
      <Box aria-hidden sx={{ position: 'absolute', top: -60, right: -30, width: 220, height: 220, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.1), filter: 'blur(8px)' }} />
      <Box aria-hidden sx={{ position: 'absolute', bottom: -80, left: '40%', width: 180, height: 180, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.08) }} />
      <CardContent sx={{ position: 'relative', px: { xs: compact ? 1.6 : 2, md: compact ? 2 : 2.75 }, py: { xs: compact ? 1.35 : 1.9, md: compact ? 1.55 : 2.2 } }}>
        <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} spacing={compact ? 1 : 1.5}>
          <Stack direction="row" spacing={compact ? 1.25 : 1.75} alignItems="center" sx={{ minWidth: 0 }}>
            <Box sx={{ width: compact ? 40 : 48, height: compact ? 40 : 48, borderRadius: 3, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.common.white, 0.2), backdropFilter: 'blur(6px)', flexShrink: 0 }}><Icon /></Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant={compact ? 'h6' : 'h5'} fontWeight={950} lineHeight={1.12} letterSpacing="-0.02em">{title}</Typography>
              {subtitle && <Typography variant="body2" sx={{ opacity: 0.88, mt: 0.25 }}>{subtitle}</Typography>}
            </Box>
          </Stack>
          {action && <Box sx={{ flexShrink: 0 }}>{action}</Box>}
        </Stack>
      </CardContent>
    </Card>
  );
}

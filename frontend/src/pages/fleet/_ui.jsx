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
  '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(4px)' }, to: { opacity: 1, transform: 'none' } },
  animation: 'fleetopsFadeUp .14s ease both',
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
    <Card className="fleetops-hero" aria-label={subtitle ? `${title}. ${subtitle}` : title} sx={{
      mb: compact ? 1.25 : 1.75, position: 'relative', overflow: 'hidden', color: 'primary.contrastText',
      borderRadius: '16px !important', border: '1px solid !important',
      borderColor: (t) => `${alpha(t.palette.common.white, 0.16)} !important`,
      background: (t) => `linear-gradient(118deg, ${t.palette.primary.dark}, ${t.palette.primary.main} 68%, ${alpha(t.palette.primary.light, 0.88)})`,
      boxShadow: (t) => `0 12px 28px -18px ${alpha(t.palette.primary.main, 0.8)} !important`,
      transition: 'box-shadow .22s ease',
      '&:hover': {
        boxShadow: (t) => `0 16px 34px -18px ${alpha(t.palette.primary.main, 0.95)} !important`,
        '& .fleetops-hero__icon': { transform: 'translateY(-1px) rotate(-3deg)', bgcolor: (t) => alpha(t.palette.common.white, 0.24) },
        '& .fleetops-hero__shine': { transform: 'translateX(35%) rotate(12deg)' },
      },
      '& .MuiButton-root': {
        minHeight: 38, px: 1.75, color: '#fff', fontWeight: 750, backdropFilter: 'blur(8px)',
        border: '1px solid', borderColor: (t) => alpha(t.palette.common.white, 0.4),
        bgcolor: (t) => alpha(t.palette.common.white, 0.13), boxShadow: 'none',
        transition: 'background-color .18s ease, transform .18s ease',
        '&:hover': { bgcolor: (t) => alpha(t.palette.common.white, 0.24), transform: 'translateY(-1px)' },
        '&:active': { transform: 'translateY(0) scale(.98)' },
      },
    }}>
      <Box aria-hidden sx={{ position: 'absolute', top: -70, right: -20, width: 190, height: 190, borderRadius: '50%', bgcolor: (t) => alpha(t.palette.common.white, 0.1), filter: 'blur(10px)' }} />
      <Box className="fleetops-hero__shine" aria-hidden sx={{ position: 'absolute', inset: '-90% auto -90% 42%', width: 90, bgcolor: (t) => alpha(t.palette.common.white, 0.055), transform: 'translateX(0) rotate(12deg)', transition: 'transform .65s ease', pointerEvents: 'none' }} />
      <CardContent sx={{ position: 'relative', px: { xs: 1.5, md: 2 }, py: { xs: 1.2, md: 1.35 }, '&:last-child': { pb: { xs: 1.2, md: 1.35 } } }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1}>
          <Stack direction="row" spacing={1.15} alignItems="center" sx={{ minWidth: 0 }}>
            <Box className="fleetops-hero__icon" sx={{ width: compact ? 36 : 40, height: compact ? 36 : 40, borderRadius: 2.5, display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.common.white, 0.17), backdropFilter: 'blur(8px)', flexShrink: 0, transition: 'transform .2s ease, background-color .2s ease', '& svg': { fontSize: compact ? 20 : 22 } }}><Icon /></Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="h6" fontWeight={900} lineHeight={1.15} letterSpacing="-0.025em" noWrap>{title}</Typography>
            </Box>
          </Stack>
          {action && <Box sx={{ flexShrink: 0, maxWidth: '100%', '& > .MuiStack-root': { flexDirection: 'row !important', flexWrap: 'wrap', justifyContent: { xs: 'flex-start', sm: 'flex-end' }, gap: 0.75 }, '& .MuiIconButton-root': { color: '#fff' } }}>{action}</Box>}
        </Stack>
      </CardContent>
    </Card>
  );
}

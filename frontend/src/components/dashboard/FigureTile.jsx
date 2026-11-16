/*
 * The pieces the modern pages share: a coloured figure tile that filters the
 * list under it, a soft status pill, and the page title row.
 * Used by Drivers, Handovers, Trip Overstay.
 */
import { Box, ButtonBase, Stack, Tooltip, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';

/** A figure: icon and number on one line, the label under them, tinted in its colour. Pressed when its filter is on. */
export function FigureTile({ icon: Icon, color, value, label, hint, active, onClick }) {
  return (
    <Tooltip title={hint || ''} describeChild>
      <ButtonBase
        onClick={onClick} aria-pressed={onClick ? !!active : undefined} disabled={!onClick}
        sx={{
          display: 'block', width: '100%', textAlign: 'left', minWidth: 0, px: 1.5, py: 1.3, borderRadius: '16px',
          bgcolor: (t) => alpha(color, t.palette.mode === 'dark' ? 0.16 : 0.07),
          border: '1.5px solid', borderColor: active ? alpha(color, 0.65) : alpha(color, 0.16),
          transition: 'border-color .15s ease, transform .15s ease, box-shadow .15s ease',
          '&:hover': { transform: 'translateY(-1px)', boxShadow: `0 10px 22px -16px ${color}` },
        }}
      >
        <Stack direction="row" spacing={1} alignItems="center">
          <Box sx={{ width: 36, height: 36, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, color, bgcolor: alpha(color, 0.15) }}><Icon sx={{ fontSize: 20 }} /></Box>
          <Typography sx={{ fontSize: 24, fontWeight: 900, lineHeight: 1, letterSpacing: '-0.03em', fontVariantNumeric: 'tabular-nums' }}>{value ?? '—'}</Typography>
        </Stack>
        <Typography sx={{ fontSize: 12.5, fontWeight: 750, color, mt: 0.75 }} noWrap title={label}>{label}</Typography>
      </ButtonBase>
    </Tooltip>
  );
}

/** A soft status pill: a dot and a word, in one colour. */
export function SoftPill({ label, color }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.6, px: 1, py: 0.3, lineHeight: 1.4, borderRadius: 999, fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap', color, bgcolor: alpha(color, 0.12) }}>
      <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: color, flexShrink: 0 }} />{label}
    </Box>
  );
}

/** The page title: an icon tile, the name and a line under it; the actions on the right. */
export function PageTitle({ icon: Icon, title, lede, children }) {
  return (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ mb: 1.75 }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
        <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', flexShrink: 0, color: 'primary.main', bgcolor: (t) => alpha(t.palette.primary.main, 0.1) }}><Icon /></Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h1" sx={{ fontSize: 24, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.15 }}>{title}</Typography>
          {lede && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{lede}</Typography>}
        </Box>
      </Stack>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>{children}</Stack>
    </Stack>
  );
}

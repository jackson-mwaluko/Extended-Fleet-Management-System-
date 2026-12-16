import { Box, Button, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBackRounded';

const border = (theme) => alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.28 : 0.16);
const wash = (theme, opacity = 0.08) => alpha(theme.palette.primary.main, opacity);
const gradient = (theme) => `linear-gradient(155deg, ${theme.palette.primary.light}, ${theme.palette.primary.dark})`;

export const documentPanelSx = (theme) => ({
  minWidth: 0, borderRadius: '18px', borderColor: border(theme),
  boxShadow: `0 6px 20px ${wash(theme, 0.065)}`,
});

const controlsSx = (theme) => ({
  '& .MuiButton-root': { textTransform: 'none', borderRadius: '10px', fontWeight: 700 },
  '& .MuiButton-containedPrimary:not(.Mui-disabled)': {
    backgroundImage: gradient(theme),
    boxShadow: `0 3px 9px ${wash(theme, 0.23)}`,
  },
  '& .MuiButton-outlinedPrimary': { borderColor: border(theme) },
  '& .MuiOutlinedInput-root': { borderRadius: '10px' },
});

export function DocumentWorkspace({ children }) {
  return (
    <Stack spacing={{ xs: 1.75, md: 2.25 }} sx={(theme) => ({
      ...controlsSx(theme),
      '& .MuiCard-root': { minWidth: 0, borderRadius: '18px', boxShadow: documentPanelSx(theme).boxShadow },
      '& .MuiAlert-root': { borderRadius: '13px' },
      '& .MuiTabs-root': { minWidth: 0, maxWidth: '100%' },
      '& .MuiTabs-indicator': { height: 3, borderRadius: 2 },
    })}>
      {children}
    </Stack>
  );
}

export function DocumentHeader({ icon: Icon, title, reference, backLabel, onBack, actions, children }) {
  return (
    <Stack direction="row" flexWrap="wrap" useFlexGap gap={{ xs: 1.35, sm: 2 }} alignItems="center" sx={(theme) => ({
      position: 'relative', isolation: 'isolate', overflow: 'hidden', borderRadius: '20px',
      p: { xs: 1.5, sm: 2.1 }, minHeight: 104,
      background: `linear-gradient(106deg, ${wash(theme, 0.055)} 24%, ${wash(theme, 0.20)} 100%)`,
      '&::after': {
        content: '""', position: 'absolute', pointerEvents: 'none', zIndex: -1,
        width: '46%', height: 120, right: '-5%', bottom: -83, borderRadius: '48%',
        bgcolor: wash(theme, 0.10), transform: 'rotate(-10deg)',
      },
    })}>
      <Stack direction="row" alignItems="center" spacing={{ xs: 1.2, sm: 1.8 }} sx={{ flex: '1 1 380px', minWidth: 0 }}>
        <Box sx={(theme) => ({
          flexShrink: 0, width: { xs: 44, sm: 60 }, height: { xs: 44, sm: 60 },
          borderRadius: '15px', display: 'grid', placeItems: 'center', color: theme.palette.primary.contrastText,
          background: gradient(theme), boxShadow: `0 6px 14px ${wash(theme, 0.25)}`,
        })}>
          <Icon sx={{ fontSize: { xs: 24, sm: 33 } }} />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          {onBack && (
            <Button size="small" startIcon={<ArrowBackIcon />} onClick={onBack} sx={{ ml: -0.5, px: 0.5, mb: 0.25 }}>
              {backLabel || 'Document Centre'}
            </Button>
          )}
          {reference && <Typography variant="overline" color="text.secondary" fontWeight={800} display="block">{reference}</Typography>}
          <Typography component="h1" fontWeight={900} sx={{ fontSize: { xs: 23, sm: 30 }, lineHeight: 1.16, letterSpacing: '-0.03em', overflowWrap: 'anywhere' }}>{title}</Typography>
          {children && <Box sx={{ mt: 0.55, overflowWrap: 'anywhere' }}>{children}</Box>}
        </Box>
      </Stack>
      {actions}
    </Stack>
  );
}

export const documentDialogSx = (theme) => ({
  ...controlsSx(theme),
  '& .MuiDialog-paper': { borderRadius: '19px' },
  '& .MuiDialogTitle-root': {
    fontWeight: 850, overflowWrap: 'anywhere', borderBottom: 1, borderColor: border(theme),
    background: `linear-gradient(105deg, ${wash(theme, 0.055)}, ${wash(theme, 0.16)})`,
  },
  '& .MuiDialogActions-root': { px: 2.5, py: 1.5, flexWrap: 'wrap', rowGap: 0.75, bgcolor: wash(theme, 0.035) },
});

export function DocumentEmpty({ icon: Icon, title, children }) {
  return (
    <Stack spacing={0.7} alignItems="center" textAlign="center" sx={{ p: 3, py: 4 }}>
      <Box sx={(theme) => ({ width: 56, height: 56, borderRadius: '16px', display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: wash(theme), mb: 0.5 })}>
        <Icon sx={{ fontSize: 29 }} />
      </Box>
      <Typography component="h2" fontSize={17} fontWeight={850}>{title}</Typography>
      {children && <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 400 }}>{children}</Typography>}
    </Stack>
  );
}

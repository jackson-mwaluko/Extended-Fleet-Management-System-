import { createTheme, alpha } from '@mui/material/styles';
import { designTokens, semanticStatusColors } from './tokens.js';

/*
 * FleetOps design language — "calm control room".
 * A sleek, lightly playful enterprise skin: a violet→blue primary, warm accent,
 * generously rounded cards, soft layered shadows, and airy spacing. Dark mode is
 * a deep slate, not pure black, so it feels premium rather than harsh.
 */
const BRAND = {
  primary: '#6366f1',
  primaryDark: '#4f46e5',
  primaryLight: '#818cf8',
  accent: '#f472b6',
  sky: '#38bdf8',
  success: semanticStatusColors.success,
  warning: semanticStatusColors.warning,
  error: semanticStatusColors.error,
  info: semanticStatusColors.info,
};

// Lighten/darken a hex colour without pulling in another dependency.
function shade(hex, amt) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return hex;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  const cl = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const r = cl(((n >> 16) & 255) + amt * 255);
  const g = cl(((n >> 8) & 255) + amt * 255);
  const b = cl((n & 255) + amt * 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

const isHex = (v) => /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v || '');

/**
 * @param {'light'|'dark'} mode
 * @param {object} [opts]
 * @param {string} [opts.primary]   brand primary (company or user preference)
 * @param {string} [opts.secondary] brand secondary
 * @param {number} [opts.fontScale] 0.4–1.5 multiplier for all text
 */
export const buildTheme = (mode, opts = {}) => {
  const light = mode === 'light';
  const primary = isHex(opts.primary) ? opts.primary : BRAND.primary;
  const secondary = isHex(opts.secondary) ? opts.secondary : BRAND.accent;
  const rawScale = Number(opts.fontScale);
  // Same range as the Text size setting (levels 1–10 = 60%–150%), so the biggest levels still grow.
  const scale = Number.isFinite(rawScale) ? Math.min(1.5, Math.max(0.4, rawScale)) : 1;
  const px = (n) => `${(n * scale).toFixed(3)}rem`;
  // Pixel sizes in the component styles below follow the Text size setting too.
  const fz = (n) => `${Number((n * scale).toFixed(2))}px`;
  // Pick black or white text depending on how light the brand colour is, so
  // pale brand colours don't end up with unreadable white-on-white labels.
  const onColor = (hex) => {
    const h = String(hex).replace('#', '');
    if (h.length < 6) return '#fff';
    const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    // Relative luminance (sRGB) — threshold ~0.6 works well for UI chips/buttons.
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return lum > 0.62 ? '#0f1729' : '#fff';
  };
  const shadows = light ? designTokens.shadow.light : designTokens.shadow.dark;
  return createTheme({
    fleetops: { ...designTokens, shadow: shadows },
    /*
     * Text size from Settings, for sizes written as plain numbers in sx
     * (fontSize: 14). The theme's own typography already scales; without this,
     * every hand-sized label on a page ignored the setting. Strings pass through
     * untouched, so sizes already scaled (useDeck().fs) are not scaled twice.
     */
    unstable_sxConfig: {
      fontSize: {
        themeKey: 'typography',
        transform: (value) => (typeof value === 'number' ? `${Number((value * scale).toFixed(2))}px` : value),
      },
    },
    palette: {
      mode,
      primary: { main: primary, light: shade(primary, 0.16), dark: shade(primary, -0.14), contrastText: onColor(primary) },
      secondary: { main: secondary, contrastText: onColor(secondary) },
      success: { main: BRAND.success },
      warning: { main: BRAND.warning },
      error: { main: BRAND.error },
      info: { main: BRAND.info },
      ...(light
        ? {
            background: { default: '#f7f8fc', paper: '#ffffff' },
            text: { primary: '#111827', secondary: '#5b6475' },
            divider: '#e6e9f2',
          }
        : {
            background: { default: '#0a0f1c', paper: '#121826' },
            text: { primary: '#eef1f8', secondary: '#aab6cf' },
            divider: '#1e2740',
          }),
    },
    typography: {
      fontFamily: "'Inter', system-ui, -apple-system, sans-serif",
      fontSize: 14 * scale,
      h3: { fontWeight: 800, letterSpacing: '-0.03em', fontSize: px(3) },
      h4: { fontWeight: 800, letterSpacing: '-0.025em', fontSize: px(2.125) },
      h5: { fontWeight: 750, letterSpacing: '-0.02em', fontSize: px(1.5) },
      h6: { fontWeight: 700, letterSpacing: '-0.01em', fontSize: px(1.25) },
      body1: { fontSize: px(1) },
      body2: { fontSize: px(0.875) },
      subtitle1: { fontWeight: 600 },
      subtitle2: { fontWeight: 600 },
      button: { textTransform: 'none', fontWeight: 650 },
      caption: { letterSpacing: '0.01em' },
    },
    shape: { borderRadius: designTokens.radius.md },
    components: {
      MuiCssBaseline: {
        styleOverrides: (theme) => ({
          '*': { scrollbarWidth: 'thin', scrollbarColor: `${theme.palette.divider} transparent` },
          '*::-webkit-scrollbar': { width: 9, height: 9 },
          '*::-webkit-scrollbar-button': { display: 'none', width: 0, height: 0 },
          '*::-webkit-scrollbar-thumb': { backgroundColor: alpha(theme.palette.text.secondary, 0.28), borderRadius: 8, border: '2px solid transparent', backgroundClip: 'content-box' },
          '*::-webkit-scrollbar-thumb:hover': { backgroundColor: alpha(theme.palette.text.secondary, 0.45) },
          body: { WebkitFontSmoothing: 'antialiased' },
          // Browsers give buttons and fields their own system font; use the app's (Inter) everywhere.
          'button, input, select, textarea': { fontFamily: 'inherit' },
          ':focus-visible': { outline: `3px solid ${alpha(primary, 0.32)}`, outlineOffset: 2 },
          '@keyframes fleetopsFadeUp': { from: { opacity: 0, transform: 'translateY(8px)' }, to: { opacity: 1, transform: 'none' } },
          '@media (prefers-reduced-motion: reduce)': {
            '*, *::before, *::after': {
              animationDuration: '0.01ms !important',
              animationIterationCount: '1 !important',
              transitionDuration: '0.01ms !important',
              scrollBehavior: 'auto !important',
            },
          },
        }),
      },
      MuiCard: {
        styleOverrides: {
          root: ({ theme, ownerState }) => ({
            border: `1px solid ${alpha(theme.palette.text.primary, light ? 0.085 : 0.12)}`,
            boxShadow: ownerState.variant === 'outlined' ? 'none' : shadows.low,
            backgroundImage: 'none',
            borderRadius: designTokens.radius.lg,
            backgroundColor: theme.palette.background.paper,
            transition: `box-shadow ${designTokens.motion.standard} ease, transform ${designTokens.motion.standard} ease, border-color ${designTokens.motion.standard} ease`,
          }),
        },
      },
      MuiCardHeader: {
        styleOverrides: {
          root: { padding: '20px 22px 14px' },
          title: { fontWeight: 800, letterSpacing: '-0.012em' },
          subheader: { marginTop: 3, lineHeight: 1.45 },
          action: { marginTop: 0, marginRight: 0, alignSelf: 'center' },
        },
      },
      MuiCardContent: {
        styleOverrides: { root: { padding: 22, '&:last-child': { paddingBottom: 22 } } },
      },
      MuiCardActionArea: {
        styleOverrides: {
          root: ({ theme }) => ({
            height: '100%', borderRadius: 'inherit', transition: `background-color ${designTokens.motion.fast} ease`,
            '&:hover': { backgroundColor: alpha(theme.palette.primary.main, 0.025) },
            '& .MuiCardActionArea-focusHighlight': { backgroundColor: theme.palette.primary.main },
          }),
        },
      },
      MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' }, outlined: ({ theme }) => ({ borderColor: alpha(theme.palette.text.primary, light ? 0.1 : 0.14) }) } },
      MuiAlert: {
        styleOverrides: {
          root: ({ theme }) => ({ borderRadius: designTokens.radius.sm, alignItems: 'center', border: `1px solid ${alpha(theme.palette.text.primary, 0.07)}` }),
          standardSuccess: ({ theme }) => ({ backgroundColor: alpha(theme.palette.success.main, light ? 0.08 : 0.14) }),
          standardWarning: ({ theme }) => ({ backgroundColor: alpha(theme.palette.warning.main, light ? 0.09 : 0.15) }),
          standardError: ({ theme }) => ({ backgroundColor: alpha(theme.palette.error.main, light ? 0.08 : 0.15) }),
          standardInfo: ({ theme }) => ({ backgroundColor: alpha(theme.palette.info.main, light ? 0.075 : 0.14) }),
          message: { minWidth: 0, lineHeight: 1.5 },
        },
      },
      MuiTabs: { styleOverrides: { root: { minHeight: 46 }, flexContainer: { gap: 4 }, indicator: { height: 3, borderRadius: 999 } } },
      MuiTab: { styleOverrides: { root: ({ theme }) => ({ minHeight: 46, minWidth: 0, textTransform: 'none', fontWeight: 700, paddingInline: 14, color: theme.palette.text.secondary, '&.Mui-selected': { color: theme.palette.text.primary } }) } },
      MuiAppBar: { styleOverrides: { root: { backgroundImage: 'none' } } },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: { borderRadius: 10, paddingInline: 16, paddingBlock: 8, letterSpacing: '-0.005em' },
          sizeLarge: { paddingBlock: 11, fontSize: fz(15) },
          containedPrimary: ({ theme }) => ({
            backgroundColor: theme.palette.primary.main,
            backgroundImage: 'none',
            boxShadow: `0 5px 14px ${alpha(theme.palette.primary.main, 0.2)}`,
            '&:hover': { backgroundColor: theme.palette.primary.dark, boxShadow: `0 7px 18px ${alpha(theme.palette.primary.main, 0.28)}` },
          }),
          outlined: ({ theme }) => ({ borderColor: alpha(theme.palette.text.primary, 0.18), '&:hover': { borderColor: alpha(theme.palette.primary.main, 0.55), backgroundColor: alpha(theme.palette.primary.main, 0.045) } }),
          text: ({ theme }) => ({ '&:hover': { backgroundColor: alpha(theme.palette.primary.main, 0.055) } }),
        },
      },
      MuiIconButton: {
        styleOverrides: {
          root: ({ theme }) => ({
            borderRadius: designTokens.radius.sm,
            '&:focus-visible': { outline: `3px solid ${alpha(theme.palette.primary.main, 0.32)}`, outlineOffset: 2 },
          }),
        },
      },
      MuiChip: {
        styleOverrides: {
          root: { fontWeight: 650, borderRadius: 8 },
          sizeSmall: { height: 22 },
          // Only neutral/default chips get the soft grey treatment. Coloured
          // chips (success, warning, error…) must keep their own palette
          // background — otherwise statuses like "In Stock" wash out to grey.
          filledDefault: ({ theme }) => ({
            backgroundColor: light ? '#e8eaf2' : alpha(theme.palette.common.white, 0.14),
            color: theme.palette.text.primary,
          }),
          outlinedDefault: ({ theme }) => ({
            borderColor: light ? '#c3c8d6' : alpha(theme.palette.common.white, 0.3),
            color: theme.palette.text.primary,
          }),
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: ({ theme }) => ({
            borderRadius: 10,
            backgroundColor: light ? alpha(theme.palette.common.white, 0.72) : alpha(theme.palette.common.white, 0.025),
            transition: `background-color ${designTokens.motion.fast} ease, box-shadow ${designTokens.motion.fast} ease`,
            '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: alpha(theme.palette.primary.main, 0.5) },
            '&.Mui-focused': { backgroundColor: theme.palette.background.paper, boxShadow: `0 0 0 3px ${alpha(theme.palette.primary.main, 0.1)}` },
            '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderWidth: 1.5 },
          }),
          notchedOutline: ({ theme }) => ({ borderColor: alpha(theme.palette.text.primary, light ? 0.16 : 0.24) }),
        },
      },
      MuiInputLabel: { styleOverrides: { root: { fontWeight: 600 } } },
      MuiFormHelperText: { styleOverrides: { root: { marginTop: 6, lineHeight: 1.35 } } },
      MuiListItemButton: {
        styleOverrides: {
          root: ({ theme }) => ({
            borderRadius: 12,
            '&.Mui-selected': {
              fontWeight: 700,
              background: `linear-gradient(135deg, ${alpha(theme.palette.primary.main, 0.16)}, ${alpha(theme.palette.primary.main, 0.06)})`,
              '&:hover': { background: `linear-gradient(135deg, ${alpha(theme.palette.primary.main, 0.22)}, ${alpha(theme.palette.primary.main, 0.09)})` },
            },
          }),
        },
      },
      MuiTooltip: {
        styleOverrides: {
          tooltip: ({ theme }) => ({ borderRadius: 8, fontSize: fz(12), paddingBlock: 7, paddingInline: 11, backgroundColor: alpha(theme.palette.grey[900], 0.96), boxShadow: shadows.medium }),
        },
      },
      MuiMenu: { styleOverrides: { paper: ({ theme }) => ({ borderRadius: 14, boxShadow: shadows.high, border: `1px solid ${alpha(theme.palette.text.primary, 0.1)}`, marginTop: 6 }) } },
      MuiMenuItem: { styleOverrides: { root: ({ theme }) => ({ minHeight: 38, marginInline: 6, borderRadius: 8, '&.Mui-selected': { backgroundColor: alpha(theme.palette.primary.main, 0.1) } }) } },
      // Every dialog in the FormShell design language: a soft blurred backdrop, a
      // generously rounded card, a tinted title band, roomy content and a button row.
      MuiDialog: {
        styleOverrides: {
          root: ({ theme }) => ({
            '& .MuiBackdrop-root:not(.MuiBackdrop-invisible)': { backgroundColor: alpha('#0b1020', theme.palette.mode === 'light' ? 0.42 : 0.62), backdropFilter: 'blur(3px)' },
          }),
          paper: ({ theme }) => ({
            borderRadius: 24,
            overflow: 'hidden',
            border: `1px solid ${alpha(theme.palette.text.primary, 0.1)}`,
            boxShadow: shadows.high,
            backgroundImage: 'none',
            '& .MuiDialogTitle-root + .MuiDialogContent-root': { paddingTop: 20 },
            '& .MuiOutlinedInput-root': { borderRadius: 12 },
            '& .MuiInputLabel-root': { fontSize: fz(14) },
            '& .MuiFormHelperText-root': { fontSize: fz(12) },
          }),
          paperWidthXs: { borderRadius: 20 },
          paperFullScreen: { borderRadius: 0, border: 0 },
        },
      },
      MuiDialogTitle: {
        styleOverrides: {
          root: ({ theme }) => ({
            fontSize: fz(19),
            fontWeight: 900,
            letterSpacing: '-0.02em',
            lineHeight: 1.3,
            padding: '20px 28px 18px',
            backgroundImage: `linear-gradient(110deg, ${alpha(theme.palette.primary.main, 0.12)} 0%, ${alpha(theme.palette.primary.main, 0.04)} 55%, ${alpha(theme.palette.primary.main, 0.16)} 100%)`,
            borderBottom: `1px solid ${alpha(theme.palette.text.primary, 0.07)}`,
          }),
        },
      },
      MuiDialogContent: { styleOverrides: { root: { padding: '20px 28px' } } },
      MuiDialogActions: {
        styleOverrides: {
          root: ({ theme }) => ({
            padding: '14px 28px 18px',
            gap: 8,
            borderTop: `1px solid ${alpha(theme.palette.text.primary, 0.07)}`,
            backgroundColor: alpha(theme.palette.text.primary, theme.palette.mode === 'light' ? 0.015 : 0.03),
            '& > :not(style) ~ :not(style)': { marginLeft: 0 },
            '& .MuiButton-root': { borderRadius: 12, fontWeight: 800, textTransform: 'none', paddingInline: 18, minHeight: 38, boxShadow: 'none' },
          }),
        },
      },
      MuiPopover: { styleOverrides: { paper: ({ theme }) => ({ borderRadius: 14, boxShadow: shadows.high, border: `1px solid ${alpha(theme.palette.text.primary, 0.1)}`, backgroundImage: 'none' }) } },
      MuiAutocomplete: { styleOverrides: { paper: ({ theme }) => ({ borderRadius: 14, boxShadow: shadows.high, border: `1px solid ${alpha(theme.palette.text.primary, 0.1)}`, marginTop: 4 }) } },
      MuiDivider: { styleOverrides: { root: ({ theme }) => ({ borderColor: alpha(theme.palette.text.primary, light ? 0.075 : 0.11) }) } },
      MuiTableCell: {
        styleOverrides: {
          root: ({ theme }) => ({ borderBottomColor: alpha(theme.palette.text.primary, light ? 0.075 : 0.11), padding: '13px 16px' }),
          head: ({ theme }) => ({ fontWeight: 800, fontSize: fz(11.5), textTransform: 'uppercase', letterSpacing: '0.055em', color: theme.palette.text.secondary, backgroundColor: alpha(theme.palette.primary.main, light ? 0.035 : 0.085), whiteSpace: 'nowrap' }),
        },
      },
      MuiTableRow: { styleOverrides: { root: ({ theme }) => ({ transition: 'background-color .14s ease', '&.MuiTableRow-hover:hover': { backgroundColor: alpha(theme.palette.primary.main, 0.045) } }) } },
      MuiDataGrid: {
        styleOverrides: {
          root: ({ theme }) => ({
            border: 0,
            '--DataGrid-rowBorderColor': theme.palette.divider,
            color: theme.palette.text.primary,
            '& .MuiDataGrid-columnHeaders': { backgroundColor: alpha(theme.palette.primary.main, light ? 0.05 : 0.12), borderRadius: 0, borderBottom: `1px solid ${theme.palette.divider}` },
            '& .MuiDataGrid-columnHeaderTitle': { fontWeight: 800, fontSize: fz(11.5), textTransform: 'uppercase', letterSpacing: '0.055em', color: theme.palette.text.secondary },
            '& .MuiDataGrid-columnSeparator': { color: alpha(theme.palette.text.secondary, 0.15) },
            '& .MuiDataGrid-cell': { display: 'flex', alignItems: 'center', borderColor: alpha(theme.palette.text.primary, light ? 0.065 : 0.1) },
            '& .MuiDataGrid-cell:focus, & .MuiDataGrid-cell:focus-within, & .MuiDataGrid-columnHeader:focus, & .MuiDataGrid-columnHeader:focus-within': { outline: 'none' },
            '& .MuiDataGrid-row': { transition: 'background-color .14s ease, transform .14s ease' },
            '& .MuiDataGrid-row:hover': { backgroundColor: alpha(theme.palette.primary.main, 0.045) },
            '& .MuiDataGrid-footerContainer': { borderTop: `1px solid ${theme.palette.divider}`, minHeight: 50 },
            '& .MuiDataGrid-overlayWrapper': { minHeight: 180 },
            '& .MuiDataGrid-toolbarContainer': { padding: '12px 14px', gap: 8, borderBottom: `1px solid ${alpha(theme.palette.text.primary, 0.07)}` },
          }),
        },
      },
      MuiAccordion: { styleOverrides: { root: ({ theme }) => ({ border: `1px solid ${alpha(theme.palette.text.primary, 0.09)}`, borderRadius: '12px !important', boxShadow: 'none', overflow: 'hidden', '&::before': { display: 'none' }, '& + &': { marginTop: 10 } }) } },
      MuiAccordionSummary: { styleOverrides: { root: { minHeight: 48, paddingInline: 16 }, content: { marginBlock: 12, fontWeight: 750 } } },
      MuiAccordionDetails: { styleOverrides: { root: ({ theme }) => ({ padding: '4px 16px 18px', borderTop: `1px solid ${alpha(theme.palette.text.primary, 0.065)}` }) } },
      MuiSkeleton: { styleOverrides: { rounded: { borderRadius: designTokens.radius.md } } },
      MuiLinearProgress: { styleOverrides: { root: ({ theme }) => ({ borderRadius: 6, height: 8, backgroundColor: alpha(theme.palette.text.primary, 0.075) }), bar: { borderRadius: 6 } } },
      MuiAvatar: { styleOverrides: { root: { fontWeight: 700 } } },
      MuiToggleButton: { styleOverrides: { root: { borderRadius: 10, textTransform: 'none', fontWeight: 600 } } },
      MuiPaginationItem: { styleOverrides: { root: { borderRadius: 9, fontWeight: 650 } } },
    },
  });
};

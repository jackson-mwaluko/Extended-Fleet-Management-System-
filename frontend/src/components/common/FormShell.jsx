/*
 * The modern form and side-panel shells (Stores & Procurement design):
 *  - FormShell: a dialog with a soft gradient header (icon tile, small line
 *    above, title, line under it, round close button). Its DialogContent and
 *    DialogActions children get roomy padding, rounded fields and buttons,
 *    and the shared text sizes.
 *  - PanelShell: a right-hand drawer whose first child (the panel's header
 *    row) becomes the same gradient band, with the same rounded fields.
 */
import { useId } from 'react';
import { Box, Dialog, Drawer, IconButton, Stack, ThemeProvider, Typography } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/CloseRounded';
import { TYPE } from '../../theme/typeScale.js';
import { HeaderArt, labelsAbove } from './ModernDialog.jsx';

/** Rounded fields, buttons and shared text sizes inside a form or panel (sx, pure). */
export const formFieldsSx = {
  '& .MuiOutlinedInput-root': { borderRadius: '12px' },
  '& .MuiInputBase-input': { fontSize: TYPE.body },
  '& .MuiInputLabel-root': { fontSize: TYPE.body },
  '& .MuiFormHelperText-root': { fontSize: TYPE.small },
  '& .MuiButton-root': { borderRadius: '12px', textTransform: 'none', fontWeight: 800, fontSize: TYPE.body },
};

/**
 * Field labels at the shared body size, set on the label itself (MUI's default is
 * the larger body1). Scoped to forms, panels and filter rows; follows the Text size.
 */
const withFieldLabels = (outer) => {
  const own = outer.components?.MuiInputLabel || {};
  const root = own.styleOverrides?.root;
  return {
    ...outer,
    components: {
      ...outer.components,
      MuiInputLabel: { ...own, styleOverrides: { ...own.styleOverrides, root: (args) => ({ ...(typeof root === 'function' ? root(args) : root), fontSize: outer.typography.body2.fontSize }) } },
    },
  };
};
export function FieldTheme({ children }) {
  return <ThemeProvider theme={withFieldLabels}>{children}</ThemeProvider>;
}

const gradient = (c) => `linear-gradient(110deg, ${alpha(c, 0.12)} 0%, ${alpha(c, 0.04)} 55%, ${alpha(c, 0.16)} 100%)`;

export function FormShell({ open = true, onClose, icon: Icon, eyebrow, title, subtitle, maxWidth = 'md', children }) {
  const theme = useTheme();
  const p = theme.palette.primary.main;
  const small = maxWidth === 'xs';
  // The title names the dialog for screen readers (as MUI's own DialogTitle does).
  const titleId = useId();
  return (
    <Dialog open={open} onClose={onClose} maxWidth={maxWidth} fullWidth aria-labelledby={titleId}
      PaperProps={{
        sx: {
          borderRadius: small ? '20px' : '24px', overflow: 'hidden', ...formFieldsSx,
          '& .MuiDialogContent-root': { px: { xs: 2, md: small ? 2.5 : 3.5 }, pt: '20px !important' },
          '& .MuiDialogActions-root': { px: { xs: 2, md: small ? 2.5 : 3.5 }, py: 1.75, borderTop: 1, borderColor: 'divider', gap: 1 },
        },
      }}>
      <Box sx={{ position: 'relative', px: { xs: 2.5, md: small ? 2.5 : 3.5 }, py: small ? 1.75 : 2.25, backgroundImage: gradient(p), borderBottom: 1, borderColor: 'divider' }}>
        {Icon && <HeaderArt icon={Icon} color={p} />}
        <Stack direction="row" spacing={small ? 1.5 : 2} alignItems="center" sx={{ pr: 6, position: 'relative' }}>
          {Icon && (
            <Box sx={{ width: small ? 40 : 52, height: small ? 40 : 52, borderRadius: small ? '12px' : '15px', display: 'grid', placeItems: 'center', color: '#fff', backgroundImage: `linear-gradient(135deg, ${p}, ${theme.palette.primary.dark})`, boxShadow: `0 8px 18px ${alpha(p, 0.28)}`, flexShrink: 0 }}>
              <Icon sx={{ fontSize: small ? 22 : 28 }} />
            </Box>
          )}
          <Box sx={{ minWidth: 0 }}>
            {eyebrow && <Typography color="text.secondary" sx={{ fontSize: TYPE.small }}>{eyebrow}</Typography>}
            <Typography id={titleId} component="h2" sx={{ fontSize: small ? TYPE.section + 2 : TYPE.pageTitle, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.2 }}>{title}</Typography>
            {subtitle && <Typography color="text.secondary" sx={{ fontSize: TYPE.body }}>{subtitle}</Typography>}
          </Box>
        </Stack>
        <IconButton aria-label="Close" onClick={onClose} size={small ? 'small' : 'medium'} sx={{ position: 'absolute', top: small ? 12 : 16, right: small ? 12 : 16, bgcolor: 'background.paper', boxShadow: 1, '&:hover': { bgcolor: 'background.paper' } }}><CloseIcon fontSize={small ? 'small' : 'medium'} /></IconButton>
      </Box>
      <ThemeProvider theme={labelsAbove}>{children}</ThemeProvider>
    </Dialog>
  );
}

export function PanelShell({ onClose, width = { xs: '100%', sm: 640 }, children, open = true }) {
  const theme = useTheme();
  const p = theme.palette.primary.main;
  return (
    <Drawer anchor="right" open={open} onClose={onClose}
      PaperProps={{
        sx: {
          width, p: 2.5, borderTopLeftRadius: { sm: '24px' }, borderBottomLeftRadius: { sm: '24px' }, ...formFieldsSx,
          // The panel's first row (title, status, close) becomes the header band.
          '& > :first-of-type': { mx: -2.5, mt: -2.5, mb: 2, px: 2.5, py: 2, backgroundImage: gradient(p), borderBottom: 1, borderColor: 'divider' },
          '& > :first-of-type .MuiTypography-h6': { fontSize: TYPE.section + 4, fontWeight: 900, letterSpacing: '-0.01em' },
          '& > :first-of-type .MuiIconButton-root': { bgcolor: 'background.paper', boxShadow: 1, '&:hover': { bgcolor: 'background.paper' } },
        },
      }}>
      <FieldTheme>{children}</FieldTheme>
    </Drawer>
  );
}

/*
 * The app's own "are you sure?" box, instead of the browser's confirm pop-up.
 *
 *   const confirm = useConfirm();
 *   if (!(await confirm({ title: 'Create a login?', message: '…', confirmLabel: 'Create login' }))) return;
 *
 * Resolves true when confirmed, false when cancelled or closed. `tone: 'danger'`
 * gives a red button for things that remove or reset.
 */
import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { Box, Button, Dialog, DialogActions, DialogContent, Stack, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import HelpIcon from '@mui/icons-material/HelpOutlineRounded';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';

const ConfirmContext = createContext(null);

export function ConfirmProvider({ children }) {
  const [state, setState] = useState(null);
  const resolver = useRef(null);

  const confirm = useCallback((options = {}) => new Promise((resolve) => {
    resolver.current = resolve;
    setState({ title: 'Are you sure?', message: '', confirmLabel: 'Confirm', cancelLabel: 'Cancel', tone: 'primary', ...options });
  }), []);

  const close = (answer) => {
    resolver.current?.(answer);
    resolver.current = null;
    setState(null);
  };

  const danger = state?.tone === 'danger';
  const Icon = danger ? WarningIcon : (state?.icon || HelpIcon);
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Dialog open={!!state} onClose={() => close(false)} maxWidth="xs" fullWidth PaperProps={{ sx: { borderRadius: '20px' } }}>
        {state && (
          <>
            <DialogContent sx={{ pt: 3 }}>
              <Stack direction="row" spacing={1.75} alignItems="flex-start">
                <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', flexShrink: 0, color: danger ? 'error.main' : 'primary.main', bgcolor: (t) => alpha(danger ? t.palette.error.main : t.palette.primary.main, 0.12) }}>
                  <Icon />
                </Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontSize: 18, fontWeight: 900, lineHeight: 1.3 }}>{state.title}</Typography>
                  {state.message && <Typography sx={{ fontSize: 14, color: 'text.secondary', mt: 0.75, whiteSpace: 'pre-line' }}>{state.message}</Typography>}
                </Box>
              </Stack>
            </DialogContent>
            <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
              <Button onClick={() => close(false)} sx={{ textTransform: 'none', fontWeight: 750, borderRadius: '10px' }}>{state.cancelLabel}</Button>
              <Button autoFocus variant="contained" disableElevation color={danger ? 'error' : 'primary'} onClick={() => close(true)} sx={{ textTransform: 'none', fontWeight: 800, borderRadius: '10px', px: 2.5 }}>
                {state.confirmLabel}
              </Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </ConfirmContext.Provider>
  );
}

/** Ask before doing something. Falls back to the browser's box outside the provider (tests, old pages). */
export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  return ctx || ((o = {}) => Promise.resolve(window.confirm([o.title, o.message].filter(Boolean).join('\n\n'))));
}

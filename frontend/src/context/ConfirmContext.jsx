/*
 * The app's own "are you sure?" box, instead of the browser's confirm pop-up.
 *
 *   const confirm = useConfirm();
 *   if (!(await confirm({ title: 'Create a login?', message: '…', confirmLabel: 'Create login' }))) return;
 *
 * Resolves true when confirmed, false when cancelled or closed. `tone: 'danger'`
 * gives a red button for things that remove or reset.
 *
 * And the app's own box for typing a short answer, instead of window.prompt:
 *
 *   const ask = usePrompt();
 *   const reason = await ask({ title: 'Reason for rejecting', required: true });
 *   if (reason === null) return; // cancelled
 */
import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { Box, Button, Dialog, DialogActions, DialogContent, Stack, TextField, Typography } from '@mui/material';
import EditNoteIcon from '@mui/icons-material/EditNoteRounded';
import { alpha } from '@mui/material/styles';
import HelpIcon from '@mui/icons-material/HelpOutlineRounded';
import WarningIcon from '@mui/icons-material/WarningAmberRounded';

const ConfirmContext = createContext(null);
const PromptContext = createContext(null);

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

  const [ask, setAsk] = useState(null);
  const [text, setText] = useState('');
  const asker = useRef(null);
  const prompt = useCallback((options = {}) => new Promise((resolve) => {
    asker.current = resolve;
    setText(options.defaultValue != null ? String(options.defaultValue) : '');
    setAsk({ title: 'Add a note', message: '', label: '', confirmLabel: 'OK', cancelLabel: 'Cancel', tone: 'primary', required: false, multiline: true, type: 'text', ...options });
  }), []);
  const answer = (value) => {
    asker.current?.(value);
    asker.current = null;
    setAsk(null);
  };
  const askEmpty = !text.trim();
  const submitAsk = () => { if (ask?.required && askEmpty) return; answer(text.trim()); };

  const danger = state?.tone === 'danger';
  const Icon = danger ? WarningIcon : (state?.icon || HelpIcon);
  return (
    <ConfirmContext.Provider value={confirm}>
      <PromptContext.Provider value={prompt}>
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
      <Dialog open={!!ask} onClose={() => answer(null)} maxWidth="xs" fullWidth PaperProps={{ component: 'form', onSubmit: (e) => { e.preventDefault(); submitAsk(); } }}>
        {ask && (
          <>
            <DialogContent sx={{ pt: 3 }}>
              <Stack direction="row" spacing={1.75} alignItems="flex-start">
                <Box sx={{ width: 46, height: 46, borderRadius: '14px', display: 'grid', placeItems: 'center', flexShrink: 0, color: ask.tone === 'danger' ? 'error.main' : 'primary.main', bgcolor: (t) => alpha(ask.tone === 'danger' ? t.palette.error.main : t.palette.primary.main, 0.12) }}>
                  {(() => { const I = ask.icon || EditNoteIcon; return <I />; })()}
                </Box>
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography id="app-prompt-title" sx={{ fontSize: 18, fontWeight: 900, lineHeight: 1.3 }}>{ask.title}</Typography>
                  {ask.message && <Typography sx={{ fontSize: 14, color: 'text.secondary', mt: 0.75, whiteSpace: 'pre-line' }}>{ask.message}</Typography>}
                  <TextField autoFocus fullWidth size="small" sx={{ mt: 1.75 }} value={text} onChange={(e) => setText(e.target.value)}
                    label={ask.label || undefined} placeholder={ask.placeholder} type={ask.type} multiline={ask.multiline && ask.type === 'text'} minRows={ask.multiline && ask.type === 'text' ? 2 : undefined}
                    inputProps={{ 'aria-labelledby': ask.label ? undefined : 'app-prompt-title', ...(ask.type === 'number' ? { min: 0, step: 'any' } : {}) }}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && ask.multiline) { e.preventDefault(); submitAsk(); } }}
                    helperText={ask.required ? 'Required' : ' '} />
                </Box>
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => answer(null)}>{ask.cancelLabel}</Button>
              <Button type="submit" variant="contained" disableElevation color={ask.tone === 'danger' ? 'error' : 'primary'} disabled={ask.required && askEmpty}>{ask.confirmLabel}</Button>
            </DialogActions>
          </>
        )}
      </Dialog>
      </PromptContext.Provider>
    </ConfirmContext.Provider>
  );
}

/** Ask for a short answer: resolves the trimmed text, or null when cancelled. Falls back to the browser's box outside the provider. */
export function usePrompt() {
  const ctx = useContext(PromptContext);
  return ctx || ((o = {}) => Promise.resolve((() => { const v = window.prompt([o.title, o.message].filter(Boolean).join('\n\n'), o.defaultValue ?? ''); return v === null ? null : v.trim(); })()));
}

/** Ask before doing something. Falls back to the browser's box outside the provider (tests, old pages). */
export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  return ctx || ((o = {}) => Promise.resolve(window.confirm([o.title, o.message].filter(Boolean).join('\n\n'))));
}

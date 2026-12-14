import { createContext, useContext, useState, useCallback, useEffect, useMemo } from 'react';
import { Snackbar, Alert, Slide } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { setApiErrorHandler } from '../api/client.js';
import { TYPE } from '../theme/typeScale.js';

const ToastContext = createContext({ toast: () => {} });
export const useToast = () => useContext(ToastContext);

function SlideUp(props) { return <Slide {...props} direction="up" />; }

export function ToastProvider({ children }) {
  const [queue, setQueue] = useState([]);
  const [current, setCurrent] = useState(null);
  const [open, setOpen] = useState(false);

  const push = useCallback((message, severity = 'info') => {
    setQueue((q) => [...q, { message, severity, key: Date.now() + Math.random() }]);
  }, []);

  const toast = useMemo(() => ({
    success: (m) => push(m, 'success'),
    error: (m) => push(m, 'error'),
    info: (m) => push(m, 'info'),
    warning: (m) => push(m, 'warning'),
    dismissAll: () => { setQueue([]); setCurrent(null); setOpen(false); },
  }), [push]);

  // Pump the queue one toast at a time.
  useEffect(() => {
    if (queue.length && !current) {
      setCurrent(queue[0]);
      setQueue((q) => q.slice(1));
      setOpen(true);
    }
  }, [queue, current]);

  // Auto-toast on any global API error.
  useEffect(() => {
    setApiErrorHandler((msg) => {
      if (typeof window !== 'undefined' && window.location.pathname.includes('/login')) return;
      push(msg, 'error');
    });
    return () => setApiErrorHandler(null);
  }, [push]);

  useEffect(() => {
    const clear = () => { setQueue([]); setCurrent(null); setOpen(false); };
    window.addEventListener('fleetops:clear-toasts', clear);
    return () => window.removeEventListener('fleetops:clear-toasts', clear);
  }, []);

  const handleClose = (_e, reason) => { if (reason !== 'clickaway') setOpen(false); };

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <Snackbar
        key={current?.key}
        open={open}
        autoHideDuration={4000}
        onClose={handleClose}
        TransitionComponent={SlideUp}
        TransitionProps={{ onExited: () => setCurrent(null) }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      >
        <Alert
          onClose={handleClose}
          severity={current?.severity || 'info'}
          variant="outlined"
          sx={(t) => {
            // A card in the app's style: the severity colour on the icon tile and the left edge.
            const c = t.palette[current?.severity || 'info']?.main || t.palette.info.main;
            return {
              minWidth: { sm: 340 }, maxWidth: 480, alignItems: 'center', py: 1, pl: 1.25, pr: 1.5,
              borderRadius: '16px', border: 1, borderColor: alpha(c, 0.3), borderLeft: `4px solid ${c}`,
              bgcolor: 'background.paper', color: 'text.primary', fontWeight: 600, fontSize: TYPE.body,
              boxShadow: t.fleetops?.shadow?.high || 6,
              '& .MuiAlert-icon': { color: c, opacity: 1, mr: 1.25, p: 0.75, borderRadius: '10px', bgcolor: alpha(c, 0.12), alignSelf: 'center' },
              '& .MuiAlert-message': { py: 0.5 },
              '& .MuiAlert-action': { pt: 0, alignSelf: 'center' },
            };
          }}
        >
          {current?.message}
        </Alert>
      </Snackbar>
    </ToastContext.Provider>
  );
}

export default ToastProvider;

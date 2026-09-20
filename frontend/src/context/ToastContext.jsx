import { createContext, useContext, useState, useCallback, useEffect, useMemo } from 'react';
import { Snackbar, Alert, Slide } from '@mui/material';
import { setApiErrorHandler } from '../api/client.js';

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
        <Alert onClose={handleClose} severity={current?.severity || 'info'} variant="filled" sx={{ boxShadow: 6, borderRadius: 2 }}>
          {current?.message}
        </Alert>
      </Snackbar>
    </ToastContext.Provider>
  );
}

export default ToastProvider;

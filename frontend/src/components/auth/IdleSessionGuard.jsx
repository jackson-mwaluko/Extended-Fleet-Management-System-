import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';

/** Log out after this many milliseconds without user activity. */
export const IDLE_LOGOUT_MS = 15 * 60 * 1000;

const ACTIVITY_EVENTS = ['mousedown', 'keydown', 'scroll', 'touchstart', 'click'];

/**
 * Signs the user out after 15 minutes of inactivity and returns them to login.
 * Mount once inside BrowserRouter + AuthProvider (e.g. App.jsx).
 */
export default function IdleSessionGuard() {
  const { user, loading, logout } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const lastActiveRef = useRef(Date.now());
  const timerRef = useRef(null);
  const loggingOutRef = useRef(false);

  useEffect(() => {
    if (loading || !user) {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      return undefined;
    }

    loggingOutRef.current = false;

    const expire = async () => {
      if (loggingOutRef.current) return;
      if (Date.now() - lastActiveRef.current < IDLE_LOGOUT_MS) {
        schedule();
        return;
      }
      loggingOutRef.current = true;
      try {
        await logout();
      } finally {
        toast.info('You were signed out after 15 minutes of inactivity.');
        navigate('/login', { replace: true, state: { reason: 'idle' } });
      }
    };

    const schedule = () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      const remaining = IDLE_LOGOUT_MS - (Date.now() - lastActiveRef.current);
      timerRef.current = setTimeout(expire, Math.max(remaining, 0));
    };

    const bump = () => {
      lastActiveRef.current = Date.now();
      schedule();
    };

    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastActiveRef.current >= IDLE_LOGOUT_MS) expire();
      else schedule();
    };

    lastActiveRef.current = Date.now();
    schedule();

    ACTIVITY_EVENTS.forEach((evt) => window.addEventListener(evt, bump, { passive: true }));
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      ACTIVITY_EVENTS.forEach((evt) => window.removeEventListener(evt, bump));
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [user, loading, logout, navigate, toast]);

  return null;
}

import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useLocation } from 'react-router-dom';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import ErrorOutlineOutlinedIcon from '@mui/icons-material/ErrorOutlineOutlined';
import LoginRoundedIcon from '@mui/icons-material/LoginRounded';
import ConstructionOutlinedIcon from '@mui/icons-material/ConstructionOutlined';
import { useAuth } from '../context/AuthContext.jsx';
import { useMaintenance, formatMaintenanceWindow } from '../context/MaintenanceContext.jsx';
import { api } from '../api/client.js';
import { useToast } from '../context/ToastContext.jsx';
import { prefetchHome } from '../utils/prefetchRoute.js';
import './login.css';

const REMEMBER_KEY = 'fleetops.login.remember';

function loginErrorMessage(err, identifier) {
  const status = err.response?.status;
  const apiMessage = err.response?.data?.message;
  if (!err.response || [502, 503, 504].includes(status)) {
    return 'Cannot reach the server. Ensure the backend is running on port 4000.';
  }
  if (status === 429) return apiMessage || 'Too many attempts. Please wait and try again.';
  if (/prisma\.|Can't reach database|ENOTFOUND|tenant\/user|database server/i.test(String(apiMessage || err.message || ''))) {
    return 'Cannot reach the database. Sign-in will work once PostgreSQL is connected.';
  }
  const id = String(identifier || '').trim().toLowerCase();
  if (id === 'admin@fleetops.local' || id === 'admin') {
    return 'Use superadmin@fleetops.local or your assigned fleet credentials.';
  }
  return apiMessage || 'Invalid email, truck number, or password.';
}

export default function Login() {
  const { login, user, loading } = useAuth();
  const { status: maintenance } = useMaintenance();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const fromState = location.state?.from;
  const from = (typeof fromState === 'string' ? fromState : fromState?.pathname) || '/';

  const [identifier, setIdentifier] = useState(() => localStorage.getItem(REMEMBER_KEY) || '');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotBusy, setForgotBusy] = useState(false);

  useEffect(() => {
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    prefetchHome();
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'image';
    link.href = '/login-sky.jpg';
    document.head.appendChild(link);
    return () => {
      document.documentElement.style.overflow = '';
      document.body.style.overflow = '';
      link.remove();
    };
  }, []);

  useEffect(() => {
    if (location.state?.reason === 'idle') {
      setError('Your session ended after 30 minutes of inactivity. Please sign in again.');
    }
  }, [location.state?.reason]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    prefetchHome();
    try {
      if (identifier) localStorage.setItem(REMEMBER_KEY, identifier);
      await login(identifier, password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(loginErrorMessage(err, identifier));
      setBusy(false);
    }
  };

  const sendReset = async () => {
    setForgotBusy(true);
    try {
      await api.post('/auth/forgot-password', { email: forgotEmail }, { _silent: true });
      toast.success('If that email exists, a reset link is on its way.');
    } catch {
      toast.success('If that email exists, a reset link is on its way.');
    } finally {
      setForgotBusy(false);
      setForgotOpen(false);
    }
  };

  if (!loading && user) return <Navigate to={from} replace />;

  return (
    <div className="fleet-login">
      <div className="fleet-login__sky" aria-hidden="true" />
      <div className="fleet-login__veil" aria-hidden="true" />

      <main className="fleet-login__center">
        <p className="fleet-login__product">Management System</p>
        <div className="fleet-login__stack">
          <div className="fleet-login__badge" aria-hidden="true">
            <LoginRoundedIcon sx={{ fontSize: 30 }} />
          </div>

          <div className="fleet-login__shell">
            <div className="fleet-login__welcome">
              <h1>Sign in</h1>
              <p className="fleet-login__sub">
                Staff use email. Drivers sign in with their truck registration.
              </p>
            </div>

            {(maintenance?.active || maintenance?.upcoming) && (
              <div className="fleet-login__notice" role="status">
                <ConstructionOutlinedIcon sx={{ fontSize: 18, flexShrink: 0, mt: 0.1 }} />
                <span>
                  {maintenance.active
                    ? <><b>FleetOps is under maintenance.</b> {maintenance.message}</>
                    : <><b>Scheduled maintenance: {formatMaintenanceWindow(maintenance.startsAt, maintenance.endsAt)}.</b> FleetOps will be unavailable during this time.</>}
                </span>
              </div>
            )}

            {error && (
              <div className="fleet-login__error" role="alert">
                <ErrorOutlineOutlinedIcon sx={{ fontSize: 18, flexShrink: 0, mt: 0.1 }} />
                <span>{error}</span>
              </div>
            )}

            <form className="fleet-login__form" onSubmit={submit} noValidate>
              <div className="fleet-login__input-wrap">
                {identifier && !identifier.includes('@') ? <LocalShippingOutlinedIcon /> : <MailOutlineIcon />}
                <input
                  id="fleet-username"
                  type="text"
                  name="username"
                  autoComplete="username"
                  required
                  autoFocus
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="Email or truck number"
                  aria-label="Email or truck number"
                />
              </div>

              <div className="fleet-login__input-wrap">
                <LockOutlinedIcon />
                <input
                  id="fleet-password"
                  type={showPass ? 'text' : 'password'}
                  name="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  aria-label="Password"
                />
                <button
                  type="button"
                  className="fleet-login__toggle"
                  onClick={() => setShowPass((s) => !s)}
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                >
                  {showPass ? <VisibilityOffOutlinedIcon sx={{ fontSize: 20 }} /> : <VisibilityOutlinedIcon sx={{ fontSize: 20 }} />}
                </button>
              </div>

              <div className="fleet-login__row">
                <button
                  type="button"
                  className="fleet-login__link"
                  onClick={() => { setForgotEmail(identifier.includes('@') ? identifier : ''); setForgotOpen(true); }}
                >
                  Forgot password?
                </button>
              </div>

              <button type="submit" className="fleet-login__submit" disabled={busy}>
                {busy ? <span className="fleet-login__spinner" aria-hidden="true" /> : null}
                {busy ? 'Signing in…' : 'Get Started'}
              </button>
            </form>
          </div>
        </div>
      </main>

      {forgotOpen && (
        <div className="fleet-dialog-backdrop" role="presentation" onClick={() => setForgotOpen(false)}>
          <div className="fleet-dialog" role="dialog" aria-labelledby="forgot-title" onClick={(e) => e.stopPropagation()}>
            <h3 id="forgot-title">Reset password</h3>
            <p>Enter your email address and we will send you a reset link.</p>
            <div className="fleet-login__input-wrap">
              <MailOutlineIcon />
              <input
                type="email"
                value={forgotEmail}
                onChange={(e) => setForgotEmail(e.target.value)}
                placeholder="Email"
                autoFocus
              />
            </div>
            <div className="fleet-dialog__actions">
              <button type="button" className="fleet-dialog__btn" onClick={() => setForgotOpen(false)}>Cancel</button>
              <button type="button" className="fleet-dialog__btn fleet-dialog__btn--primary" disabled={forgotBusy || !forgotEmail} onClick={sendReset}>
                {forgotBusy ? 'Sending…' : 'Send link'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

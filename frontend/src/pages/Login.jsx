import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useLocation } from 'react-router-dom';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import ErrorOutlineOutlinedIcon from '@mui/icons-material/ErrorOutlineOutlined';
import ConstructionOutlinedIcon from '@mui/icons-material/ConstructionOutlined';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import CheckIcon from '@mui/icons-material/Check';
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
  const [remember, setRemember] = useState(() => localStorage.getItem(REMEMBER_KEY) !== null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotBusy, setForgotBusy] = useState(false);

  useEffect(() => {
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    prefetchHome();
    return () => {
      document.documentElement.style.overflow = '';
      document.body.style.overflow = '';
    };
  }, []);

  useEffect(() => {
    if (location.state?.reason === 'idle') {
      setError('Your session ended after one hour of inactivity. Please sign in again.');
    }
  }, [location.state?.reason]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    prefetchHome();
    try {
      if (remember && identifier) localStorage.setItem(REMEMBER_KEY, identifier);
      else localStorage.removeItem(REMEMBER_KEY);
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
      <aside className="fleet-login__side">
        <div className="fleet-login__side-brand">
          <span className="fleet-login__side-logo"><img src="/favicon.svg" alt="" width="22" height="22" /></span>
          <span>FleetOps</span>
        </div>

        <div className="fleet-login__side-copy">
          <div className="fleet-login__rule" aria-hidden="true" />
          <h2>Every route, driver and asset in one place.</h2>
          <p>Dispatch, compliance and maintenance for your whole fleet.</p>
        </div>

        <div className="fleet-login__tiles">
          <div className="fleet-login__tile">
            <span className="fleet-login__tile-icon" aria-hidden="true">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></svg>
            </span>
            <div><strong>Fleet board</strong><p>Live vehicle and driver status</p></div>
          </div>
          <div className="fleet-login__tile">
            <span className="fleet-login__tile-icon" aria-hidden="true">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2 4 5.2v6.3c0 4.9 3.4 9.5 8 10.5 4.6-1 8-5.6 8-10.5V5.2Z" /><path d="m9 12 2 2 4-4" /></svg>
            </span>
            <div><strong>Compliance &amp; SHEQ</strong><p>Documents, holds and inspections</p></div>
          </div>
          <div className="fleet-login__tile">
            <span className="fleet-login__tile-icon" aria-hidden="true">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /></svg>
            </span>
            <div><strong>Workshop</strong><p>Job cards, repairs and inspections</p></div>
          </div>
        </div>
      </aside>

      <main className="fleet-login__center">
        <div className="fleet-login__brand">
          <span className="fleet-login__brand-mark"><img src="/favicon.svg" alt="" width="22" height="22" /></span>
          <span>FleetOps</span>
        </div>

        <div className="fleet-login__card">
          <div className="fleet-login__welcome">
            <h1>Welcome back</h1>
          </div>
          <p className="fleet-login__sub">
            Sign in to FleetOps. Staff use email, drivers use their truck number.
          </p>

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
            <div className="fleet-login__field">
              <label htmlFor="fleet-username">Email or truck number</label>
              <div className="fleet-login__input-wrap">
                <PersonOutlineIcon />
                <input
                  id="fleet-username"
                  type="text"
                  name="username"
                  autoComplete="username"
                  required
                  autoFocus
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="you@company.com or T 123 ABC"
                />
              </div>
            </div>

            <div className="fleet-login__field">
              <div className="fleet-login__label-row">
                <label htmlFor="fleet-password">Password</label>
                <button
                  type="button"
                  className="fleet-login__link"
                  onClick={() => { setForgotEmail(identifier.includes('@') ? identifier : ''); setForgotOpen(true); }}
                >
                  Forgot password?
                </button>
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
                  placeholder="Enter your password"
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
            </div>

            <label className="fleet-login__remember">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              <span className="fleet-login__check" aria-hidden="true"><CheckIcon /></span>
              Keep me signed in on this device
            </label>

            <button type="submit" className="fleet-login__submit" disabled={busy}>
              {busy ? <span className="fleet-login__spinner" aria-hidden="true" /> : null}
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          <p className="fleet-login__foot">Six Continental Group · Fleet Management System</p>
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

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
          <span className="fleet-login__side-logo"><img src="/favicon.svg" alt="" width="26" height="26" /></span>
          <span>FleetOps</span>
        </div>

        <div className="fleet-login__art" aria-hidden="true">
          <svg viewBox="0 0 400 230" width="100%" height="100%">
            <circle cx="320" cy="50" r="26" fill="#fde68a" opacity=".9" />
            <ellipse cx="90" cy="60" rx="38" ry="14" fill="#fff" opacity=".22" />
            <ellipse cx="230" cy="36" rx="28" ry="10" fill="#fff" opacity=".18" />
            <path d="M0 200 Q200 150 400 190 L400 230 L0 230Z" fill="#1e40af" opacity=".55" />
            <rect x="0" y="196" width="400" height="6" rx="3" fill="#93c5fd" opacity=".5" />
            <g transform="translate(90 112)">
              <rect x="0" y="0" width="150" height="70" rx="12" fill="#fff" />
              <rect x="14" y="14" width="122" height="8" rx="4" fill="#dbeafe" />
              <rect x="14" y="30" width="80" height="8" rx="4" fill="#dbeafe" />
              <path d="M156 18h34c6 0 11 3 14 8l14 22c2 3 2 6 2 9v13h-64z" fill="#bfdbfe" />
              <path d="M168 26h22l12 18h-34z" fill="#3b82f6" opacity=".55" />
              <circle cx="36" cy="76" r="14" fill="#0f172a" /><circle cx="36" cy="76" r="6" fill="#cbd5e1" />
              <circle cx="114" cy="76" r="14" fill="#0f172a" /><circle cx="114" cy="76" r="6" fill="#cbd5e1" />
              <circle cx="190" cy="76" r="14" fill="#0f172a" /><circle cx="190" cy="76" r="6" fill="#cbd5e1" />
            </g>
          </svg>
        </div>

        <div className="fleet-login__side-copy">
          <h2>Every truck, trip and driver in one calm place.</h2>
          <p>Dispatch, compliance and finance for your whole fleet.</p>
          <div className="fleet-login__pills">
            <span>Fleet board</span>
            <span>Compliance</span>
            <span>Trip costs</span>
          </div>
        </div>
      </aside>

      <main className="fleet-login__center">
        <div className="fleet-login__brand">
          <img src="/favicon.svg" alt="" width="40" height="40" />
          <span>FleetOps</span>
        </div>

        <div className="fleet-login__card">
          <div className="fleet-login__welcome">
            <h1>Welcome back</h1>
            <p className="fleet-login__sub">
              Sign in to FleetOps. Staff use email, drivers use their truck number.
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
              Remember my email
            </label>

            <button type="submit" className="fleet-login__submit" disabled={busy}>
              {busy ? <span className="fleet-login__spinner" aria-hidden="true" /> : null}
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        </div>

        <p className="fleet-login__foot">© {new Date().getFullYear()} FleetOps · Management System</p>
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

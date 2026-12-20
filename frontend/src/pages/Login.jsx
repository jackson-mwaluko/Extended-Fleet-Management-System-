import { useEffect, useState } from 'react';
import { startSessionLocation } from '../utils/sessionGeo.js';
import { Navigate, useNavigate, useLocation } from 'react-router-dom';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import ErrorOutlineOutlinedIcon from '@mui/icons-material/ErrorOutlineOutlined';
import ConstructionOutlinedIcon from '@mui/icons-material/ConstructionOutlined';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import CheckIcon from '@mui/icons-material/Check';
import LockResetOutlinedIcon from '@mui/icons-material/LockResetOutlined';
import MarkEmailReadOutlinedIcon from '@mui/icons-material/MarkEmailReadOutlined';
import { useAuth } from '../context/AuthContext.jsx';
import { useMaintenance, formatMaintenanceWindow } from '../context/MaintenanceContext.jsx';
import { api } from '../api/client.js';
import { useToast } from '../context/ToastContext.jsx';
import { prefetchHome } from '../utils/prefetchRoute.js';
import './login.css';
import { useBrand } from '../theme/brand.js';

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
  // The sign-in pages wear the brand colour from Settings too.
  const brand = useBrand();
  const brandVars = { '--fl-brand': brand.main, '--fl-brand-light': brand.soft, '--fl-brand-strong': brand.dark, '--fl-navy': brand.deep, '--fl-wash': brand.wash, '--fl-mist': brand.mist, '--fl-pale': brand.pale };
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
  // After sending: { email, devLink? } — the dialog says where to look instead of closing.
  const [forgotSent, setForgotSent] = useState(null);
  const [forgotError, setForgotError] = useState('');

  useEffect(() => {
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    prefetchHome();
    // So the sign-in itself is logged with where it happened.
    startSessionLocation();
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

  const openForgot = () => {
    // Whatever they typed to sign in: email, username or truck number.
    setForgotEmail(identifier.trim());
    setForgotSent(null);
    setForgotError('');
    setForgotOpen(true);
  };

  const forgotIsEmail = forgotEmail.includes('@');
  const forgotValid = forgotIsEmail ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(forgotEmail.trim()) : forgotEmail.trim().length >= 3;
  const sendReset = async (e) => {
    e?.preventDefault();
    if (!forgotValid || forgotBusy) return;
    setForgotBusy(true);
    setForgotError('');
    try {
      const { data } = await api.post('/auth/forgot-password', { identifier: forgotEmail.trim() }, { _silent: true });
      setForgotSent({ email: forgotEmail.trim(), isEmail: forgotIsEmail, devLink: data?.devLink || null });
    } catch (err) {
      const status = err.response?.status;
      setForgotError(status === 429
        ? 'Too many requests. Please wait a few minutes and try again.'
        : !err.response ? 'Cannot reach the server. Check your connection and try again.'
          : err.response?.data?.message || 'Could not send the reset link. Try again.');
    } finally {
      setForgotBusy(false);
    }
  };

  if (!loading && user) return <Navigate to={from} replace />;

  return (
    <div className="fleet-login" style={brandVars}>
      <div className="fleet-login__shell">
      <aside className="fleet-login__side">
        <div className="fleet-login__side-brand">
          <span className="fleet-login__side-logo"><img src="/favicon.svg" alt="" width="22" height="22" /></span>
          <span>FleetOps</span>
        </div>

        <div className="fleet-login__side-copy">
          <h2>Every route, driver and asset in one place.</h2>
          <p>Dispatch, compliance and maintenance for your whole fleet.</p>
        </div>

        <img className="fleet-login__truck" src="/images/fleet-truck-howo-side.webp" alt="" />

        <div className="fleet-login__chips" aria-label="What is inside">
          <span>Trips</span><span>Compliance</span><span>Workshop</span>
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
                  onClick={openForgot}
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

          <p className="fleet-login__foot">Fleet Management System</p>
        </div>
      </main>
      </div>

      {forgotOpen && (
        <div className="fleet-dialog-backdrop" role="presentation" onClick={() => !forgotBusy && setForgotOpen(false)}>
          <div className="fleet-dialog" role="dialog" aria-modal="true" aria-labelledby="forgot-title" onClick={(e) => e.stopPropagation()}>
            {forgotSent ? (
              <>
                <span className="fleet-dialog__icon fleet-dialog__icon--ok" aria-hidden="true"><MarkEmailReadOutlinedIcon /></span>
                <h3 id="forgot-title">Request sent</h3>
                <p>If <b>{forgotSent.email}</b> has a FleetOps account with an email, a reset link is on its way to that email. It works once and expires in 30 minutes. Check spam if it does not arrive.</p>
                <p>Drivers and accounts without an email: your <b>Transport Coordinator</b> (or administrator) has been asked to reset your password. They will give you a temporary password to sign in with.</p>
                {forgotSent.devLink && (
                  <div className="fleet-dialog__dev">
                    <b>No email was sent from this machine.</b> Open the link directly:
                    <a href={forgotSent.devLink}>Reset the password now</a>
                  </div>
                )}
                <div className="fleet-dialog__actions">
                  <button type="button" className="fleet-dialog__btn" onClick={() => setForgotSent(null)}>Try another</button>
                  <button type="button" className="fleet-dialog__btn fleet-dialog__btn--primary" onClick={() => setForgotOpen(false)}>Back to sign in</button>
                </div>
              </>
            ) : (
              <form onSubmit={sendReset} noValidate>
                <span className="fleet-dialog__icon" aria-hidden="true"><LockResetOutlinedIcon /></span>
                <h3 id="forgot-title">Reset your password</h3>
                <p>Enter the email, username or truck number you sign in with. If the account has an email we send a link to choose a new password; otherwise your coordinator or administrator is asked to reset it for you.</p>
                {forgotError && (
                  <div className="fleet-login__error" role="alert">
                    <ErrorOutlineOutlinedIcon sx={{ fontSize: 18, flexShrink: 0, mt: 0.1 }} />
                    <span>{forgotError}</span>
                  </div>
                )}
                <div className="fleet-login__input-wrap">
                  <MailOutlineIcon />
                  <input
                    type="text"
                    aria-label="Email, username or truck number"
                    autoComplete="username"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder="you@company.com or T123ABC"
                    autoFocus
                  />
                </div>
                <div className="fleet-dialog__actions">
                  <button type="button" className="fleet-dialog__btn" disabled={forgotBusy} onClick={() => setForgotOpen(false)}>Cancel</button>
                  <button type="submit" className="fleet-dialog__btn fleet-dialog__btn--primary" disabled={forgotBusy || !forgotValid}>
                    {forgotBusy ? 'Sending…' : 'Reset password'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

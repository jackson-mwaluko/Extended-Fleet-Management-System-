import { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import PersonOutlinedIcon from '@mui/icons-material/PersonOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import ErrorOutlineOutlinedIcon from '@mui/icons-material/ErrorOutlineOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../api/client.js';
import { useToast } from '../context/ToastContext.jsx';
import './login.css';

const DEMO_PASSWORD = 'Password123!';
const REMEMBER_KEY = 'ioms.login.remember';

function loginErrorMessage(err, identifier) {
  const status = err.response?.status;
  const apiMessage = err.response?.data?.message;
  if (!err.response || [502, 503, 504].includes(status)) {
    return 'Cannot reach the server. Ensure the backend is running on port 4000.';
  }
  if (status === 429) return apiMessage || 'Too many attempts. Please wait and try again.';
  const id = String(identifier || '').trim().toLowerCase();
  if (id === 'admin@ioms.local' || id === 'admin') {
    return 'Use superadmin@ioms.local or your assigned fleet credentials.';
  }
  return apiMessage || 'Invalid username or password.';
}

export default function Login() {
  const { login } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const fromState = location.state?.from;
  const from = (typeof fromState === 'string' ? fromState : fromState?.pathname) || '/';

  const [identifier, setIdentifier] = useState(() => localStorage.getItem(REMEMBER_KEY) || '');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [remember, setRemember] = useState(() => !!localStorage.getItem(REMEMBER_KEY));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotBusy, setForgotBusy] = useState(false);

  useEffect(() => {
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.overflow = '';
      document.body.style.overflow = '';
    };
  }, []);

  useEffect(() => {
    if (location.state?.reason === 'idle') {
      setError('Your session ended after 15 minutes of inactivity. Please sign in again.');
    }
  }, [location.state?.reason]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (remember) localStorage.setItem(REMEMBER_KEY, identifier);
      else localStorage.removeItem(REMEMBER_KEY);
      await login(identifier, password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(loginErrorMessage(err, identifier));
    } finally {
      setBusy(false);
    }
  };

  const quickDemo = (user) => {
    setIdentifier(user);
    setPassword(DEMO_PASSWORD);
    setRemember(false);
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

  return (
    <div className="fleet-login">
      <main className="fleet-login__center">
        <div className="fleet-login__shell">
          <div className="fleet-login__brand">
            <div className="fleet-login__logo" aria-hidden="true">SSN</div>
            <div className="fleet-login__brand-text">
              <strong>SSN (T) LIMITED</strong>
              <span>Intelligent Fleet Operations</span>
            </div>
          </div>

          <div className="fleet-login__welcome">
            <h1>Welcome back.</h1>
          </div>

          {error && (
            <div className="fleet-login__error" role="alert">
              <ErrorOutlineOutlinedIcon sx={{ fontSize: 18, flexShrink: 0, mt: 0.1 }} />
              <span>{error}</span>
            </div>
          )}

          <form className="fleet-login__form" onSubmit={submit} noValidate>
            <div className="fleet-login__field">
              <label htmlFor="fleet-username">Email or username</label>
              <div className="fleet-login__input-wrap">
                <PersonOutlinedIcon />
                <input
                  id="fleet-username"
                  type="text"
                  name="username"
                  autoComplete="username"
                  required
                  autoFocus
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="Enter your email or username"
                />
              </div>
            </div>

            <div className="fleet-login__field">
              <label htmlFor="fleet-password">Password</label>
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

            <div className="fleet-login__row">
              <label className="fleet-login__remember">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                Remember me
              </label>
              <button
                type="button"
                className="fleet-login__link"
                onClick={() => { setForgotEmail(identifier.includes('@') ? identifier : ''); setForgotOpen(true); }}
              >
                Forgot password?
              </button>
            </div>

            <button type="submit" className="fleet-login__submit" disabled={busy}>
              {busy ? 'Signing in…' : (
                <>
                  Sign in
                  <ArrowForwardIcon sx={{ fontSize: 18 }} />
                </>
              )}
            </button>
          </form>

          <p className="fleet-login__secure">256-bit encrypted · Secure access</p>

          <div className="fleet-login__demo">
            Demo:&nbsp;
            <button type="button" onClick={() => quickDemo('superadmin@ioms.local')}>superadmin@ioms.local</button>
            &nbsp;·&nbsp;
            <button type="button" onClick={() => quickDemo('T123ABC')}>Driver T123ABC</button>
            &nbsp;·&nbsp;{DEMO_PASSWORD}
          </div>

          <footer className="fleet-login__footer">
            <span className="fleet-login__footer-label">Need assistance?</span>
            <button type="button" className="fleet-login__support">Contact support</button>
          </footer>
        </div>
      </main>

      {forgotOpen && (
        <div className="fleet-dialog-backdrop" role="presentation" onClick={() => setForgotOpen(false)}>
          <div className="fleet-dialog" role="dialog" aria-labelledby="forgot-title" onClick={(e) => e.stopPropagation()}>
            <h3 id="forgot-title">Reset password</h3>
            <p>Enter your email address and we will send you a reset link.</p>
            <div className="fleet-login__input-wrap">
              <PersonOutlinedIcon />
              <input
                type="email"
                value={forgotEmail}
                onChange={(e) => setForgotEmail(e.target.value)}
                placeholder="Email address"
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

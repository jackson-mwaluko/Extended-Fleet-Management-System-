/*
 * Set a new password from an emailed link (reset) or an invitation (invite).
 * Same look as the sign-in card. The link works once; a used or expired one
 * says so and offers the way back to request a new link.
 */
import { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import ErrorOutlineOutlinedIcon from '@mui/icons-material/ErrorOutlineOutlined';
import CheckIcon from '@mui/icons-material/Check';
import { api } from '../api/client.js';
import { useToast } from '../context/ToastContext.jsx';
import './login.css';
import { useBrand } from '../theme/brand.js';

/** The rules a new password must meet, each ticked as it is met. Exported for the tests. */
export const passwordRules = (pw) => [
  { key: 'len', label: 'At least 8 characters', ok: pw.length >= 8 },
  { key: 'mix', label: 'Upper and lower case letters', ok: /[a-z]/.test(pw) && /[A-Z]/.test(pw) },
  { key: 'num', label: 'A number or symbol', ok: /[\d\W_]/.test(pw) },
];

export default function ResetPassword() {
  // The sign-in pages wear the brand colour from Settings too.
  const brand = useBrand();
  const brandVars = { '--fl-brand': brand.main, '--fl-brand-light': brand.soft, '--fl-brand-strong': brand.dark, '--fl-navy': brand.deep, '--fl-wash': brand.wash, '--fl-mist': brand.mist, '--fl-pale': brand.pale };
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const isInvite = params.get('mode') === 'invite';
  const navigate = useNavigate();
  const { toast } = useToast();

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [deadLink, setDeadLink] = useState(!token);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isInvite && token) api.post('/auth/track-invite-click', { token }, { _silent: true }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const rules = passwordRules(password);
  const matches = confirm.length > 0 && confirm === password;
  const ready = rules.every((r) => r.ok) && matches;

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    if (!rules.every((r) => r.ok)) { setError('Your new password does not meet the rules below yet.'); return; }
    if (!matches) { setError('The two passwords do not match.'); return; }
    setBusy(true);
    try {
      await api.post(isInvite ? '/auth/accept-invite' : '/auth/reset-password', { token, password }, { _silent: true });
      toast.success(isInvite ? 'Password set. Please sign in.' : 'Password updated. Please sign in with your new password.');
      navigate('/login', { replace: true });
    } catch (err) {
      const msg = err.response?.data?.message || '';
      if (/invalid|expired|already used/i.test(msg)) setDeadLink(true);
      setError(!err.response ? 'Cannot reach the server. Check your connection and try again.' : msg || 'Could not update the password. Try again.');
      setBusy(false);
    }
  };

  return (
    <div className="fleet-login" style={brandVars}>
      <div className="fleet-login__shell fleet-login__shell--single">
        <main className="fleet-login__center">
          <div className="fleet-login__brand fleet-login__brand--always">
            <span className="fleet-login__brand-mark"><img src="/favicon.svg" alt="" width="22" height="22" /></span>
            <span>FleetOps</span>
          </div>
          <div className="fleet-login__card">
            <div className="fleet-login__welcome">
              <h1>{deadLink ? 'This link no longer works' : isInvite ? 'Set your password' : 'Choose a new password'}</h1>
            </div>
            <p className="fleet-login__sub">
              {deadLink
                ? (isInvite
                  ? 'This invitation is invalid or has expired. Ask your administrator to send a new one.'
                  : 'Reset links work once and expire after 30 minutes. Request a new one from the sign-in page.')
                : isInvite ? 'Welcome to FleetOps. Choose a password to finish setting up your account.' : 'Pick something you have not used here before. Every other device will be signed out.'}
            </p>

            {deadLink ? (
              <Link to="/login" className="fleet-login__submit" style={{ textDecoration: 'none' }}>Back to sign in</Link>
            ) : (
              <>
                {error && (
                  <div className="fleet-login__error" role="alert">
                    <ErrorOutlineOutlinedIcon sx={{ fontSize: 18, flexShrink: 0, mt: 0.1 }} />
                    <span>{error}</span>
                  </div>
                )}
                <form className="fleet-login__form" onSubmit={submit} noValidate>
                  <div className="fleet-login__field">
                    <label htmlFor="new-password">New password</label>
                    <div className="fleet-login__input-wrap">
                      <LockOutlinedIcon />
                      <input id="new-password" type={show ? 'text' : 'password'} autoComplete="new-password" autoFocus
                        value={password} onChange={(e) => setPassword(e.target.value)} placeholder="New password" />
                      <button type="button" className="fleet-login__toggle" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'}>
                        {show ? <VisibilityOffOutlinedIcon sx={{ fontSize: 20 }} /> : <VisibilityOutlinedIcon sx={{ fontSize: 20 }} />}
                      </button>
                    </div>
                  </div>

                  <ul className="fleet-reset__rules" aria-label="Password rules">
                    {rules.map((r) => (
                      <li key={r.key} className={r.ok ? 'is-ok' : ''}><span aria-hidden="true"><CheckIcon /></span>{r.label}</li>
                    ))}
                  </ul>

                  <div className="fleet-login__field">
                    <label htmlFor="confirm-password">Confirm new password</label>
                    <div className="fleet-login__input-wrap">
                      <LockOutlinedIcon />
                      <input id="confirm-password" type={show ? 'text' : 'password'} autoComplete="new-password"
                        value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Type it again" />
                    </div>
                    {confirm && !matches && <p className="fleet-reset__mismatch">The passwords do not match yet.</p>}
                  </div>

                  <button type="submit" className="fleet-login__submit" disabled={busy || !ready}>
                    {busy ? <span className="fleet-login__spinner" aria-hidden="true" /> : null}
                    {busy ? 'Saving…' : isInvite ? 'Set password' : 'Update password'}
                  </button>
                </form>
                <p className="fleet-login__foot"><Link to="/login" style={{ color: 'inherit', fontWeight: 700 }}>Back to sign in</Link></p>
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

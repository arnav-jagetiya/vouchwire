import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ApiClientError } from '../../lib/api';
import { ThemeSwitcher } from '../../components/ThemeSwitcher';
import { RouteAnnouncer } from '../../components/RouteAnnouncer';
import { SkipLink } from '../../components/SkipLink';
import { VouchwireMark } from '../../components/VouchwireMark';
import { AttestedConduitStage } from '../public/AttestedConduitStage';
import { useSession } from '../session/session-context';

// Mirrors the backend rule in AuthController (^[a-z0-9_]{3,32}$).
const USERNAME_PATTERN = /^[a-z0-9_]{3,32}$/;
const USERNAME_RULE = '3-32 characters: lowercase letters (a-z), digits (0-9) and underscores (_).';
const USERNAME_MESSAGE = 'Use 3-32 characters: lowercase letters, digits and underscores only.';
const PASSWORD_RULE = 'At least 12 characters. Passphrases are encouraged.';

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { state, signInWith, signUpWith } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);
  const alertRef = useRef<HTMLDivElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const displayNameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  function clearFieldError(field: string) {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  useEffect(() => {
    if (errorTick === 0) return;
    if (fieldErrors.username && usernameRef.current) {
      usernameRef.current.focus();
    } else if (fieldErrors.displayName && displayNameRef.current) {
      displayNameRef.current.focus();
    } else if (fieldErrors.password && passwordRef.current) {
      passwordRef.current.focus();
    } else if (banner && alertRef.current) {
      alertRef.current.focus();
    }
  }, [errorTick, fieldErrors, banner]);

  if (state.kind === 'authenticated') {
    return <Navigate to="/console" replace />;
  }

  const expired = state.kind === 'anonymous' && state.expired;
  const from = (location.state as { from?: string } | null)?.from ?? '/console';

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === 'register' && !USERNAME_PATTERN.test(username)) {
      setBanner(null);
      setFieldErrors({ username: USERNAME_MESSAGE });
      setErrorTick((t) => t + 1);
      return;
    }
    setBusy(true);
    setBanner(null);
    setFieldErrors({});
    try {
      if (mode === 'login') {
        await signInWith(username, password);
      } else {
        await signUpWith(
          username,
          displayName.trim() === '' ? username : displayName.trim(),
          password,
        );
      }
      navigate(from, { replace: true });
    } catch (error) {
      if (error instanceof ApiClientError) {
        const mapped: Record<string, string> = {};
        for (const detail of error.details) {
          if (detail.field) mapped[detail.field] = detail.message;
        }
        if (Object.keys(mapped).length > 0) setFieldErrors(mapped);
        if (error.status === 401) {
          setBanner('That username and password did not match an account.');
        } else if (error.code === 'USERNAME_TAKEN') {
          setFieldErrors((current) => ({ ...current, username: error.message }));
        } else if (Object.keys(mapped).length === 0) {
          setBanner(error.message || 'The request could not be completed.');
        }
        setErrorTick((t) => t + 1);
      } else {
        setBanner('Vouchwire could not be reached. Please try again.');
        setErrorTick((t) => t + 1);
      }
    } finally {
      setBusy(false);
    }
  }

  const isRegister = mode === 'register';

  return (
    <div className="vw-auth-shell">
      <SkipLink />
      <RouteAnnouncer />
      <header className="vw-auth-topbar">
        <Link to="/" className="vw-auth-brand" aria-label="Vouchwire home">
          <VouchwireMark size={22} className="vw-brand-mark" />
          <span className="brand-word">VOUCHWIRE</span>
        </Link>
        <div className="topbar-actions">
          <Link to="/docs" className="vw-button vw-button--ghost">
            Docs
          </Link>
          <ThemeSwitcher />
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="vw-auth-split" aria-labelledby="page-title">
        <section className="vw-auth-card">
          <h1 id="page-title" tabIndex={-1}>
            {isRegister ? 'Create your account' : 'Sign in to Vouchwire'}
          </h1>
          <p className="vw-auth-lede">
            {isRegister
              ? 'Accounts are personal; workspaces are created after you sign in.'
              : 'Use your Vouchwire account to manage workspaces and applications.'}
          </p>

          {expired ? (
            <div className="vw-banner vw-banner--error" role="alert">
              <p>Your session expired. Please sign in again.</p>
            </div>
          ) : null}
          {banner || Object.keys(fieldErrors).length > 0 ? (
            <div
              ref={alertRef}
              tabIndex={-1}
              className="vw-banner vw-banner--error"
              role="alert"
              aria-atomic="true"
            >
              <p>
                {banner ??
                  `Please fix ${Object.keys(fieldErrors).length} ${Object.keys(fieldErrors).length === 1 ? 'error' : 'errors'} below before continuing.`}
              </p>
            </div>
          ) : null}

          <form onSubmit={onSubmit} className="vw-form" aria-busy={busy} noValidate>
            <div className="vw-field">
              <label htmlFor="auth-username">Username</label>
              <input
                ref={usernameRef}
                id="auth-username"
                name="username"
                type="text"
                autoComplete={isRegister ? 'username' : 'username'}
                value={username}
                onChange={(event) => {
                  setUsername(event.target.value);
                  clearFieldError('username');
                }}
                pattern={isRegister ? '^[a-z0-9_]{3,32}$' : undefined}
                aria-invalid={fieldErrors.username ? true : undefined}
                aria-describedby={
                  [
                    isRegister && 'auth-username-help',
                    fieldErrors.username && 'auth-username-error',
                  ]
                    .filter(Boolean)
                    .join(' ') || undefined
                }
                required
              />
              {isRegister ? (
                <p className="vw-field-help" id="auth-username-help">
                  {USERNAME_RULE}
                </p>
              ) : null}
              {fieldErrors.username ? (
                <p className="vw-field-error" id="auth-username-error">
                  {fieldErrors.username}
                </p>
              ) : null}
            </div>

            {isRegister ? (
              <div className="vw-field">
                <label htmlFor="auth-display-name">Display name</label>
                <input
                  ref={displayNameRef}
                  id="auth-display-name"
                  name="displayName"
                  type="text"
                  autoComplete="nickname"
                  value={displayName}
                  onChange={(event) => {
                    setDisplayName(event.target.value);
                    clearFieldError('displayName');
                  }}
                  aria-invalid={fieldErrors.displayName ? true : undefined}
                  aria-describedby={fieldErrors.displayName ? 'auth-display-name-error' : undefined}
                />
                {fieldErrors.displayName ? (
                  <p className="vw-field-error" id="auth-display-name-error">
                    {fieldErrors.displayName}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className="vw-field">
              <label htmlFor="auth-password">Password</label>
              <div className="vw-password-wrap">
                <input
                  ref={passwordRef}
                  id="auth-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={isRegister ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    clearFieldError('password');
                  }}
                  aria-invalid={fieldErrors.password ? true : undefined}
                  aria-describedby={
                    [
                      isRegister && 'auth-password-help',
                      fieldErrors.password && 'auth-password-error',
                    ]
                      .filter(Boolean)
                      .join(' ') || undefined
                  }
                  required
                />
                <button
                  type="button"
                  className="vw-password-toggle"
                  aria-label={showPassword ? 'Hide secret' : 'Show secret'}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((value) => !value)}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              {isRegister ? (
                <p className="vw-field-hint" id="auth-password-help">
                  {PASSWORD_RULE}
                </p>
              ) : null}
              {fieldErrors.password ? (
                <p className="vw-field-error" id="auth-password-error">
                  {fieldErrors.password}
                </p>
              ) : null}
            </div>

            <button type="submit" className="vw-button" disabled={busy}>
              {busy
                ? isRegister
                  ? 'Creating account…'
                  : 'Signing in…'
                : isRegister
                  ? 'Create account'
                  : 'Sign in'}
            </button>
          </form>

          <p className="vw-auth-switch">
            {isRegister ? (
              <>
                Already have an account? <Link to="/login">Sign in</Link>
              </>
            ) : (
              <>
                New to Vouchwire? <Link to="/register">Create an account</Link>
              </>
            )}
          </p>
        </section>
        <aside className="vw-auth-showcase" aria-hidden="true">
          <div className="vw-auth-showcase-glow" />
          <AttestedConduitStage tone="warning" />
        </aside>
      </main>
      <footer className="site-footer">
        <span>© 2026 Vouchwire</span>
        <Link to="/" className="text-link">
          Return to public overview
        </Link>
      </footer>
    </div>
  );
}

export function LoginPage() {
  return <AuthPage mode="login" />;
}

export function RegisterPage() {
  return <AuthPage mode="register" />;
}

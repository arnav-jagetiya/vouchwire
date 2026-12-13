import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import {
  ApiClientError,
  endSession,
  fetchCurrentUser,
  isForbidden,
  isMissingSession,
  isSessionExpired,
  signIn,
  signUp,
} from '../../lib/api';
import { SessionContext, useSession, type SessionState } from './session-context';

export function SessionProvider({ children }: { children: ReactNode }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<SessionState>({ kind: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    fetchCurrentUser(controller.signal)
      .then((user) => {
        setState(user ? { kind: 'authenticated', user } : { kind: 'anonymous', expired: false });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isSessionExpired(error)) {
          setState({ kind: 'anonymous', expired: false });
          return;
        }
        setState({
          kind: 'unreachable',
          message:
            error instanceof ApiClientError && error.message
              ? error.message
              : 'NEXORA could not be reached.',
        });
      });
    return () => controller.abort();
  }, [attempt]);

  const signInWith = useCallback(async (username: string, password: string) => {
    const user = await signIn(username, password);
    setState({ kind: 'authenticated', user });
  }, []);

  const signUpWith = useCallback(
    async (username: string, displayName: string, password: string) => {
      const user = await signUp(username, displayName, password);
      setState({ kind: 'authenticated', user });
    },
    [],
  );

  const signOut = useCallback(async () => {
    try {
      await endSession();
    } catch (error) {
      if (isMissingSession(error) || isForbidden(error)) {
        // The session is already gone server-side, or its CSRF pairing died with
        // it; the local transition below is all that matters.
      } else {
        throw error;
      }
    }
    window.localStorage.removeItem('nexora-workspace');
    setState({ kind: 'anonymous', expired: false });
  }, []);

  const reportExpired = useCallback(() => {
    window.localStorage.removeItem('nexora-workspace');
    setState({ kind: 'anonymous', expired: true });
  }, []);

  const retry = useCallback(() => {
    setState({ kind: 'loading' });
    setAttempt((value) => value + 1);
  }, []);

  const value = useMemo(
    () => ({ state, signInWith, signUpWith, signOut, reportExpired, retry }),
    [state, signInWith, signUpWith, signOut, reportExpired, retry],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function RequireSession({ children }: { children: ReactNode }) {
  const { state, retry } = useSession();
  const location = useLocation();

  if (state.kind === 'loading') {
    return (
      <p className="nex-note" role="status">
        Checking your session…
      </p>
    );
  }
  if (state.kind === 'unreachable') {
    return (
      <div className="nex-banner nex-banner--error" role="alert">
        <p>{state.message}</p>
        <button type="button" className="nex-button" onClick={retry}>
          Try again
        </button>
      </div>
    );
  }
  if (state.kind !== 'authenticated') {
    return (
      <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />
    );
  }
  return <>{children}</>;
}

export function SessionBar({ children }: { children?: ReactNode }) {
  const { state, signOut } = useSession();
  const navigate = useNavigate();

  if (state.kind !== 'authenticated') return null;
  const { user } = state;

  return (
    <div className="nex-session-bar">
      <span className="nex-session-user">
        Signed in as <strong>{user.displayName}</strong> (@{user.username})
      </span>
      {children}
      <button
        type="button"
        className="nex-button nex-button--secondary"
        onClick={() => {
          void signOut().then(() => navigate('/login'));
        }}
      >
        Sign out
      </button>
    </div>
  );
}

import { createContext, useContext } from 'react';
import type { UserDto } from '../../lib/api';

export type SessionState =
  | { kind: 'loading' }
  | { kind: 'anonymous'; expired: boolean }
  | { kind: 'authenticated'; user: UserDto }
  | { kind: 'unreachable'; message: string };

export interface SessionValue {
  state: SessionState;
  signInWith(username: string, password: string): Promise<void>;
  signUpWith(username: string, displayName: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  reportExpired(): void;
  retry(): void;
}

export const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const context = useContext(SessionContext);
  if (context === null) {
    throw new Error('useSession must be used inside a SessionProvider.');
  }
  return context;
}

export function useOptionalSession(): SessionValue | null {
  return useContext(SessionContext);
}

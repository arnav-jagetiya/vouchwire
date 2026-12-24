import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../../lib/theme';
import { SessionContext, type SessionValue } from '../session/session-context';
import { AuthPage } from './AuthPage';

function renderAuth(mode: 'login' | 'register') {
  const session: SessionValue = {
    state: { kind: 'anonymous', expired: false },
    signInWith: vi.fn(async () => {}),
    signUpWith: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    reportExpired: vi.fn(),
    retry: vi.fn(),
  };

  return render(
    <MemoryRouter initialEntries={[mode === 'login' ? '/login' : '/register']}>
      <ThemeProvider>
        <SessionContext.Provider value={session}>
          <AuthPage mode={mode} />
        </SessionContext.Provider>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

describe('AuthPage accessibility', () => {
  it.each(['login', 'register'] as const)(
    'renders a single #main-content landmark targeted and focused by SkipLink on %s',
    (mode) => {
      renderAuth(mode);

      const skipLink = screen.getByRole('link', { name: 'Skip to main content' });
      expect(skipLink).toHaveAttribute('href', '#main-content');

      const mainTargets = document.querySelectorAll('#main-content');
      expect(mainTargets).toHaveLength(1);

      const main = screen.getByRole('main');
      expect(main).toBe(mainTargets[0]);
      expect(main).toHaveAttribute('tabindex', '-1');
      expect(main).toHaveAttribute('aria-labelledby', 'page-title');

      fireEvent.click(skipLink);
      expect(document.activeElement).toBe(main);
    },
  );
});

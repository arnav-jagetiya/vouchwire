import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '../../lib/api';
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

  it('announces field errors via alert, focuses first invalid field, and clears errors on input', async () => {
    const signInWith = vi.fn(async () => {
      throw new ApiClientError(
        400,
        {
          code: 'VALIDATION_ERROR',
          message: 'Validation failed',
          details: [
            { field: 'username', reason: 'NOT_BLANK', message: 'must not be blank' },
            { field: 'password', reason: 'NOT_BLANK', message: 'must not be blank' },
          ],
        },
        'Validation failed',
      );
    });
    const session: SessionValue = {
      state: { kind: 'anonymous', expired: false },
      signInWith,
      signUpWith: vi.fn(async () => {}),
      signOut: vi.fn(async () => {}),
      reportExpired: vi.fn(),
      retry: vi.fn(),
    };

    render(
      <MemoryRouter initialEntries={['/login']}>
        <ThemeProvider>
          <SessionContext.Provider value={session}>
            <AuthPage mode="login" />
          </SessionContext.Provider>
        </ThemeProvider>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Please fix 2 errors below/i);
    const usernameInput = screen.getByLabelText('Username');
    await waitFor(() => expect(document.activeElement).toBe(usernameInput));
    expect(usernameInput).toHaveAttribute('aria-invalid', 'true');
    expect(usernameInput).toHaveAttribute('aria-describedby', 'auth-username-error');

    fireEvent.change(usernameInput, { target: { value: 'alice' } });
    expect(usernameInput).not.toHaveAttribute('aria-invalid');
  });

  it('announces 401 invalid credentials in alert and moves focus to the alert banner', async () => {
    const signInWith = vi.fn(async () => {
      throw new ApiClientError(401, { code: 'INVALID_CREDENTIALS', message: 'Bad' }, 'Bad');
    });
    const session: SessionValue = {
      state: { kind: 'anonymous', expired: false },
      signInWith,
      signUpWith: vi.fn(async () => {}),
      signOut: vi.fn(async () => {}),
      reportExpired: vi.fn(),
      retry: vi.fn(),
    };

    render(
      <MemoryRouter initialEntries={['/login']}>
        <ThemeProvider>
          <SessionContext.Provider value={session}>
            <AuthPage mode="login" />
          </SessionContext.Provider>
        </ThemeProvider>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'alice' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrongpass1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('That username and password did not match an account.');
    await waitFor(() => expect(document.activeElement).toBe(alert));
  });
});

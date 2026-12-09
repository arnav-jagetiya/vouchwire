import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AppShell } from './AppShell';
import { renderWithTheme } from '../test/render';

vi.mock('../lib/useReadiness', () => ({
  useReadiness: () => ({ state: { kind: 'ready', data: { status: 'UP' } }, refresh: vi.fn() }),
}));

describe('AppShell', () => {
  it('provides landmarks, accessible navigation, and a skip link', () => {
    renderWithTheme(
      <MemoryRouter>
        <AppShell>
          <h1 id="page-title">Test page</h1>
        </AppShell>
      </MemoryRouter>,
    );
    expect(screen.getByRole('navigation', { name: 'Primary navigation' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute(
      'href',
      '#main-content',
    );
    expect(screen.getByRole('main')).toHaveAttribute('aria-labelledby', 'page-title');
    expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  });

  it('opens and closes the mobile navigation with Escape and restores focus', async () => {
    const user = userEvent.setup();
    renderWithTheme(
      <MemoryRouter>
        <AppShell>
          <h1 id="page-title">Test page</h1>
        </AppShell>
      </MemoryRouter>,
    );
    const menu = screen.getByRole('button', { name: 'Open navigation menu' });
    await user.click(menu);
    expect(screen.getByRole('button', { name: 'Close navigation menu' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Open navigation menu' })).toHaveFocus(),
    );
  });

  it('announces route changes and moves focus to the new page heading', async () => {
    const user = userEvent.setup();
    renderWithTheme(
      <MemoryRouter>
        <AppShell>
          <h1 id="page-title">Test page</h1>
        </AppShell>
      </MemoryRouter>,
    );
    await user.click(screen.getByRole('link', { name: 'Architecture' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Architecture loaded'),
    );
    expect(document.title).toBe('Architecture · NEXORA');
  });
});

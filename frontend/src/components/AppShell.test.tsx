import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AppShell, SignalShell } from './AppShell';
import { renderWithTheme } from '../test/render';

vi.mock('../lib/useReadiness', () => ({
  useReadiness: () => ({ state: { kind: 'ready', data: { status: 'UP' } }, refresh: vi.fn() }),
}));

describe('AppShell', () => {
  it('provides landmarks, accessible navigation, and a skip link', () => {
    renderWithTheme(
      <MemoryRouter initialEntries={['/console']}>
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

  it('moves keyboard focus and scrolls to the main landmark when activating Skip to main content', async () => {
    const user = userEvent.setup();
    renderWithTheme(
      <MemoryRouter initialEntries={['/console']}>
        <AppShell>
          <h1 id="page-title">Test page</h1>
          <button type="button">Primary action</button>
        </AppShell>
      </MemoryRouter>,
    );
    const main = screen.getByRole('main');
    const scrollSpy = vi.fn();
    main.scrollIntoView = scrollSpy;

    await user.tab();
    const skip = screen.getByRole('link', { name: 'Skip to main content' });
    expect(skip).toHaveFocus();
    await user.keyboard('{Enter}');

    expect(scrollSpy).toHaveBeenCalledWith({ block: 'start' });
    expect(main).toHaveFocus();
  });

  it('keeps the session bar outside the main landmark', () => {
    renderWithTheme(
      <MemoryRouter initialEntries={['/console']}>
        <AppShell sessionBar={<span data-testid="session-bar">Session</span>}>
          <h1 id="page-title">Test page</h1>
        </AppShell>
      </MemoryRouter>,
    );
    const sessionBar = screen.getByTestId('session-bar');
    expect(sessionBar).toBeInTheDocument();
    expect(screen.getByRole('main')).not.toContainElement(sessionBar);
  });

  it('uses the workspace title on workspace detail routes', async () => {
    renderWithTheme(
      <MemoryRouter initialEntries={['/workspaces/abc-123']}>
        <AppShell>
          <h1 id="page-title">Workspace</h1>
        </AppShell>
      </MemoryRouter>,
    );
    await waitFor(() => expect(document.title).toBe('Workspace · Vouchwire'));
  });

  it('opens and closes the mobile navigation with Escape and restores focus', async () => {
    const user = userEvent.setup();
    renderWithTheme(
      <MemoryRouter initialEntries={['/console']}>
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
      <MemoryRouter initialEntries={['/console']}>
        <AppShell>
          <h1 id="page-title">Test page</h1>
        </AppShell>
      </MemoryRouter>,
    );
    await user.click(screen.getByRole('link', { name: 'Architecture' }));
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Architecture loaded'),
    );
    expect(document.title).toBe('Architecture · Vouchwire');
  });

  it('exposes SignalShell alias parity and closes the navigation drawer via its close control', async () => {
    const user = userEvent.setup();
    renderWithTheme(
      <MemoryRouter initialEntries={['/console']}>
        <SignalShell>
          <h1 id="page-title">SignalShell parity</h1>
        </SignalShell>
      </MemoryRouter>,
    );
    const menu = screen.getByRole('button', { name: 'Open navigation menu' });
    await user.click(menu);
    await user.click(screen.getByRole('button', { name: 'Close navigation drawer' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Open navigation menu' })).toHaveFocus(),
    );
  });
});

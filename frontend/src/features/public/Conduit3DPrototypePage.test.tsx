import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../../lib/theme';
import { SessionContext } from '../session/session-context';
import Conduit3DPrototypePage from './Conduit3DPrototypePage';

vi.mock('./AttestedConduit3D', () => ({
  AttestedConduit3D: ({
    tone,
    lifecycleStep,
    onFallback,
  }: {
    tone?: string;
    lifecycleStep?: number;
    onFallback?: () => void;
  }) => (
    <div data-testid="mock-conduit-3d" data-tone={tone} data-step={lifecycleStep}>
      <button type="button" onClick={() => onFallback?.()}>
        Trigger WebGL fallback
      </button>
    </div>
  ),
}));

function renderPrototype() {
  return render(
    <MemoryRouter initialEntries={['/proto/conduit-3d']}>
      <ThemeProvider>
        <SessionContext.Provider
          value={{
            state: { kind: 'anonymous', expired: false },
            signInWith: vi.fn(async () => undefined),
            signUpWith: vi.fn(async () => undefined),
            signOut: vi.fn(async () => undefined),
            reportExpired: vi.fn(),
            retry: vi.fn(),
          }}
        >
          <Conduit3DPrototypePage />
        </SessionContext.Provider>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

describe('Conduit3DPrototypePage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('synchronizes lifecycle steps across the 3D scene, Event Folio, and Replay Lineage', async () => {
    renderPrototype();

    const mock3d = await screen.findByTestId('mock-conduit-3d');
    expect(mock3d).toHaveAttribute('data-step', '3');
    expect(mock3d).toHaveAttribute('data-tone', 'succeeded');

    fireEvent.click(screen.getByRole('button', { name: '03 · Lease Expired & Fenced' }));

    expect(mock3d).toHaveAttribute('data-step', '2');
    expect(mock3d).toHaveAttribute('data-tone', 'danger');
    expect(screen.getByText('FENCED · LATE_SEND')).toBeInTheDocument();
    expect(screen.getByText('v1 fenced -> Re-claim eligible')).toBeInTheDocument();
  });

  it('falls back to AttestedConduitStage when WebGL fails or loses context', async () => {
    renderPrototype();

    const trigger = await screen.findByRole('button', {
      name: 'Trigger WebGL fallback',
      hidden: true,
    });
    fireEvent.click(trigger);

    expect(screen.queryByTestId('mock-conduit-3d')).not.toBeInTheDocument();
    expect(document.querySelector('.vw-conduit-sculpture')).toBeInTheDocument();
  });

  it('starts paused when prefers-reduced-motion is enabled', async () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      renderPrototype();
      const toggle = await screen.findByRole('button', { name: /cycle/i });
      expect(toggle).toHaveAttribute('aria-pressed', 'false');
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });
});

import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ReadinessBadge } from './ReadinessBadge';
import { useReadiness } from '../lib/useReadiness';
import { renderWithTheme } from '../test/render';

vi.mock('../lib/useReadiness', () => ({ useReadiness: vi.fn() }));

describe('ReadinessBadge', () => {
  it('shows a real healthy response', () => {
    vi.mocked(useReadiness).mockReturnValue({
      state: { kind: 'ready', data: { status: 'UP' } },
      refresh: vi.fn(),
    });
    renderWithTheme(<ReadinessBadge />);
    expect(screen.getByText('API ready')).toBeInTheDocument();
  });

  it('does not turn an unavailable service into a success state', () => {
    vi.mocked(useReadiness).mockReturnValue({
      state: { kind: 'error', message: 'offline', correlationId: null },
      refresh: vi.fn(),
    });
    renderWithTheme(<ReadinessBadge />);
    expect(screen.getByText('API unavailable')).toBeInTheDocument();
  });
});

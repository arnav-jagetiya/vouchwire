import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';
import { RevealSecretModal } from './RevealSecretModal';
import { renderWithTheme } from '../test/render';

function ThrowingChild({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error('simulated failure');
  }
  return <p>Healthy surface</p>;
}

describe('ErrorBoundary & RevealSecretModal', () => {
  it('renders a safe recovery fallback when a child route throws (NX-DEF-006)', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderWithTheme(
      <MemoryRouter>
        <ErrorBoundary>
          <ThrowingChild shouldThrow />
        </ErrorBoundary>
      </MemoryRouter>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Something unexpected happened');
    expect(screen.getByRole('link', { name: 'Back to Overview' })).toHaveAttribute(
      'href',
      '/console',
    );
    consoleSpy.mockRestore();
  });

  it('reveals a one-time secret, announces clipboard copy, and closes cleanly', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    renderWithTheme(
      <RevealSecretModal
        open
        title="Webhook Signing Secret Issued"
        label="Signing secret (whsec_)"
        secretValue="whsec_test_secret_12345"
        warning="Store this value safely. Plaintext cannot be viewed again."
        onClose={onClose}
      />,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('whsec_test_secret_12345')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Copy value' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('whsec_test_secret_12345'));
    expect(screen.getByRole('status')).toHaveTextContent(/Copied to clipboard/i);

    await user.click(screen.getByRole('button', { name: 'I have saved this value' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

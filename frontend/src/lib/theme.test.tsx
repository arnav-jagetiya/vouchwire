import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from './theme';
import { useTheme } from './theme-context';
import { renderWithTheme } from '../test/render';

function ThemeProbe() {
  const { preference, resolvedTheme, setPreference } = useTheme();
  return (
    <>
      <output data-testid="preference">{preference}</output>
      <output data-testid="resolved">{resolvedTheme}</output>
      <button onClick={() => setPreference('light')}>Light</button>
      <button onClick={() => setPreference('dark')}>Dark</button>
      <button onClick={() => setPreference('system')}>System</button>
    </>
  );
}

describe('ThemeProvider', () => {
  it('defaults to System and applies the resolved light theme', () => {
    renderWithTheme(<ThemeProbe />);
    expect(screen.getByTestId('preference')).toHaveTextContent('system');
    expect(screen.getByTestId('resolved')).toHaveTextContent('light');
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('persists a validated preference and applies it to the document', async () => {
    const user = userEvent.setup();
    renderWithTheme(<ThemeProbe />);
    await user.click(screen.getByRole('button', { name: 'Dark' }));
    expect(screen.getByTestId('resolved')).toHaveTextContent('dark');
    expect(window.localStorage.getItem('vouchwire-theme')).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('follows system changes only while System is selected', async () => {
    let listener: ((event: MediaQueryListEvent) => void) | undefined;
    const media = {
      matches: true,
      media: '(prefers-color-scheme: dark)',
      addEventListener: vi.fn((_: string, callback: (event: MediaQueryListEvent) => void) => {
        listener = callback;
      }),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      onchange: null,
      dispatchEvent: vi.fn(),
    };
    vi.spyOn(window, 'matchMedia').mockReturnValue(media as unknown as MediaQueryList);
    const user = userEvent.setup();
    renderWithTheme(<ThemeProbe />);
    expect(screen.getByTestId('resolved')).toHaveTextContent('dark');
    act(() => listener?.({ matches: false } as MediaQueryListEvent));
    expect(screen.getByTestId('resolved')).toHaveTextContent('light');
    await user.click(screen.getByRole('button', { name: 'Dark' }));
    act(() => listener?.({ matches: true } as MediaQueryListEvent));
    expect(screen.getByTestId('resolved')).toHaveTextContent('dark');
  });

  it('recovers from an invalid stored value', () => {
    window.localStorage.setItem('vouchwire-theme', 'unexpected');
    renderWithTheme(<ThemeProbe />);
    expect(screen.getByTestId('preference')).toHaveTextContent('system');
  });
});

describe('ThemeProvider composition', () => {
  it('renders children', () => {
    renderWithTheme(
      <ThemeProvider>
        <span>Workspace</span>
      </ThemeProvider>,
    );
    expect(screen.getByText('Workspace')).toBeInTheDocument();
  });
});

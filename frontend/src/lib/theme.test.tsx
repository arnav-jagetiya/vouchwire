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

function ensureThemeColorMeta() {
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    document.head.appendChild(meta);
  }
  return meta;
}

describe('ThemeProvider', () => {
  it('defaults to System and applies the resolved Porcelain White light ground', () => {
    const meta = ensureThemeColorMeta();
    renderWithTheme(<ThemeProbe />);
    expect(screen.getByTestId('preference')).toHaveTextContent('system');
    expect(screen.getByTestId('resolved')).toHaveTextContent('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.dataset.palette).toBeUndefined();
    expect(meta.getAttribute('content')).toBe('#F5F3EE');
  });

  it('persists validated theme preferences across Charcoal Slate dark and Warm Alabaster light grounds', async () => {
    const meta = ensureThemeColorMeta();
    const user = userEvent.setup();
    renderWithTheme(<ThemeProbe />);

    await user.click(screen.getByRole('button', { name: 'Dark' }));
    expect(screen.getByTestId('resolved')).toHaveTextContent('dark');
    expect(window.localStorage.getItem('vouchwire-theme')).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(meta.getAttribute('content')).toBe('#0D0E11');

    await user.click(screen.getByRole('button', { name: 'Light' }));
    expect(screen.getByTestId('resolved')).toHaveTextContent('light');
    expect(window.localStorage.getItem('vouchwire-theme')).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(meta.getAttribute('content')).toBe('#F5F3EE');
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

  it('recovers from invalid stored theme values and cleans legacy palette storage safely without losing theme', () => {
    window.localStorage.setItem('vouchwire-theme', 'dark');
    window.localStorage.setItem('vouchwire-palette', 'glacier');
    document.documentElement.dataset.palette = 'glacier';

    renderWithTheme(<ThemeProbe />);
    expect(screen.getByTestId('preference')).toHaveTextContent('dark');
    expect(screen.getByTestId('resolved')).toHaveTextContent('dark');
    expect(window.localStorage.getItem('vouchwire-theme')).toBe('dark');
    expect(window.localStorage.getItem('vouchwire-palette')).toBeNull();
    expect(document.documentElement.dataset.palette).toBeUndefined();
  });

  it('recovers to System when stored theme is invalid', () => {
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

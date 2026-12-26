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
      <button onClick={() => setPreference('glacier')}>Glacier</button>
      <button onClick={() => setPreference('abyssal-aurora')}>Abyssal</button>
      <button onClick={() => setPreference('solar-ember')}>Ember</button>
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
  it('defaults to Solar Ember regardless of OS color scheme when no preference is stored', () => {
    const meta = ensureThemeColorMeta();
    renderWithTheme(<ThemeProbe />);
    expect(screen.getByTestId('preference')).toHaveTextContent('solar-ember');
    expect(screen.getByTestId('resolved')).toHaveTextContent('solar-ember');
    expect(document.documentElement.dataset.theme).toBe('solar-ember');
    expect(document.documentElement.dataset.palette).toBeUndefined();
    expect(meta.getAttribute('content')).toBe('#110D0B');
  });

  it('persists validated theme preferences across Abyssal Aurora, Glacier, and Solar Ember', async () => {
    const meta = ensureThemeColorMeta();
    const user = userEvent.setup();
    renderWithTheme(<ThemeProbe />);

    await user.click(screen.getByRole('button', { name: 'Abyssal' }));
    expect(screen.getByTestId('resolved')).toHaveTextContent('abyssal-aurora');
    expect(window.localStorage.getItem('vouchwire-theme')).toBe('abyssal-aurora');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(meta.getAttribute('content')).toBe('#070B12');

    await user.click(screen.getByRole('button', { name: 'Glacier' }));
    expect(screen.getByTestId('resolved')).toHaveTextContent('glacier');
    expect(window.localStorage.getItem('vouchwire-theme')).toBe('glacier');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(meta.getAttribute('content')).toBe('#F4F7FA');

    await user.click(screen.getByRole('button', { name: 'Ember' }));
    expect(screen.getByTestId('resolved')).toHaveTextContent('solar-ember');
    expect(window.localStorage.getItem('vouchwire-theme')).toBe('solar-ember');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(meta.getAttribute('content')).toBe('#110D0B');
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
    await user.click(screen.getByRole('button', { name: 'System' }));
    expect(screen.getByTestId('resolved')).toHaveTextContent('abyssal-aurora');
    act(() => listener?.({ matches: false } as MediaQueryListEvent));
    expect(screen.getByTestId('resolved')).toHaveTextContent('glacier');
    await user.click(screen.getByRole('button', { name: 'Abyssal' }));
    act(() => listener?.({ matches: true } as MediaQueryListEvent));
    expect(screen.getByTestId('resolved')).toHaveTextContent('abyssal-aurora');
  });

  it('migrates legacy dark/light and cleans legacy palette storage safely without losing theme', () => {
    window.localStorage.setItem('vouchwire-theme', 'dark');
    window.localStorage.setItem('vouchwire-palette', 'glacier');
    document.documentElement.dataset.palette = 'glacier';

    renderWithTheme(<ThemeProbe />);
    expect(screen.getByTestId('preference')).toHaveTextContent('abyssal-aurora');
    expect(screen.getByTestId('resolved')).toHaveTextContent('abyssal-aurora');
    expect(window.localStorage.getItem('vouchwire-theme')).toBe('dark');
    expect(window.localStorage.getItem('vouchwire-palette')).toBeNull();
    expect(document.documentElement.dataset.palette).toBeUndefined();
  });

  it('recovers to Solar Ember when stored theme is invalid', () => {
    window.localStorage.setItem('vouchwire-theme', 'unexpected');
    renderWithTheme(<ThemeProbe />);
    expect(screen.getByTestId('preference')).toHaveTextContent('solar-ember');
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

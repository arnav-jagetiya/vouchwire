import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { ThemeContext } from './theme-context';
import type { Palette, ResolvedTheme, ThemePreference } from './theme-context';

const THEME_STORAGE_KEY = 'vouchwire-theme';
const PALETTE_STORAGE_KEY = 'vouchwire-palette';

const groundCanvas: Record<Palette, Record<ResolvedTheme, string>> = {
  abyssal: { dark: '#080a16', light: '#f6f7fc' },
  glacier: { dark: '#061019', light: '#f3f9fc' },
};

function isThemePreference(value: string | null): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

function isPalette(value: string | null): value is Palette {
  return value === 'abyssal' || value === 'glacier';
}

function readStoredPreference(): ThemePreference {
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(value) ? value : 'system';
  } catch {
    return 'system';
  }
}

function readStoredPalette(): Palette {
  try {
    const value = window.localStorage.getItem(PALETTE_STORAGE_KEY);
    return isPalette(value) ? value : 'abyssal';
  } catch {
    return 'abyssal';
  }
}

function readSystemTheme(): ResolvedTheme {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function ThemeProvider({ children }: PropsWithChildren) {
  const [preference, setPreferenceState] = useState<ThemePreference>(readStoredPreference);
  const [palette, setPaletteState] = useState<Palette>(readStoredPalette);
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(readSystemTheme);
  const resolvedTheme = preference === 'system' ? systemTheme : preference;

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) =>
      setSystemTheme(event.matches ? 'dark' : 'light');
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme;
    root.dataset.palette = palette;
    root.style.colorScheme = resolvedTheme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', groundCanvas[palette][resolvedTheme]);
  }, [resolvedTheme, palette]);

  const setPreference = useCallback((nextPreference: ThemePreference) => {
    setPreferenceState(nextPreference);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextPreference);
    } catch {
      // Theme changes still apply when storage is unavailable.
    }
  }, []);

  const setPalette = useCallback((nextPalette: Palette) => {
    setPaletteState(nextPalette);
    try {
      window.localStorage.setItem(PALETTE_STORAGE_KEY, nextPalette);
    } catch {
      // Palette changes still apply when storage is unavailable.
    }
  }, []);

  const value = useMemo(
    () => ({ preference, resolvedTheme, palette, setPreference, setPalette }),
    [preference, resolvedTheme, palette, setPreference, setPalette],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

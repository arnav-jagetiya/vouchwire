import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { ThemeContext } from './theme-context';
import type { ResolvedTheme, ThemePreference } from './theme-context';

const THEME_STORAGE_KEY = 'vouchwire-theme';
const LEGACY_PALETTE_STORAGE_KEY = 'vouchwire-palette';

const groundCanvas: Record<ResolvedTheme, string> = {
  'abyssal-aurora': '#070B12',
  glacier: '#F4F7FA',
  'solar-ember': '#110D0B',
};

const colorSchemes: Record<ResolvedTheme, 'dark' | 'light'> = {
  'abyssal-aurora': 'dark',
  glacier: 'light',
  'solar-ember': 'dark',
};

function normalizePreference(value: string | null): ThemePreference {
  if (
    value === 'abyssal-aurora' ||
    value === 'glacier' ||
    value === 'solar-ember' ||
    value === 'system'
  ) {
    return value;
  }
  if (value === 'dark') return 'abyssal-aurora';
  if (value === 'light') return 'glacier';
  return 'solar-ember';
}

function readStoredPreference(): ThemePreference {
  try {
    return normalizePreference(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

function cleanupLegacyPaletteStorage(): void {
  try {
    window.localStorage.removeItem(LEGACY_PALETTE_STORAGE_KEY);
  } catch {
    // Storage cleanup is best-effort when storage is unavailable or restricted.
  }
}

function readSystemTheme(): 'abyssal-aurora' | 'glacier' {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'abyssal-aurora' : 'glacier';
}

export function ThemeProvider({ children }: PropsWithChildren) {
  const [preference, setPreferenceState] = useState<ThemePreference>(readStoredPreference);
  const [systemTheme, setSystemTheme] = useState<'abyssal-aurora' | 'glacier'>(readSystemTheme);
  const resolvedTheme: ResolvedTheme = preference === 'system' ? systemTheme : preference;

  useEffect(() => {
    cleanupLegacyPaletteStorage();
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) =>
      setSystemTheme(event.matches ? 'abyssal-aurora' : 'glacier');
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme;
    delete root.dataset.palette;
    root.style.colorScheme = colorSchemes[resolvedTheme];
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', groundCanvas[resolvedTheme]);
  }, [resolvedTheme]);

  const setPreference = useCallback((nextPreference: ThemePreference) => {
    setPreferenceState(nextPreference);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextPreference);
    } catch {
      // Theme changes still apply when storage is unavailable.
    }
  }, []);

  const value = useMemo(
    () => ({ preference, resolvedTheme, setPreference }),
    [preference, resolvedTheme, setPreference],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

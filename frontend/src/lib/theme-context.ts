import { createContext, useContext } from 'react';

export type ResolvedTheme = 'abyssal-aurora' | 'glacier' | 'solar-ember';
export type ThemePreference = 'system' | ResolvedTheme;

export interface ThemeContextValue {
  preference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  setPreference: (preference: ThemePreference) => void;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within ThemeProvider');
  return context;
}

import { Monitor, Moon, Palette as PaletteIcon, Sun } from 'lucide-react';
import { useTheme } from '../lib/theme-context';
import type { Palette, ThemePreference } from '../lib/theme-context';

const themeOptions: Array<{ value: ThemePreference; label: string; icon: typeof Sun }> = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

const paletteOptions: Array<{ value: Palette; label: string }> = [
  { value: 'abyssal', label: 'Abyssal Aurora' },
  { value: 'glacier', label: 'Glacier' },
];

export function ThemeSwitcher({ idPrefix = 'theme' }: { idPrefix?: string }) {
  const { preference, resolvedTheme, palette, setPreference, setPalette } = useTheme();
  const themeId = `${idPrefix}-preference`;
  const paletteId = `${idPrefix}-palette`;
  const resolutionId = `${idPrefix}-resolution`;

  return (
    <div className="theme-control">
      <label htmlFor={themeId} className="theme-label">
        <span className="sr-only">Color theme</span>
        {preference === 'light' ? <Sun size={16} aria-hidden="true" /> : null}
        {preference === 'dark' ? <Moon size={16} aria-hidden="true" /> : null}
        {preference === 'system' ? <Monitor size={16} aria-hidden="true" /> : null}
      </label>
      <select
        id={themeId}
        value={preference}
        onChange={(event) => setPreference(event.target.value as ThemePreference)}
        aria-describedby={resolutionId}
      >
        {themeOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <label htmlFor={paletteId} className="theme-label">
        <span className="sr-only">Color palette</span>
        <PaletteIcon size={16} aria-hidden="true" />
      </label>
      <select
        id={paletteId}
        value={palette}
        onChange={(event) => setPalette(event.target.value as Palette)}
      >
        {paletteOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <span id={resolutionId} className="sr-only">
        Resolved theme: {resolvedTheme}
      </span>
    </div>
  );
}

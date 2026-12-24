import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme } from '../lib/theme-context';
import type { ThemePreference } from '../lib/theme-context';

const themeOptions: Array<{ value: ThemePreference; label: string; icon: typeof Sun }> = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

export function ThemeSwitcher({ idPrefix = 'theme' }: { idPrefix?: string }) {
  const { preference, resolvedTheme, setPreference } = useTheme();
  const themeId = `${idPrefix}-preference`;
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
      <span id={resolutionId} className="sr-only">
        Resolved theme: {resolvedTheme}
      </span>
    </div>
  );
}

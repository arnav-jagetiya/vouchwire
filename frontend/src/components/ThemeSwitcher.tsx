import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme } from '../lib/theme-context';
import type { ThemePreference } from '../lib/theme-context';

const options: Array<{ value: ThemePreference; label: string; icon: typeof Sun }> = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

export function ThemeSwitcher() {
  const { preference, resolvedTheme, setPreference } = useTheme();
  return (
    <div className="theme-control">
      <label htmlFor="theme-preference" className="theme-label">
        <span className="sr-only">Color theme</span>
        {preference === 'light' ? <Sun size={16} aria-hidden="true" /> : null}
        {preference === 'dark' ? <Moon size={16} aria-hidden="true" /> : null}
        {preference === 'system' ? <Monitor size={16} aria-hidden="true" /> : null}
      </label>
      <select
        id="theme-preference"
        value={preference}
        onChange={(event) => setPreference(event.target.value as ThemePreference)}
        aria-describedby="theme-resolution"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <span id="theme-resolution" className="sr-only">
        Resolved theme: {resolvedTheme}
      </span>
    </div>
  );
}

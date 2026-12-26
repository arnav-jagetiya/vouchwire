import { Flame, Monitor, Snowflake, Sparkles } from 'lucide-react';
import { useTheme } from '../lib/theme-context';
import type { ThemePreference } from '../lib/theme-context';

const themeOptions: Array<{ value: ThemePreference; label: string }> = [
  { value: 'solar-ember', label: 'Solar Ember' },
  { value: 'abyssal-aurora', label: 'Abyssal Aurora' },
  { value: 'glacier', label: 'Glacier' },
  { value: 'system', label: 'System' },
];

const themeLabels: Record<string, string> = {
  'abyssal-aurora': 'Abyssal Aurora',
  glacier: 'Glacier',
  'solar-ember': 'Solar Ember',
};

export function ThemeSwitcher({ idPrefix = 'theme' }: { idPrefix?: string }) {
  const { preference, resolvedTheme, setPreference } = useTheme();
  const themeId = `${idPrefix}-preference`;
  const resolutionId = `${idPrefix}-resolution`;

  return (
    <div className="theme-control">
      <label htmlFor={themeId} className="theme-label">
        <span className="sr-only">Color theme</span>
        {preference === 'system' ? <Monitor size={16} aria-hidden="true" /> : null}
        {preference === 'abyssal-aurora' ? <Sparkles size={16} aria-hidden="true" /> : null}
        {preference === 'glacier' ? <Snowflake size={16} aria-hidden="true" /> : null}
        {preference === 'solar-ember' ? <Flame size={16} aria-hidden="true" /> : null}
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
        Resolved theme: {themeLabels[resolvedTheme] ?? resolvedTheme}
      </span>
    </div>
  );
}

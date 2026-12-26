import { Check } from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import { ThemeSwitcher } from '../../components/ThemeSwitcher';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useTheme, type ThemePreference } from '../../lib/theme-context';
import { useSession } from '../session/session-context';

const THEME_OPTIONS: readonly {
  id: ThemePreference;
  label: string;
  badge?: string;
  description: string;
}[] = [
  {
    id: 'solar-ember',
    label: 'Solar Ember',
    badge: 'Default',
    description: 'Volcanic charcoal & copper',
  },
  {
    id: 'abyssal-aurora',
    label: 'Abyssal Aurora',
    description: 'Midnight navy, indigo & emerald',
  },
  {
    id: 'glacier',
    label: 'Glacier',
    description: 'Light porcelain & frosted quartz',
  },
  {
    id: 'system',
    label: 'System',
    description: 'Follows OS color scheme',
  },
];

export function SettingsPage() {
  const { state, signOut } = useSession();
  const { preference, setPreference } = useTheme();
  const user = state.kind === 'authenticated' ? state.user : null;
  const initials = user
    ? (user.displayName || user.username)
        .split(/\s+/)
        .map((part) => part[0]?.toUpperCase() ?? '')
        .join('')
        .slice(0, 2) || 'VW'
    : 'VW';

  return (
    <div className="page settings-page">
      <PageHeader
        eyebrow="ACCOUNT"
        title="Settings"
        description="Appearance preferences and active session identity."
      />

      <InstrumentSurface
        as="section"
        tone="instrument"
        density="spacious"
        className="settings-section"
        ariaLabelledBy="settings-appearance"
      >
        <div className="vw-settings-head">
          <div>
            <h2 id="settings-appearance">Appearance &amp; Theme</h2>
            <p>
              Solar Ember (default), Abyssal Aurora, Glacier, or System appearance applies
              immediately and persists locally without reload flash.
            </p>
          </div>
          <ThemeSwitcher idPrefix="settings-theme" />
        </div>

        <div className="vw-settings-theme-grid" role="group" aria-label="Theme presets">
          {THEME_OPTIONS.map((option) => {
            const active = preference === option.id;
            return (
              <button
                key={option.id}
                type="button"
                className={`vw-settings-theme-card${active ? ' vw-settings-theme-card--active' : ''}`}
                aria-pressed={active}
                onClick={() => setPreference(option.id)}
              >
                <span
                  className={`vw-settings-theme-swatch vw-settings-theme-swatch--${option.id}`}
                  aria-hidden="true"
                />
                <span className="vw-settings-theme-title">
                  <strong>{option.label}</strong>
                  {option.badge ? <span className="meta-pill">{option.badge}</span> : null}
                  {active ? <Check size={14} aria-hidden="true" /> : null}
                </span>
                <span className="vw-settings-theme-desc">{option.description}</span>
              </button>
            );
          })}
        </div>
      </InstrumentSurface>

      <InstrumentSurface
        as="section"
        tone="instrument"
        density="spacious"
        className="settings-section"
        ariaLabelledBy="settings-account"
      >
        <h2 id="settings-account">Session &amp; Account</h2>
        <div className="vw-settings-account-row">
          {user ? (
            <div className="vw-settings-identity">
              <span className="vw-settings-avatar mono" aria-hidden="true">
                {initials}
              </span>
              <div>
                <p className="vw-settings-name">
                  <strong>{user.displayName}</strong> ·{' '}
                  <span className="mono">@{user.username}</span>
                </p>
                <StatusBadge tone="success">Authenticated · HttpOnly Cookie</StatusBadge>
              </div>
            </div>
          ) : (
            <p>No active session.</p>
          )}
          <button
            type="button"
            className="vw-button vw-button--secondary"
            onClick={() => {
              void signOut();
            }}
          >
            Sign out
          </button>
        </div>
      </InstrumentSurface>
    </div>
  );
}

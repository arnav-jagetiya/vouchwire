import { PageHeader } from '../../components/PageHeader';
import { ThemeSwitcher } from '../../components/ThemeSwitcher';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { useSession } from '../session/session-context';

export function SettingsPage() {
  const { state, signOut } = useSession();
  const user = state.kind === 'authenticated' ? state.user : null;

  return (
    <div className="page settings-page">
      <PageHeader
        eyebrow="ACCOUNT"
        title="Settings"
        description="Appearance and account controls for this device and session."
      />

      <InstrumentSurface
        as="section"
        tone="plane"
        density="standard"
        className="settings-section"
        ariaLabelledBy="settings-appearance"
      >
        <h2 id="settings-appearance">Appearance</h2>
        <p>Light, Dark, or System appearance applies immediately and is stored on this device.</p>
        <ThemeSwitcher idPrefix="settings-theme" />
      </InstrumentSurface>

      <InstrumentSurface
        as="section"
        tone="rail"
        density="standard"
        className="settings-section"
        ariaLabelledBy="settings-account"
      >
        <h2 id="settings-account">Account</h2>
        {user ? (
          <dl className="settings-list">
            <div>
              <dt>Name</dt>
              <dd>{user.displayName}</dd>
            </div>
            <div>
              <dt>Username</dt>
              <dd>@{user.username}</dd>
            </div>
          </dl>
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
      </InstrumentSurface>
    </div>
  );
}

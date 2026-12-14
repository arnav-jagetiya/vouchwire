import { ThemeSwitcher } from '../../components/ThemeSwitcher';
import { useSession } from '../session/session-context';

export function SettingsPage() {
  const { state, signOut } = useSession();
  const user = state.kind === 'authenticated' ? state.user : null;

  return (
    <div className="page settings-page">
      <header className="page-header">
        <div className="page-header-copy">
          <p className="page-eyebrow">ACCOUNT</p>
          <h1 id="page-title">Settings</h1>
          <p className="page-subtitle">
            Appearance and account controls for this device and session.
          </p>
        </div>
      </header>

      <section className="settings-section" aria-labelledby="settings-appearance">
        <h2 id="settings-appearance">Appearance</h2>
        <p>Palette and theme apply immediately and are stored on this device.</p>
        <ThemeSwitcher idPrefix="settings-theme" />
      </section>

      <section className="settings-section" aria-labelledby="settings-account">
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
      </section>
    </div>
  );
}

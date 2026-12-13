import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ApiClientError,
  createApplication,
  deleteApplication,
  grantMember,
  isForbidden,
  isSessionExpired,
  listApplications,
  listMembers,
  removeMember,
  updateApplication,
  type ApplicationDto,
  type UserDto,
  type WorkspaceMemberDto,
  type WorkspaceRole,
} from '../../lib/api';
import { useSession } from '../session/session-context';

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

type PageState =
  | { kind: 'loading' }
  | { kind: 'not-found' }
  | { kind: 'error'; message: string; correlationId: string | null }
  | { kind: 'ready'; applications: ApplicationDto[]; members: WorkspaceMemberDto[] };

function handleUnauthorized(error: unknown, reportExpired: () => void): boolean {
  if (isSessionExpired(error)) {
    reportExpired();
    return true;
  }
  return false;
}

export function WorkspacePage({ user }: { user: UserDto }) {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const { reportExpired } = useSession();
  const [pageState, setPageState] = useState<PageState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [appErrors, setAppErrors] = useState<Record<string, string>>({});
  const [appName, setAppName] = useState('');
  const [appSlug, setAppSlug] = useState('');
  const [creating, setCreating] = useState(false);
  const [editingAppId, setEditingAppId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editSlug, setEditSlug] = useState('');
  const [memberUsername, setMemberUsername] = useState('');
  const [memberRole, setMemberRole] = useState<WorkspaceRole>('VIEWER');
  const [memberBanner, setMemberBanner] = useState<string | null>(null);

  useEffect(() => {
    if (!workspaceId) return;
    window.localStorage.setItem('nexora-workspace', workspaceId);
    const controller = new AbortController();
    Promise.all([
      listApplications(workspaceId, controller.signal),
      listMembers(workspaceId, controller.signal),
    ])
      .then(([applications, members]) => setPageState({ kind: 'ready', applications, members }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (handleUnauthorized(error, reportExpired)) return;
        if (isForbidden(error) || (error instanceof ApiClientError && error.status === 404)) {
          setPageState({ kind: 'not-found' });
          return;
        }
        setPageState({
          kind: 'error',
          message:
            error instanceof ApiClientError && error.message
              ? error.message
              : 'The workspace could not be loaded.',
          correlationId: error instanceof ApiClientError ? error.correlationId : null,
        });
      });
    return () => controller.abort();
  }, [workspaceId, attempt, reportExpired]);

  const refresh = useCallback(() => setAttempt((value) => value + 1), []);

  const myRole =
    pageState.kind === 'ready'
      ? (pageState.members.find((member) => member.userId === user.id)?.role ?? null)
      : null;
  const canManage = myRole === 'OWNER' || myRole === 'MAINTAINER';

  async function onCreateApplication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspaceId) return;
    setCreating(true);
    setActionBanner(null);
    setAppErrors({});
    try {
      await createApplication(workspaceId, appName.trim(), appSlug.trim());
      setAppName('');
      setAppSlug('');
      refresh();
    } catch (error) {
      if (handleUnauthorized(error, reportExpired)) return;
      if (error instanceof ApiClientError) {
        const mapped: Record<string, string> = {};
        for (const detail of error.details) {
          if (detail.field) mapped[detail.field] = detail.message;
        }
        if (Object.keys(mapped).length > 0) setAppErrors(mapped);
        else setActionBanner(error.message || 'The application could not be registered.');
      } else {
        setActionBanner('NEXORA could not be reached. Please try again.');
      }
    } finally {
      setCreating(false);
    }
  }

  async function onToggleEnabled(application: ApplicationDto) {
    if (!workspaceId) return;
    setActionBanner(null);
    try {
      await updateApplication(workspaceId, application.id, {
        name: application.name,
        slug: application.slug,
        enabled: !application.enabled,
      });
      refresh();
    } catch (error) {
      if (handleUnauthorized(error, reportExpired)) return;
      setActionBanner(
        error instanceof ApiClientError && error.message
          ? error.message
          : 'The application could not be updated.',
      );
    }
  }

  async function onSaveEdit(application: ApplicationDto) {
    if (!workspaceId) return;
    setActionBanner(null);
    setAppErrors({});
    try {
      await updateApplication(workspaceId, application.id, {
        name: editName.trim(),
        slug: editSlug.trim(),
        enabled: application.enabled,
      });
      setEditingAppId(null);
      refresh();
    } catch (error) {
      if (handleUnauthorized(error, reportExpired)) return;
      if (error instanceof ApiClientError) {
        const mapped: Record<string, string> = {};
        for (const detail of error.details) {
          if (detail.field) mapped[detail.field] = detail.message;
        }
        if (Object.keys(mapped).length > 0) setAppErrors(mapped);
        else setActionBanner(error.message || 'The application could not be updated.');
      }
    }
  }

  async function onDeleteApplication(application: ApplicationDto) {
    if (!workspaceId) return;
    setActionBanner(null);
    try {
      await deleteApplication(workspaceId, application.id);
      refresh();
    } catch (error) {
      if (handleUnauthorized(error, reportExpired)) return;
      setActionBanner(
        error instanceof ApiClientError && error.message
          ? error.message
          : 'The application could not be deleted.',
      );
    }
  }

  async function onGrantMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspaceId) return;
    setMemberBanner(null);
    try {
      await grantMember(workspaceId, memberUsername.trim(), memberRole);
      setMemberUsername('');
      refresh();
    } catch (error) {
      if (handleUnauthorized(error, reportExpired)) return;
      setMemberBanner(
        error instanceof ApiClientError && error.message
          ? error.message
          : 'The member could not be added.',
      );
    }
  }

  async function onRevokeMember(member: WorkspaceMemberDto) {
    if (!workspaceId) return;
    setMemberBanner(null);
    try {
      await removeMember(workspaceId, member.userId);
      refresh();
    } catch (error) {
      if (handleUnauthorized(error, reportExpired)) return;
      setMemberBanner(
        error instanceof ApiClientError && error.message
          ? error.message
          : 'The member could not be removed.',
      );
    }
  }

  if (pageState.kind === 'loading') {
    return (
      <>
        <h1 id="page-title">Workspace</h1>
        <p className="nex-note" role="status">
          Loading workspace…
        </p>
      </>
    );
  }

  if (pageState.kind === 'not-found') {
    return (
      <>
        <h1 id="page-title">Workspace</h1>
        <div className="nex-empty-state">
          <h2>Workspace not found</h2>
          <p>It either does not exist or belongs to another tenant you cannot access.</p>
          <Link to="/workspaces">Back to all workspaces</Link>
        </div>
      </>
    );
  }

  if (pageState.kind === 'error') {
    return (
      <>
        <h1 id="page-title">Workspace</h1>
        <div className="nex-banner nex-banner--error" role="alert">
          <p>
            {pageState.message}
            {pageState.correlationId ? (
              <span className="nex-correlation"> Reference: {pageState.correlationId}</span>
            ) : null}
          </p>
          <button type="button" className="nex-button" onClick={refresh}>
            Try again
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      <h1 id="page-title">Workspace</h1>
      <p className="nex-lede">
        Your role here: <strong>{myRole ?? 'none (membership pending)'}</strong>{' '}
        <Link to="/workspaces">All workspaces</Link>
      </p>

      {actionBanner ? (
        <div className="nex-banner nex-banner--error" role="alert">
          <p>{actionBanner}</p>
        </div>
      ) : null}

      <section className="nex-section" aria-labelledby="apps-heading">
        <h2 id="apps-heading">Applications</h2>
        {pageState.applications.length === 0 ? (
          <p className="nex-note">No applications registered in this workspace yet.</p>
        ) : (
          <ul className="nex-app-list">
            {pageState.applications.map((application) => (
              <li key={application.id} className="nex-app-row">
                {editingAppId === application.id ? (
                  <form
                    className="nex-inline-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void onSaveEdit(application);
                    }}
                  >
                    <label htmlFor={`app-name-${application.id}`}>Name</label>
                    <input
                      id={`app-name-${application.id}`}
                      value={editName}
                      onChange={(event) => setEditName(event.target.value)}
                      required
                    />
                    <label htmlFor={`app-slug-${application.id}`}>Slug</label>
                    <input
                      id={`app-slug-${application.id}`}
                      value={editSlug}
                      onChange={(event) => setEditSlug(event.target.value)}
                      pattern={SLUG_PATTERN.source}
                      required
                    />
                    <button type="submit" className="nex-button">
                      Save
                    </button>
                    <button
                      type="button"
                      className="nex-button nex-button--secondary"
                      onClick={() => setEditingAppId(null)}
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    <span className="nex-app-name">
                      <Link
                        className="text-link"
                        to={`/workspaces/${workspaceId}/applications/${application.id}`}
                      >
                        {application.name}
                      </Link>{' '}
                      <code>{application.slug}</code>{' '}
                      <span
                        className={application.enabled ? 'nex-badge nex-badge--on' : 'nex-badge'}
                      >
                        {application.enabled ? 'enabled' : 'disabled'}
                      </span>
                    </span>
                    <span className="nex-app-actions">
                      <Link
                        className="nex-button nex-button--secondary"
                        to={`/workspaces/${workspaceId}/applications/${application.id}`}
                      >
                        Open console
                      </Link>
                      <Link
                        className="nex-button nex-button--secondary"
                        to={`/inspector?workspaceId=${workspaceId}&applicationId=${application.id}`}
                      >
                        Inspect
                      </Link>
                      {canManage ? (
                        <>
                          <button
                            type="button"
                            className="nex-button nex-button--secondary"
                            onClick={() => void onToggleEnabled(application)}
                          >
                            {application.enabled ? 'Disable' : 'Enable'}
                          </button>
                          <button
                            type="button"
                            className="nex-button nex-button--secondary"
                            onClick={() => {
                              setEditingAppId(application.id);
                              setEditName(application.name);
                              setEditSlug(application.slug);
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="nex-button nex-button--danger"
                            onClick={() => void onDeleteApplication(application)}
                          >
                            Delete
                          </button>
                        </>
                      ) : null}
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}

        {canManage ? (
          <form className="nex-form" onSubmit={onCreateApplication} aria-busy={creating} noValidate>
            <h3>Register an application</h3>
            <div className="nex-field">
              <label htmlFor="new-app-name">Name</label>
              <input
                id="new-app-name"
                value={appName}
                onChange={(event) => setAppName(event.target.value)}
                aria-invalid={appErrors.name ? true : undefined}
                aria-describedby={appErrors.name ? 'new-app-name-error' : undefined}
                required
              />
              {appErrors.name ? (
                <p className="nex-field-error" id="new-app-name-error">
                  {appErrors.name}
                </p>
              ) : null}
            </div>
            <div className="nex-field">
              <label htmlFor="new-app-slug">Slug</label>
              <input
                id="new-app-slug"
                value={appSlug}
                onChange={(event) => setAppSlug(event.target.value)}
                pattern={SLUG_PATTERN.source}
                aria-invalid={appErrors.slug ? true : undefined}
                aria-describedby={appErrors.slug ? 'new-app-slug-error' : 'new-app-slug-help'}
                required
              />
              {appErrors.slug ? (
                <p className="nex-field-error" id="new-app-slug-error">
                  {appErrors.slug}
                </p>
              ) : (
                <p className="nex-field-help" id="new-app-slug-help">
                  Lowercase letters, digits and single dashes.
                </p>
              )}
            </div>
            <button type="submit" className="nex-button" disabled={creating}>
              {creating ? 'Registering…' : 'Register application'}
            </button>
          </form>
        ) : (
          <p className="nex-note">
            Only owners and maintainers can register or modify applications.
          </p>
        )}
      </section>

      <section className="nex-section" aria-labelledby="members-heading">
        <h2 id="members-heading">Members</h2>
        <ul className="nex-member-list">
          {pageState.members.map((member) => (
            <li key={member.userId} className="nex-member-row">
              <span>
                {member.displayName} (@{member.username}) — <strong>{member.role}</strong>
              </span>
              {myRole === 'OWNER' && member.userId !== user.id ? (
                <button
                  type="button"
                  className="nex-button nex-button--danger"
                  onClick={() => void onRevokeMember(member)}
                >
                  Remove
                </button>
              ) : null}
            </li>
          ))}
        </ul>

        {myRole === 'OWNER' ? (
          <form className="nex-form" onSubmit={onGrantMember} noValidate>
            <h3>Add a member</h3>
            {memberBanner ? (
              <div className="nex-banner nex-banner--error" role="alert">
                <p>{memberBanner}</p>
              </div>
            ) : null}
            <div className="nex-field">
              <label htmlFor="member-username">Username</label>
              <input
                id="member-username"
                value={memberUsername}
                onChange={(event) => setMemberUsername(event.target.value)}
                required
              />
            </div>
            <div className="nex-field">
              <label htmlFor="member-role">Role</label>
              <select
                id="member-role"
                value={memberRole}
                onChange={(event) => setMemberRole(event.target.value as WorkspaceRole)}
              >
                <option value="OWNER">Owner</option>
                <option value="MAINTAINER">Maintainer</option>
                <option value="VIEWER">Viewer</option>
              </select>
            </div>
            <button type="submit" className="nex-button">
              Add member
            </button>
          </form>
        ) : memberBanner ? (
          <div className="nex-banner nex-banner--error" role="alert">
            <p>{memberBanner}</p>
          </div>
        ) : null}
      </section>
    </>
  );
}

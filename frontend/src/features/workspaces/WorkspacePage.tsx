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
  listWorkspaces,
  removeMember,
  updateApplication,
  type ApplicationDto,
  type UserDto,
  type WorkspaceDto,
  type WorkspaceMemberDto,
  type WorkspaceRole,
} from '../../lib/api';
import { PageHeader } from '../../components/PageHeader';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { LoadingSkeleton } from '../../components/ui/LoadingSkeleton';
import { MetricReadout } from '../../components/ui/MetricReadout';
import { MonospaceValue } from '../../components/ui/MonospaceValue';
import { SignalStatus } from '../../components/ui/SignalStatus';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
import { useSession } from '../session/session-context';

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

type PageState =
  | { kind: 'loading' }
  | { kind: 'not-found' }
  | { kind: 'error'; message: string; correlationId: string | null }
  | {
      kind: 'ready';
      workspace: WorkspaceDto | null;
      applications: ApplicationDto[];
      members: WorkspaceMemberDto[];
    };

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
  const [pendingAppDelete, setPendingAppDelete] = useState<ApplicationDto | null>(null);
  const [pendingMemberRemove, setPendingMemberRemove] = useState<WorkspaceMemberDto | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  useEffect(() => {
    if (!workspaceId) return;
    window.localStorage.setItem('vouchwire-workspace', workspaceId);
    const controller = new AbortController();
    Promise.all([
      listWorkspaces(controller.signal).catch(() => []),
      listApplications(workspaceId, controller.signal),
      listMembers(workspaceId, controller.signal),
    ])
      .then(([workspaces, applications, members]) =>
        setPageState({
          kind: 'ready',
          workspace: workspaces.find((ws) => ws.id === workspaceId) ?? null,
          applications,
          members,
        }),
      )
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
        setActionBanner('Vouchwire could not be reached. Please try again.');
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

  async function onConfirmDeleteApplication() {
    if (!workspaceId || !pendingAppDelete) return;
    setConfirmBusy(true);
    setActionBanner(null);
    try {
      await deleteApplication(workspaceId, pendingAppDelete.id);
      setPendingAppDelete(null);
      refresh();
    } catch (error) {
      if (handleUnauthorized(error, reportExpired)) return;
      setActionBanner(
        error instanceof ApiClientError && error.message
          ? error.message
          : 'The application could not be deleted.',
      );
      setPendingAppDelete(null);
    } finally {
      setConfirmBusy(false);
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

  async function onConfirmRemoveMember() {
    if (!workspaceId || !pendingMemberRemove) return;
    setConfirmBusy(true);
    setMemberBanner(null);
    try {
      await removeMember(workspaceId, pendingMemberRemove.userId);
      setPendingMemberRemove(null);
      refresh();
    } catch (error) {
      if (handleUnauthorized(error, reportExpired)) return;
      setMemberBanner(
        error instanceof ApiClientError && error.message
          ? error.message
          : 'The member could not be removed.',
      );
      setPendingMemberRemove(null);
    } finally {
      setConfirmBusy(false);
    }
  }

  if (pageState.kind === 'loading') {
    return (
      <div className="page page-workspace">
        <PageHeader
          eyebrow="WORKSPACE TENANT"
          title="Workspace"
          description="Loading applications, memberships, and role boundaries…"
        />
        <InstrumentSurface tone="plane" density="standard" className="console-skeleton">
          <LoadingSkeleton lines={3} label="Loading workspace" />
        </InstrumentSurface>
      </div>
    );
  }

  if (pageState.kind === 'not-found') {
    return (
      <div className="page page-workspace">
        <PageHeader
          eyebrow="WORKSPACE TENANT"
          title="Workspace"
          description="This workspace either does not exist or belongs to another tenant you cannot access."
          actions={
            <Link className="button button-outline" to="/workspaces">
              All workspaces
            </Link>
          }
        />
        <InstrumentSurface tone="rail" density="standard" className="vw-empty-state">
          <h2>Workspace not found</h2>
          <p>Select another workspace from your directory to continue.</p>
          <Link className="button button-primary" to="/workspaces">
            Back to all workspaces
          </Link>
        </InstrumentSurface>
      </div>
    );
  }

  if (pageState.kind === 'error') {
    return (
      <div className="page page-workspace">
        <PageHeader
          eyebrow="WORKSPACE TENANT"
          title="Workspace"
          description="Could not load workspace details."
        />
        <div className="vw-banner vw-banner--error" role="alert">
          <p>
            {pageState.message}
            {pageState.correlationId ? (
              <span className="vw-correlation"> Reference: {pageState.correlationId}</span>
            ) : null}
          </p>
          <button type="button" className="vw-button" onClick={refresh}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  const workspaceTitle = pageState.workspace?.name ?? 'Workspace';
  const workspaceDescription = pageState.workspace
    ? `Slug "${pageState.workspace.slug}" · Your role here: ${myRole ?? 'none (membership pending)'}.`
    : `Your role here: ${myRole ?? 'none (membership pending)'}. Applications, API keys, and endpoints are isolated inside this workspace.`;

  return (
    <div className="page page-workspace">
      <PageHeader
        eyebrow="WORKSPACE TENANT"
        title={workspaceTitle}
        description={workspaceDescription}
        actions={
          <Link className="button button-outline" to="/workspaces">
            All workspaces
          </Link>
        }
      />

      {actionBanner ? (
        <div className="vw-banner vw-banner--error" role="alert">
          <p>{actionBanner}</p>
        </div>
      ) : null}

      <div className="overview-readout-grid overview-readout-rail workspace-posture-rail">
        <MetricReadout
          label="Access Role"
          value={myRole ?? 'NONE'}
          tone={myRole === 'OWNER' ? 'signal' : myRole === 'MAINTAINER' ? 'succeeded' : 'neutral'}
          hint={
            myRole === 'OWNER'
              ? 'Full tenant, key & member control'
              : myRole === 'MAINTAINER'
                ? 'Application & endpoint operations'
                : 'Read-only tenant visibility'
          }
        />
        <MetricReadout
          label="Enabled Services"
          value={pageState.applications.filter((app) => app.enabled).length}
          unit={`/ ${pageState.applications.length}`}
          tone={pageState.applications.some((app) => !app.enabled) ? 'pending' : 'succeeded'}
          hint="Active vs disabled applications"
        />
        <MetricReadout
          label="Tenant Members"
          value={pageState.members.length}
          tone="neutral"
          hint={`${pageState.members.filter((m) => m.role === 'OWNER').length} owner(s)`}
        />
        <MetricReadout
          label="Isolation Scope"
          value={pageState.workspace?.slug ?? workspaceId ?? '—'}
          tone="signal"
          hint="Tenant boundary enforced on every query"
        />
      </div>

      <div className="console-grid">
        <div className="console-main-stack">
          <InstrumentSurface
            as="section"
            tone="plane"
            density="standard"
            ariaLabelledBy="apps-heading"
            className="vw-panel"
          >
            <div className="panel-head-inline">
              <div>
                <TechnicalLabel tone="faint">REGISTERED SERVICES</TechnicalLabel>
                <h2 id="apps-heading">Applications</h2>
              </div>
              <span className="meta-pill tabular-nums">
                {pageState.applications.length} registered
              </span>
            </div>
            <p className="vw-field-help">
              Disabling an application pauses new ingestion, Test Ping, claims, retry, and replay;
              already-in-flight deliveries finish normally and pending rows resume on enable.
            </p>
            {pageState.applications.length === 0 ? (
              <p className="vw-note">No applications registered in this workspace yet.</p>
            ) : (
              <ul className="vw-app-list">
                {pageState.applications.map((application) => (
                  <li key={application.id} className="vw-app-row">
                    {editingAppId === application.id ? (
                      <form
                        className="vw-inline-form"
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
                        <button type="submit" className="vw-button">
                          Save
                        </button>
                        <button
                          type="button"
                          className="vw-button vw-button--secondary"
                          onClick={() => setEditingAppId(null)}
                        >
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <>
                        <div className="vw-app-name">
                          <Link
                            className="text-link"
                            to={`/workspaces/${workspaceId}/applications/${application.id}`}
                          >
                            {application.name}
                          </Link>{' '}
                          <MonospaceValue as="code" tone="faint">
                            {application.slug}
                          </MonospaceValue>{' '}
                          <SignalStatus
                            status={application.enabled ? 'succeeded' : 'abandoned'}
                            label={application.enabled ? 'enabled' : 'disabled'}
                            compact
                          />
                        </div>
                        <span className="vw-app-actions">
                          <Link
                            className="vw-button vw-button--secondary"
                            to={`/workspaces/${workspaceId}/applications/${application.id}`}
                          >
                            Open console
                          </Link>
                          <Link
                            className="vw-button vw-button--secondary"
                            to={`/inspector?workspaceId=${workspaceId}&applicationId=${application.id}`}
                          >
                            Inspect
                          </Link>
                          {canManage ? (
                            <>
                              <button
                                type="button"
                                className="vw-button vw-button--secondary"
                                onClick={() => void onToggleEnabled(application)}
                              >
                                {application.enabled ? 'Disable' : 'Enable'}
                              </button>
                              <button
                                type="button"
                                className="vw-button vw-button--secondary"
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
                                className="vw-button vw-button--danger"
                                onClick={() => setPendingAppDelete(application)}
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
          </InstrumentSurface>

          <InstrumentSurface
            as="section"
            tone="rail"
            density="standard"
            ariaLabelledBy="members-heading"
            className="vw-panel"
          >
            <div className="panel-head-inline">
              <div>
                <TechnicalLabel tone="faint">RBAC BOUNDARY</TechnicalLabel>
                <h2 id="members-heading">Members</h2>
              </div>
              <span className="meta-pill tabular-nums">{pageState.members.length} members</span>
            </div>
            <ul className="vw-member-list">
              {pageState.members.map((member) => (
                <li key={member.userId} className="vw-member-row">
                  <div className="vw-member-identity">
                    <span>
                      {member.displayName} (@{member.username}) — <strong>{member.role}</strong>
                    </span>
                    <span className="vw-ws-meta tabular-nums">
                      Joined{' '}
                      <time dateTime={member.joinedAt}>
                        {new Date(member.joinedAt).toISOString().replace('.000Z', 'Z')}
                      </time>
                    </span>
                  </div>
                  {myRole === 'OWNER' && member.userId !== user.id ? (
                    <button
                      type="button"
                      className="vw-button vw-button--danger"
                      onClick={() => setPendingMemberRemove(member)}
                    >
                      Remove
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </InstrumentSurface>
        </div>

        <InstrumentSurface
          as="aside"
          tone="rail"
          density="standard"
          className="console-side-form vw-workspace-side"
          ariaLabel="Tenant administration"
        >
          {canManage ? (
            <form
              className="vw-form"
              onSubmit={onCreateApplication}
              aria-busy={creating}
              noValidate
            >
              <h3>Register an application</h3>
              <div className="vw-field">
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
                  <p className="vw-field-error" id="new-app-name-error">
                    {appErrors.name}
                  </p>
                ) : null}
              </div>
              <div className="vw-field">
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
                  <p className="vw-field-error" id="new-app-slug-error">
                    {appErrors.slug}
                  </p>
                ) : (
                  <p className="vw-field-help" id="new-app-slug-help">
                    Lowercase letters, digits and single dashes.
                  </p>
                )}
              </div>
              <button type="submit" className="vw-button" disabled={creating}>
                {creating ? 'Registering…' : 'Register application'}
              </button>
            </form>
          ) : (
            <p className="vw-note">
              Only owners and maintainers can register or modify applications.
            </p>
          )}

          {myRole === 'OWNER' ? (
            <form className="vw-form vw-side-divider" onSubmit={onGrantMember} noValidate>
              <h3>Add a member</h3>
              {memberBanner ? (
                <div className="vw-banner vw-banner--error" role="alert">
                  <p>{memberBanner}</p>
                </div>
              ) : null}
              <div className="vw-field">
                <label htmlFor="member-username">Username</label>
                <input
                  id="member-username"
                  value={memberUsername}
                  onChange={(event) => setMemberUsername(event.target.value)}
                  required
                />
              </div>
              <div className="vw-field">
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
              <button type="submit" className="vw-button">
                Add member
              </button>
            </form>
          ) : memberBanner ? (
            <div className="vw-banner vw-banner--error" role="alert">
              <p>{memberBanner}</p>
            </div>
          ) : null}
        </InstrumentSurface>
      </div>
      <ConfirmDialog
        open={pendingAppDelete !== null}
        title={
          pendingAppDelete ? `Delete application “${pendingAppDelete.name}”?` : 'Delete application'
        }
        description="Deleting an application disables or removes it when no delivery history prevents deletion. This cannot be undone."
        confirmLabel="Delete application"
        busy={confirmBusy}
        onCancel={() => setPendingAppDelete(null)}
        onConfirm={() => void onConfirmDeleteApplication()}
      />
      <ConfirmDialog
        open={pendingMemberRemove !== null}
        title={
          pendingMemberRemove ? `Remove member @${pendingMemberRemove.username}?` : 'Remove member'
        }
        description="Removed members lose all workspace and console access immediately."
        confirmLabel="Remove member"
        busy={confirmBusy}
        onCancel={() => setPendingMemberRemove(null)}
        onConfirm={() => void onConfirmRemoveMember()}
      />
    </div>
  );
}

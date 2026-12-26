import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ApiClientError,
  createWorkspace,
  deleteWorkspace,
  isSessionExpired,
  listWorkspaces,
  renameWorkspace,
  type WorkspaceDto,
} from '../../lib/api';
import { PageHeader } from '../../components/PageHeader';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { InstrumentHeader } from '../../components/ui/InstrumentHeader';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { LoadingSkeleton } from '../../components/ui/LoadingSkeleton';
import { MonospaceValue } from '../../components/ui/MonospaceValue';
import { notifyWorkspacesChanged } from '../../lib/workspace-events';
import { useSession } from '../session/session-context';

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

type PageState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string; correlationId: string | null }
  | { kind: 'ready'; workspaces: WorkspaceDto[] };

export function WorkspacesPage() {
  const { reportExpired } = useSession();
  const navigate = useNavigate();
  const [pageState, setPageState] = useState<PageState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [createBanner, setCreateBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [renameBusyId, setRenameBusyId] = useState<string | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WorkspaceDto | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    listWorkspaces(controller.signal)
      .then((workspaces) => setPageState({ kind: 'ready', workspaces }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isSessionExpired(error)) {
          reportExpired();
          return;
        }
        setPageState({
          kind: 'error',
          message:
            error instanceof ApiClientError && error.message
              ? error.message
              : 'The workspace list could not be loaded.',
          correlationId: error instanceof ApiClientError ? error.correlationId : null,
        });
      });
    return () => controller.abort();
  }, [attempt, reportExpired]);

  const refresh = useCallback(() => setAttempt((value) => value + 1), []);

  function openWorkspace(id: string) {
    window.localStorage.setItem('vouchwire-workspace', id);
    navigate(`/workspaces/${id}`);
  }

  async function onCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setCreateBanner(null);
    setFieldErrors({});
    try {
      const created = await createWorkspace(name.trim(), slug.trim());
      setName('');
      setSlug('');
      notifyWorkspacesChanged();
      refresh();
      openWorkspace(created.id);
    } catch (error) {
      if (isSessionExpired(error)) {
        reportExpired();
      } else if (error instanceof ApiClientError) {
        const mapped: Record<string, string> = {};
        for (const detail of error.details) {
          if (detail.field) mapped[detail.field] = detail.message;
        }
        if (Object.keys(mapped).length > 0) setFieldErrors(mapped);
        else setCreateBanner(error.message || 'The workspace could not be created.');
      } else {
        setCreateBanner('Vouchwire could not be reached. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function onRename(workspace: WorkspaceDto) {
    const trimmed = editName.trim();
    if (!trimmed) {
      setRenameError('Workspace name is required.');
      return;
    }
    setRenameError(null);
    setRenameBusyId(workspace.id);
    try {
      await renameWorkspace(workspace.id, trimmed);
      setEditingId(null);
      notifyWorkspacesChanged();
      refresh();
    } catch (error) {
      if (isSessionExpired(error)) reportExpired();
      else
        setRenameError(
          error instanceof ApiClientError && error.message
            ? error.message
            : 'The workspace could not be renamed.',
        );
    } finally {
      setRenameBusyId(null);
    }
  }

  async function onConfirmDelete() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteBusy(true);
    setCreateBanner(null);
    try {
      await deleteWorkspace(target.id);
      const selected = window.localStorage.getItem('vouchwire-workspace');
      if (selected === target.id) window.localStorage.removeItem('vouchwire-workspace');
      setDeleteTarget(null);
      notifyWorkspacesChanged();
      refresh();
    } catch (error) {
      if (isSessionExpired(error)) reportExpired();
      else
        setCreateBanner(
          error instanceof ApiClientError && error.message
            ? error.message
            : 'The workspace could not be deleted.',
        );
      setDeleteTarget(null);
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <div className="page page-workspaces">
      <PageHeader
        eyebrow="WORKSPACES"
        title="Workspaces"
        description="Workspaces are isolated tenants: members, applications and events never cross between them."
      />

      {pageState.kind === 'loading' ? (
        <InstrumentSurface tone="plane" density="standard" className="console-skeleton">
          <LoadingSkeleton lines={3} label="Loading workspaces" />
        </InstrumentSurface>
      ) : null}
      {pageState.kind === 'error' ? (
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
      ) : null}

      <div className="console-grid">
        <div className="console-main-stack">
          {pageState.kind === 'ready' && pageState.workspaces.length === 0 ? (
            <InstrumentSurface tone="rail" density="standard" className="vw-empty-state">
              <h2>No workspaces yet</h2>
              <p>Create your first workspace to start registering applications.</p>
            </InstrumentSurface>
          ) : null}
          {pageState.kind === 'ready' && pageState.workspaces.length > 0 ? (
            <InstrumentSurface
              as="section"
              tone="instrument"
              density="spacious"
              ariaLabel="Accessible workspaces"
              className="vw-panel"
            >
              <InstrumentHeader
                eyebrow="TENANT DIRECTORY"
                title="Accessible Workspaces"
                titleAs="h2"
                actions={
                  <span className="meta-pill tabular-nums">
                    {pageState.workspaces.length}{' '}
                    {pageState.workspaces.length === 1 ? 'tenant' : 'tenants'}
                  </span>
                }
              />
              <div className="ledger-column-head ledger-column-head--workspaces" aria-hidden="true">
                <span>Workspace &amp; Creation Timestamp</span>
                <span>Operations</span>
              </div>
              <ul className="vw-ws-list vw-ws-ledger">
                {pageState.workspaces.map((workspace) => (
                  <li key={workspace.id} className="vw-ws-card">
                    <div className="vw-ws-identity">
                      <div className="vw-ws-card-head">
                        <h3>{workspace.name}</h3>
                        <MonospaceValue as="code" tone="faint">
                          {workspace.slug}
                        </MonospaceValue>
                      </div>
                      <p className="vw-ws-meta tabular-nums">
                        Created{' '}
                        <time dateTime={workspace.createdAt}>
                          {new Date(workspace.createdAt).toISOString().replace('.000Z', 'Z')}
                        </time>
                      </p>
                    </div>
                    {editingId === workspace.id ? (
                      <form
                        className="vw-form"
                        noValidate
                        onSubmit={(event) => {
                          event.preventDefault();
                          void onRename(workspace);
                        }}
                      >
                        <div className="vw-inline-form">
                          <label htmlFor={`rename-${workspace.id}`}>New name</label>
                          <input
                            id={`rename-${workspace.id}`}
                            value={editName}
                            onChange={(event) => setEditName(event.target.value)}
                            aria-invalid={renameError ? true : undefined}
                            aria-describedby={
                              renameError ? `rename-error-${workspace.id}` : undefined
                            }
                            required
                          />
                          <button
                            type="submit"
                            className="vw-button"
                            disabled={renameBusyId === workspace.id}
                          >
                            {renameBusyId === workspace.id ? 'Saving…' : 'Save'}
                          </button>
                          <button
                            type="button"
                            className="vw-button vw-button--secondary"
                            disabled={renameBusyId === workspace.id}
                            onClick={() => {
                              setEditingId(null);
                              setRenameError(null);
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                        {renameError ? (
                          <p className="vw-field-error" id={`rename-error-${workspace.id}`}>
                            {renameError}
                          </p>
                        ) : null}
                      </form>
                    ) : (
                      <div className="vw-ws-actions">
                        <button
                          type="button"
                          className="vw-button"
                          onClick={() => openWorkspace(workspace.id)}
                        >
                          Manage
                        </button>
                        <Link
                          className="vw-button vw-button--secondary"
                          to={`/inspector?workspaceId=${workspace.id}`}
                        >
                          Inspector
                        </Link>
                        <button
                          type="button"
                          className="vw-button vw-button--secondary"
                          onClick={() => {
                            setEditingId(workspace.id);
                            setEditName(workspace.name);
                            setRenameError(null);
                          }}
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          className="vw-button vw-button--danger"
                          onClick={() => setDeleteTarget(workspace)}
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </InstrumentSurface>
          ) : null}
        </div>

        <InstrumentSurface
          as="aside"
          tone="rail"
          density="standard"
          className="console-side-form"
          ariaLabel="Create a workspace"
        >
          <h2>Create a workspace</h2>
          {createBanner ? (
            <div className="vw-banner vw-banner--error" role="alert">
              <p>{createBanner}</p>
            </div>
          ) : null}
          <form className="vw-form" onSubmit={onCreate} aria-busy={busy} noValidate>
            <div className="vw-field">
              <label htmlFor="ws-name">Name</label>
              <input
                id="ws-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                aria-invalid={fieldErrors.name ? true : undefined}
                aria-describedby={fieldErrors.name ? 'ws-name-error' : undefined}
                required
              />
              {fieldErrors.name ? (
                <p className="vw-field-error" id="ws-name-error">
                  {fieldErrors.name}
                </p>
              ) : null}
            </div>
            <div className="vw-field">
              <label htmlFor="ws-slug">Slug</label>
              <input
                id="ws-slug"
                value={slug}
                onChange={(event) => setSlug(event.target.value)}
                pattern={SLUG_PATTERN.source}
                aria-invalid={fieldErrors.slug ? true : undefined}
                aria-describedby={fieldErrors.slug ? 'ws-slug-error' : 'ws-slug-help'}
                required
              />
              {fieldErrors.slug ? (
                <p className="vw-field-error" id="ws-slug-error">
                  {fieldErrors.slug}
                </p>
              ) : (
                <p className="vw-field-help" id="ws-slug-help">
                  Lowercase letters, digits and single dashes, e.g. acme-labs.
                </p>
              )}
            </div>
            <button type="submit" className="vw-button" disabled={busy}>
              {busy ? 'Creating…' : 'Create workspace'}
            </button>
          </form>
        </InstrumentSurface>
      </div>
      <ConfirmDialog
        open={deleteTarget !== null}
        title={deleteTarget ? `Delete workspace “${deleteTarget.name}”?` : 'Delete workspace'}
        description="Deleting a workspace removes its tenant shell when no delivery or event history exists. This cannot be undone."
        confirmLabel="Delete workspace"
        busy={deleteBusy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void onConfirmDelete()}
      />
    </div>
  );
}

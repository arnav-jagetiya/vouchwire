import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ApiClientError,
  createWorkspace,
  deleteWorkspace,
  listWorkspaces,
  renameWorkspace,
  type WorkspaceDto,
} from '../../lib/api';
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
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    listWorkspaces(controller.signal)
      .then((workspaces) => setPageState({ kind: 'ready', workspaces }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiClientError && error.status === 401) {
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
    window.localStorage.setItem('nexora-workspace', id);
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
      refresh();
      openWorkspace(created.id);
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        reportExpired();
      } else if (error instanceof ApiClientError) {
        const mapped: Record<string, string> = {};
        for (const detail of error.details) {
          if (detail.field) mapped[detail.field] = detail.message;
        }
        if (Object.keys(mapped).length > 0) setFieldErrors(mapped);
        else setCreateBanner(error.message || 'The workspace could not be created.');
      } else {
        setCreateBanner('NEXORA could not be reached. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function onRename(workspace: WorkspaceDto) {
    setCreateBanner(null);
    try {
      await renameWorkspace(workspace.id, editName.trim());
      setEditingId(null);
      refresh();
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) reportExpired();
      else
        setCreateBanner(
          error instanceof ApiClientError && error.message
            ? error.message
            : 'The workspace could not be renamed.',
        );
    }
  }

  async function onDelete(workspace: WorkspaceDto) {
    if (confirmDeleteId !== workspace.id) {
      setConfirmDeleteId(workspace.id);
      return;
    }
    setConfirmDeleteId(null);
    setCreateBanner(null);
    try {
      await deleteWorkspace(workspace.id);
      const selected = window.localStorage.getItem('nexora-workspace');
      if (selected === workspace.id) window.localStorage.removeItem('nexora-workspace');
      refresh();
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) reportExpired();
      else
        setCreateBanner(
          error instanceof ApiClientError && error.message
            ? error.message
            : 'The workspace could not be deleted.',
        );
    }
  }

  return (
    <>
      <h1 id="page-title">Workspaces</h1>
      <p className="nex-lede">
        Workspaces are isolated tenants: members, applications and events never cross between them.
      </p>

      {pageState.kind === 'loading' ? (
        <p className="nex-note" role="status">
          Loading workspaces…
        </p>
      ) : null}
      {pageState.kind === 'error' ? (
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
      ) : null}
      {pageState.kind === 'ready' && pageState.workspaces.length === 0 ? (
        <div className="nex-empty-state">
          <h2>No workspaces yet</h2>
          <p>Create your first workspace to start registering applications.</p>
        </div>
      ) : null}
      {pageState.kind === 'ready' && pageState.workspaces.length > 0 ? (
        <ul className="nex-ws-list">
          {pageState.workspaces.map((workspace) => (
            <li key={workspace.id} className="nex-ws-card">
              <div className="nex-ws-card-head">
                <h3>{workspace.name}</h3>
                <code>{workspace.slug}</code>
              </div>
              <p className="nex-ws-meta">
                Created {new Date(workspace.createdAt).toLocaleDateString()}
              </p>
              {editingId === workspace.id ? (
                <form
                  className="nex-inline-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void onRename(workspace);
                  }}
                >
                  <label htmlFor={`rename-${workspace.id}`}>New name</label>
                  <input
                    id={`rename-${workspace.id}`}
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    required
                  />
                  <button type="submit" className="nex-button">
                    Save
                  </button>
                  <button
                    type="button"
                    className="nex-button nex-button--secondary"
                    onClick={() => setEditingId(null)}
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <div className="nex-ws-actions">
                  <button
                    type="button"
                    className="nex-button"
                    onClick={() => openWorkspace(workspace.id)}
                  >
                    Manage
                  </button>
                  <button
                    type="button"
                    className="nex-button nex-button--secondary"
                    onClick={() => {
                      setEditingId(workspace.id);
                      setEditName(workspace.name);
                    }}
                  >
                    Rename
                  </button>
                  {confirmDeleteId === workspace.id ? (
                    <span className="nex-confirm">
                      <button
                        type="button"
                        className="nex-button nex-button--danger"
                        onClick={() => void onDelete(workspace)}
                      >
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        className="nex-button nex-button--secondary"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Keep
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="nex-button nex-button--danger"
                      onClick={() => void onDelete(workspace)}
                    >
                      Delete
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="nex-create-card">
        <h3>Create a workspace</h3>
        {createBanner ? (
          <div className="nex-banner nex-banner--error" role="alert">
            <p>{createBanner}</p>
          </div>
        ) : null}
        <form className="nex-form" onSubmit={onCreate} aria-busy={busy} noValidate>
          <div className="nex-field">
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
              <p className="nex-field-error" id="ws-name-error">
                {fieldErrors.name}
              </p>
            ) : null}
          </div>
          <div className="nex-field">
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
              <p className="nex-field-error" id="ws-slug-error">
                {fieldErrors.slug}
              </p>
            ) : (
              <p className="nex-field-help" id="ws-slug-help">
                Lowercase letters, digits and single dashes, e.g. acme-labs.
              </p>
            )}
          </div>
          <button type="submit" className="nex-button" disabled={busy}>
            {busy ? 'Creating…' : 'Create workspace'}
          </button>
        </form>
      </div>

      <p className="nex-note">
        Looking for a specific workspace? <Link to="/workspaces">All workspaces</Link> — or pick one
        from the session bar after opening it.
      </p>
    </>
  );
}

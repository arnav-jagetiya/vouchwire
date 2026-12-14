import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { listWorkspaces, type WorkspaceDto } from '../lib/api';
import { WORKSPACES_CHANGED_EVENT } from '../lib/workspace-events';

export function WorkspaceSwitcher() {
  const [workspaces, setWorkspaces] = useState<WorkspaceDto[] | null>(null);
  const navigate = useNavigate();
  const location = useLocation();

  const loadWorkspaces = useCallback((signal?: AbortSignal) => {
    listWorkspaces(signal)
      .then(setWorkspaces)
      .catch(() => {
        if (!signal?.aborted) setWorkspaces([]);
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadWorkspaces(controller.signal);

    function handleChanged() {
      loadWorkspaces();
    }

    window.addEventListener(WORKSPACES_CHANGED_EVENT, handleChanged);
    return () => {
      controller.abort();
      window.removeEventListener(WORKSPACES_CHANGED_EVENT, handleChanged);
    };
  }, [loadWorkspaces]);

  const queryWorkspaceId = new URLSearchParams(location.search).get('workspaceId') ?? '';
  const activeId = /^\/workspaces\/([^/]+)/.exec(location.pathname)?.[1] ?? queryWorkspaceId;

  return (
    <div className="workspace-switcher">
      <label htmlFor="workspace-switcher" className="nav-section-label">
        Workspace <span>{workspaces?.length ?? '—'}</span>
      </label>
      {workspaces && workspaces.length > 0 ? (
        <select
          id="workspace-switcher"
          value={workspaces.some((workspace) => workspace.id === activeId) ? activeId : ''}
          onChange={(event) => {
            if (event.target.value) {
              navigate(`/workspaces/${event.target.value}`);
            } else {
              navigate('/workspaces');
            }
          }}
        >
          <option value="">All workspaces</option>
          {workspaces.map((workspace) => (
            <option key={workspace.id} value={workspace.id}>
              {workspace.name}
            </option>
          ))}
        </select>
      ) : (
        <p className="nav-section-note">
          {workspaces === null ? 'Fetching workspaces…' : 'Create a workspace to switch'}
        </p>
      )}
    </div>
  );
}

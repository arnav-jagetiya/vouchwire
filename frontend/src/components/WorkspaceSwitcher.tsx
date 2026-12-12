import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { listWorkspaces, type WorkspaceDto } from '../lib/api';

export function WorkspaceSwitcher() {
  const [workspaces, setWorkspaces] = useState<WorkspaceDto[] | null>(null);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const controller = new AbortController();
    listWorkspaces(controller.signal)
      .then(setWorkspaces)
      .catch(() => {
        if (!controller.signal.aborted) setWorkspaces([]);
      });
    return () => controller.abort();
  }, []);

  const activeId = /^\/workspaces\/([^/]+)$/.exec(location.pathname)?.[1] ?? '';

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
            if (event.target.value) navigate(`/workspaces/${event.target.value}`);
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

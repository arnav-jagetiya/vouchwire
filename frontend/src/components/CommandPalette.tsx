import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Command } from 'cmdk';
import { Dialog, Modal } from 'react-aria-components';
import {
  listApplications,
  listWorkspaces,
  type ApplicationDto,
  type WorkspaceDto,
} from '../lib/api';

const pages = [
  { path: '/console', label: 'Console Overview' },
  { path: '/inspector', label: 'Delivery Inspector' },
  { path: '/inspector?status=FAILED', label: 'Failed Deliveries' },
  { path: '/workspaces', label: 'Workspaces' },
  { path: '/playground', label: 'Delivery Playground (Simulated)' },
  { path: '/docs', label: 'Documentation Hub' },
  { path: '/docs/signing', label: 'Docs: Standard Webhooks Signing' },
  { path: '/docs/ssrf-and-egress', label: 'Docs: SSRF & DNS Pinning' },
  { path: '/docs/reliability-and-replay', label: 'Docs: Retry, Leases & Replay Lineage' },
  { path: '/evidence', label: 'Engineering Evidence Centre' },
  { path: '/architecture', label: 'Architecture' },
  { path: '/settings', label: 'Settings' },
];

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const [workspaces, setWorkspaces] = useState<WorkspaceDto[]>([]);
  const [applications, setApplications] = useState<
    Array<{ workspaceId: string; workspaceName: string; app: ApplicationDto }>
  >([]);
  const navigate = useNavigate();
  const restoreFocus = useRef<HTMLElement | null>(null);

  const close = useCallback(() => onOpenChange(false), [onOpenChange]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (open) {
      restoreFocus.current = document.activeElement as HTMLElement | null;
      const controller = new AbortController();
      listWorkspaces(controller.signal)
        .then(async (wsList) => {
          setWorkspaces(wsList);
          const loaded = await Promise.all(
            wsList.slice(0, 6).map(async (ws) => {
              try {
                const apps = await listApplications(ws.id, controller.signal);
                return apps.map((app) => ({
                  workspaceId: ws.id,
                  workspaceName: ws.name,
                  app,
                }));
              } catch {
                return [];
              }
            }),
          );
          if (!controller.signal.aborted) {
            setApplications(loaded.flat());
          }
        })
        .catch(() => undefined);
      return () => controller.abort();
    }
    const target = restoreFocus.current;
    restoreFocus.current = null;
    if (target) requestAnimationFrame(() => target.focus());
    return undefined;
  }, [open]);

  const go = (path: string) => {
    close();
    navigate(path);
  };

  return (
    <Modal
      isOpen={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      className="cmdk-modal"
      isDismissable
    >
      <Dialog aria-label="Command palette" className="cmdk-dialog">
        <Command label="Command palette" className="cmdk">
          <Command.Input
            autoFocus
            className="cmdk-input"
            placeholder="Search pages and workspaces…"
            aria-label="Search pages and workspaces"
          />
          <Command.List className="cmdk-list">
            <Command.Empty className="cmdk-empty">No matching pages or workspaces.</Command.Empty>
            <Command.Group heading="Navigate" className="cmdk-group">
              {pages.map((page) => (
                <Command.Item
                  key={page.path}
                  className="cmdk-item"
                  value={`${page.label} page`}
                  onSelect={() => go(page.path)}
                >
                  <span>{page.label}</span>
                  <kbd className="cmdk-kbd">↵</kbd>
                </Command.Item>
              ))}
            </Command.Group>
            {workspaces.length > 0 ? (
              <Command.Group heading="Workspaces" className="cmdk-group">
                {workspaces.map((workspace) => (
                  <Command.Item
                    key={workspace.id}
                    className="cmdk-item"
                    value={workspace.name}
                    onSelect={() => go(`/workspaces/${workspace.id}`)}
                  >
                    <span>{workspace.name}</span>
                    <span className="cmdk-meta">{workspace.slug}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}
            {applications.length > 0 ? (
              <Command.Group heading="Applications" className="cmdk-group">
                {applications.map(({ workspaceId, workspaceName, app }) => (
                  <Command.Item
                    key={app.id}
                    className="cmdk-item"
                    value={`${app.name} ${app.slug} ${workspaceName}`}
                    onSelect={() => go(`/workspaces/${workspaceId}/applications/${app.id}`)}
                  >
                    <span>{app.name}</span>
                    <span className="cmdk-meta">
                      {workspaceName} / {app.slug}
                    </span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}
          </Command.List>
          <div className="cmdk-footer">
            <span>↵ to open</span>
            <span>esc to close</span>
          </div>
        </Command>
      </Dialog>
    </Modal>
  );
}

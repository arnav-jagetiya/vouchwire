export const WORKSPACES_CHANGED_EVENT = 'vouchwire:workspaces-changed';

export function notifyWorkspacesChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(WORKSPACES_CHANGED_EVENT));
  }
}

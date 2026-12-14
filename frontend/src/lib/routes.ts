export interface RouteBreadcrumb {
  section: string;
  current: string;
}

const staticRoutes: Record<string, RouteBreadcrumb> = {
  '/': { section: 'Workspace', current: 'Overview' },
  '/inspector': { section: 'Operations', current: 'Delivery Inspector' },
  '/workspaces': { section: 'Operations', current: 'Workspaces' },
  '/architecture': { section: 'System', current: 'Architecture' },
  '/settings': { section: 'Account', current: 'Settings' },
};

export function routeBreadcrumb(pathname: string): RouteBreadcrumb {
  const direct = staticRoutes[pathname];
  if (direct) return direct;
  if (/^\/workspaces\/[^/]+\/applications\/[^/]+$/.test(pathname)) {
    return { section: 'Applications', current: 'Console' };
  }
  if (/^\/workspaces\/[^/]+$/.test(pathname)) {
    return { section: 'Workspaces', current: 'Workspace' };
  }
  return { section: 'Vouchwire', current: 'Not found' };
}

const routeTitles: Record<string, string> = {
  '/': 'Overview',
  '/login': 'Sign in',
  '/register': 'Create account',
  '/inspector': 'Delivery Inspector',
  '/workspaces': 'Workspaces',
  '/architecture': 'Architecture',
  '/settings': 'Settings',
};

export function routeTitle(pathname: string): string {
  const direct = routeTitles[pathname];
  if (direct) return direct;
  if (/^\/workspaces\/[^/]+\/applications\/[^/]+$/.test(pathname)) return 'Application Console';
  if (/^\/workspaces\/[^/]+$/.test(pathname)) return 'Workspace';
  return 'Page not found';
}

export interface RouteBreadcrumb {
  section: string;
  current: string;
}

const staticRoutes: Record<string, RouteBreadcrumb> = {
  '/': { section: 'Platform', current: 'Home' },
  '/console': { section: 'Workspace', current: 'Overview' },
  '/overview': { section: 'Workspace', current: 'Overview' },
  '/inspector': { section: 'Operations', current: 'Delivery Inspector' },
  '/workspaces': { section: 'Operations', current: 'Workspaces' },
  '/playground': { section: 'Interactive', current: 'Playground' },
  '/docs': { section: 'Documentation', current: 'Guides' },
  '/evidence': { section: 'Verification', current: 'Evidence Centre' },
  '/architecture': { section: 'System', current: 'Architecture' },
  '/settings': { section: 'Account', current: 'Settings' },
};

export function routeBreadcrumb(pathname: string): RouteBreadcrumb {
  const direct = staticRoutes[pathname];
  if (direct) return direct;
  if (/^\/docs\/[^/]+$/.test(pathname)) {
    return { section: 'Documentation', current: 'Guide' };
  }
  if (/^\/workspaces\/[^/]+\/applications\/[^/]+$/.test(pathname)) {
    return { section: 'Applications', current: 'Console' };
  }
  if (/^\/workspaces\/[^/]+$/.test(pathname)) {
    return { section: 'Workspaces', current: 'Workspace' };
  }
  return { section: 'Vouchwire', current: 'Not found' };
}

const routeTitles: Record<string, string> = {
  '/': 'Webhook Delivery & Event Reliability',
  '/console': 'Overview',
  '/overview': 'Overview',
  '/login': 'Sign in',
  '/register': 'Create account',
  '/inspector': 'Delivery Inspector',
  '/workspaces': 'Workspaces',
  '/playground': 'Delivery Playground',
  '/docs': 'Documentation',
  '/evidence': 'Engineering Evidence Centre',
  '/architecture': 'Architecture',
  '/settings': 'Settings',
};

export function routeTitle(pathname: string): string {
  const direct = routeTitles[pathname];
  if (direct) return direct;
  if (/^\/docs\/[^/]+$/.test(pathname)) return 'Documentation Guide';
  if (/^\/workspaces\/[^/]+\/applications\/[^/]+$/.test(pathname)) return 'Application Console';
  if (/^\/workspaces\/[^/]+$/.test(pathname)) return 'Workspace';
  return 'Page not found';
}

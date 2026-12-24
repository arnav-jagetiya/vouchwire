import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { RequireSession, SessionProvider } from './features/session/SessionContext';
import { useSession } from './features/session/session-context';
import './styles/auth.css';

const LandingPage = lazy(() => import('./features/public/LandingPage'));
const PlaygroundPage = lazy(() => import('./features/playground/PlaygroundPage'));
const DocsPage = lazy(() => import('./features/docs/DocsPage'));
const EvidencePage = lazy(() => import('./features/evidence/EvidencePage'));
const PublicLayout = lazy(() =>
  import('./components/PublicLayout').then((module) => ({ default: module.PublicLayout })),
);
const AppShell = lazy(() =>
  import('./components/AppShell').then((module) => ({ default: module.AppShell })),
);
const OverviewPage = lazy(() => import('./features/overview/OverviewPage'));
const InspectorPage = lazy(() => import('./features/inspector/InspectorPage'));
const ArchitecturePage = lazy(() => import('./features/architecture/ArchitecturePage'));
const NotFoundPage = lazy(() => import('./features/not-found/NotFoundPage'));
const WorkspacesPage = lazy(() =>
  import('./features/workspaces/WorkspacesPage').then((module) => ({
    default: module.WorkspacesPage,
  })),
);
const WorkspacePage = lazy(() =>
  import('./features/workspaces/WorkspacePage').then((module) => ({
    default: module.WorkspacePage,
  })),
);
const ApplicationPage = lazy(() =>
  import('./features/applications/ApplicationPage').then((module) => ({
    default: module.ApplicationPage,
  })),
);
const LoginPage = lazy(() =>
  import('./features/auth/AuthPage').then((module) => ({ default: module.LoginPage })),
);
const RegisterPage = lazy(() =>
  import('./features/auth/AuthPage').then((module) => ({ default: module.RegisterPage })),
);
const SettingsPage = lazy(() =>
  import('./features/settings/SettingsPage').then((module) => ({
    default: module.SettingsPage,
  })),
);

function RouteFallback() {
  return (
    <div className="page route-fallback-page" role="status" aria-label="Loading view">
      <div className="route-fallback">
        <span className="loading-bar" aria-hidden="true" />
        <h1 id="page-title" className="route-fallback-title" tabIndex={-1}>
          Loading workspace<span className="sr-only">Please wait</span>
        </h1>
      </div>
      <div className="panel console-skeleton" aria-hidden="true">
        <div className="skeleton-bar" />
        <div className="skeleton-bar skeleton-bar--lg" />
      </div>
    </div>
  );
}

function RootEntry() {
  const { state } = useSession();
  if (state.kind === 'loading') {
    return <RouteFallback />;
  }
  if (state.kind === 'authenticated') {
    return <Navigate to="/console" replace />;
  }
  return <LandingPage />;
}

function WorkspaceDetailRoute() {
  const { state } = useSession();
  const { workspaceId } = useParams<{ workspaceId: string }>();
  if (state.kind !== 'authenticated') {
    return null;
  }
  return <WorkspacePage key={workspaceId} user={state.user} />;
}

function ApplicationConsoleRoute() {
  const { state } = useSession();
  const { workspaceId, applicationId } = useParams<{
    workspaceId: string;
    applicationId: string;
  }>();
  if (state.kind !== 'authenticated') {
    return null;
  }
  return <ApplicationPage key={`${workspaceId}:${applicationId}`} user={state.user} />;
}

function ProtectedRoutes() {
  const location = useLocation();
  return (
    <RequireSession>
      <Suspense fallback={<RouteFallback />}>
        <AppShell>
          <ErrorBoundary resetKey={location.pathname}>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route path="/console" element={<OverviewPage />} />
                <Route path="/overview" element={<Navigate to="/console" replace />} />
                <Route path="/inspector" element={<InspectorPage />} />
                <Route path="/architecture" element={<ArchitecturePage />} />
                <Route path="/workspaces" element={<WorkspacesPage />} />
                <Route path="/workspaces/:workspaceId" element={<WorkspaceDetailRoute />} />
                <Route
                  path="/workspaces/:workspaceId/applications/:applicationId"
                  element={<ApplicationConsoleRoute />}
                />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </Suspense>
          </ErrorBoundary>
        </AppShell>
      </Suspense>
    </RequireSession>
  );
}

const PROTECTED_PREFIXES = [
  '/console',
  '/overview',
  '/inspector',
  '/architecture',
  '/workspaces',
  '/settings',
];

function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function CatchAllRoute() {
  const { state } = useSession();
  const location = useLocation();
  if (isProtectedPath(location.pathname)) {
    return <ProtectedRoutes />;
  }
  if (state.kind === 'loading') {
    return <RouteFallback />;
  }
  if (state.kind === 'authenticated') {
    return <ProtectedRoutes />;
  }
  return (
    <Suspense fallback={<RouteFallback />}>
      <PublicLayout>
        <NotFoundPage />
      </PublicLayout>
    </Suspense>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <SessionProvider>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<RootEntry />} />
            <Route path="/playground" element={<PlaygroundPage />} />
            <Route path="/docs" element={<DocsPage />} />
            <Route path="/docs/:slug" element={<DocsPage />} />
            <Route path="/evidence" element={<EvidencePage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/*" element={<CatchAllRoute />} />
          </Routes>
        </Suspense>
      </SessionProvider>
    </BrowserRouter>
  );
}

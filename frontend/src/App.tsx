import { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes, useParams } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { ErrorBoundary } from './components/ErrorBoundary';
import { RequireSession, SessionBar, SessionProvider } from './features/session/SessionContext';
import { useSession } from './features/session/session-context';
import './styles/auth.css';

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
        <h1 id="page-title" className="route-fallback-title">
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

export default function App() {
  return (
    <BrowserRouter>
      <SessionProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route
            path="/*"
            element={
              <RequireSession>
                <AppShell sessionBar={<SessionBar />}>
                  <ErrorBoundary>
                    <Suspense fallback={<RouteFallback />}>
                      <Routes>
                        <Route path="/" element={<OverviewPage />} />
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
              </RequireSession>
            }
          />
        </Routes>
      </SessionProvider>
    </BrowserRouter>
  );
}

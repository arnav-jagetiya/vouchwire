import {
  useEffect,
  useRef,
  useState,
  lazy,
  Suspense,
  type PropsWithChildren,
  type ReactNode,
} from 'react';
import { NavLink, Link, useLocation } from 'react-router-dom';
import {
  Boxes,
  ChevronRight,
  Compass,
  FileText,
  FlaskConical,
  Layers,
  Menu,
  Search,
  X,
} from 'lucide-react';
import { ThemeSwitcher } from './ThemeSwitcher';
import { ReadinessBadge } from './ReadinessBadge';
import { RouteAnnouncer } from './RouteAnnouncer';
import { SkipLink } from './SkipLink';
import { AccountMenu } from './AccountMenu';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';
import { VouchwireMark } from './VouchwireMark';
import { routeBreadcrumb } from '../lib/routes';

const CommandPalette = lazy(() =>
  import('./CommandPalette').then((module) => ({ default: module.CommandPalette })),
);

const navigation = [
  { to: '/console', label: 'Overview', icon: Compass, end: true },
  { to: '/inspector', label: 'Delivery Inspector', icon: Boxes, end: false },
  { to: '/workspaces', label: 'Workspaces', icon: Layers, end: false },
  { to: '/playground', label: 'Playground', icon: FlaskConical, end: false },
  { to: '/docs', label: 'Docs', icon: FileText, end: false },
];

/**
 * SignalShell (exported as AppShell and SignalShell) provides the unified horizontal
 * SignalLine masthead on desktop/laptop and an accessible collapsible drawer on tablet/mobile.
 */
export function AppShell({ children, sessionBar }: PropsWithChildren<{ sessionBar?: ReactNode }>) {
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const location = useLocation();

  const breadcrumb = routeBreadcrumb(location.pathname);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && navigationOpen) {
        event.preventDefault();
        setNavigationOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [navigationOpen]);

  return (
    <div className="app-shell">
      <SkipLink />
      <RouteAnnouncer />

      <header className="signal-masthead">
        <div className="signal-masthead-row">
          <div className="signal-masthead-start">
            <button
              ref={menuButtonRef}
              type="button"
              className="icon-button menu-button"
              aria-label={navigationOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={navigationOpen}
              aria-controls="signal-navigation-drawer"
              onClick={() => setNavigationOpen((open) => !open)}
            >
              {navigationOpen ? (
                <X size={20} aria-hidden="true" />
              ) : (
                <Menu size={20} aria-hidden="true" />
              )}
            </button>

            <Link to="/console" className="brand" aria-label="Vouchwire overview">
              <VouchwireMark size={22} className="vw-brand-mark" />
              <span className="brand-word">VOUCHWIRE</span>
            </Link>

            <div className="breadcrumb signal-masthead-crumb">
              <span>{breadcrumb.section}</span>
              <ChevronRight size={14} aria-hidden="true" />
              <strong>{breadcrumb.current}</strong>
            </div>
          </div>

          <div className="topbar-actions">
            <button type="button" className="shell-command" onClick={() => setPaletteOpen(true)}>
              <Search size={15} aria-hidden="true" />
              <span className="shell-command-label">Search</span>
              <kbd aria-hidden="true">⌘K</kbd>
              <span className="sr-only">Open command palette</span>
            </button>
            <ReadinessBadge />
            <ThemeSwitcher />
            <AccountMenu />
          </div>
        </div>

        <div
          id="signal-navigation-drawer"
          className={`signal-nav-panel${navigationOpen ? ' signal-nav-panel--open' : ''}`}
        >
          <div className="signal-drawer-head">
            <span className="micro-label">NAVIGATION</span>
            <button
              type="button"
              className="icon-button"
              aria-label="Close navigation drawer"
              onClick={() => {
                setNavigationOpen(false);
                menuButtonRef.current?.focus();
              }}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          <WorkspaceSwitcher />

          <nav id="primary-navigation" className="primary-nav" aria-label="Primary navigation">
            {navigation.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                onClick={() => setNavigationOpen(false)}
                className={({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`}
              >
                <Icon size={15} strokeWidth={1.8} aria-hidden="true" />
                <span>{label}</span>
                <ChevronRight className="nav-link-arrow" size={14} aria-hidden="true" />
              </NavLink>
            ))}
          </nav>

          <div className="signal-drawer-meta">
            <span className="online-dot" aria-hidden="true" /> Event operations
            <span className="meta-divider">/</span> Vouchwire
          </div>

          {sessionBar ? <div className="signal-session-slot">{sessionBar}</div> : null}
        </div>
      </header>

      {navigationOpen ? (
        <button
          type="button"
          className="navigation-scrim"
          aria-label="Close navigation"
          onClick={() => {
            setNavigationOpen(false);
            menuButtonRef.current?.focus();
          }}
        />
      ) : null}

      <div className="main-column">
        <main id="main-content" tabIndex={-1} className="main-content" aria-labelledby="page-title">
          {children}
        </main>
        <footer className="site-footer">
          <span>© 2026 Vouchwire</span>
          <span>
            Know what happened. Understand what went wrong.{' '}
            <strong>Recover with confidence.</strong>
          </span>
          <span className="footer-index">
            <Link to="/architecture" className="text-link">
              Architecture
            </Link>
            {' · '}
            <Link to="/evidence" className="text-link">
              Engineering Evidence
            </Link>
          </span>
        </footer>
      </div>

      <Suspense fallback={null}>
        <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      </Suspense>
    </div>
  );
}

export const SignalShell = AppShell;

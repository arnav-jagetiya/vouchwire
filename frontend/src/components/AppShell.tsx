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
  ArrowUpRight,
  BookOpen,
  Boxes,
  ChevronRight,
  Compass,
  FileText,
  FlaskConical,
  Layers,
  Menu,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { ThemeSwitcher } from './ThemeSwitcher';
import { ReadinessBadge } from './ReadinessBadge';
import { RouteAnnouncer } from './RouteAnnouncer';
import { SkipLink } from './SkipLink';
import { AccountMenu } from './AccountMenu';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';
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
  { to: '/evidence', label: 'Evidence', icon: ShieldCheck, end: false },
  { to: '/architecture', label: 'Architecture', icon: BookOpen, end: false },
];

export function AppShell({ children, sessionBar }: PropsWithChildren<{ sessionBar?: ReactNode }>) {
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const location = useLocation();

  const breadcrumb = routeBreadcrumb(location.pathname);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && navigationOpen) {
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
      <aside className={`sidebar ${navigationOpen ? 'sidebar-open' : ''}`}>
        <div className="brand-lockup">
          <Link to="/console" className="brand" aria-label="Vouchwire overview">
            <span className="brand-symbol" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            <span className="brand-word">
              vouchwire<span className="brand-dot">®</span>
            </span>
          </Link>
          <span className="brand-caption">EVENT OPERATIONS</span>
        </div>
        <div className="sidebar-rule" />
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
              <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
              <span>{label}</span>
              <ChevronRight className="nav-link-arrow" size={15} aria-hidden="true" />
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="foundation-card">
            <span className="foundation-orbit" aria-hidden="true">
              <span />
            </span>
            <p className="micro-label">AURORA INSTRUMENT</p>
            <p>
              Make the invisible
              <br />
              inspectable.
            </p>
            <Link to="/architecture" className="text-link">
              Explore the system <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
            <Link to="/evidence" className="text-link">
              Evidence centre <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          </div>
          <div className="sidebar-meta">
            <span className="online-dot" aria-hidden="true" /> Event operations{' '}
            <span className="meta-divider">/</span> v0.1.0
          </div>
        </div>
      </aside>
      {navigationOpen ? (
        <button
          className="navigation-scrim"
          aria-label="Close navigation"
          onClick={() => {
            setNavigationOpen(false);
            menuButtonRef.current?.focus();
          }}
        />
      ) : null}
      <div className="main-column">
        <header className="topbar">
          <button
            ref={menuButtonRef}
            className="icon-button menu-button"
            aria-label={navigationOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={navigationOpen}
            aria-controls="primary-navigation"
            onClick={() => setNavigationOpen((open) => !open)}
          >
            {navigationOpen ? (
              <X size={20} aria-hidden="true" />
            ) : (
              <Menu size={20} aria-hidden="true" />
            )}
          </button>
          <div className="breadcrumb">
            <span>{breadcrumb.section}</span>
            <ChevronRight size={14} aria-hidden="true" />
            <strong>{breadcrumb.current}</strong>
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
          <div className="session-bar-slot">{sessionBar}</div>
        </header>
        <main id="main-content" tabIndex={-1} className="main-content" aria-labelledby="page-title">
          {children}
        </main>
        <footer className="site-footer">
          <span>© 2026 Vouchwire</span>
          <span>
            Know what happened. Understand what went wrong.{' '}
            <strong>Recover with confidence.</strong>
          </span>
          <span className="footer-index">AURORA INSTRUMENT / 001</span>
        </footer>
      </div>
      <Suspense fallback={null}>
        <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      </Suspense>
    </div>
  );
}

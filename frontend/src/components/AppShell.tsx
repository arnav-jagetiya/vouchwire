import { useEffect, useRef, useState } from 'react';
import { NavLink, Link, useLocation } from 'react-router-dom';
import { ArrowUpRight, BookOpen, Boxes, ChevronRight, Compass, Menu, X } from 'lucide-react';
import type { PropsWithChildren } from 'react';
import { ThemeSwitcher } from './ThemeSwitcher';
import { ReadinessBadge } from './ReadinessBadge';
import { RouteAnnouncer } from './RouteAnnouncer';

const navigation = [
  { to: '/', label: 'Overview', icon: Compass, end: true },
  { to: '/inspector', label: 'Delivery Inspector', icon: Boxes, end: false },
  { to: '/architecture', label: 'Architecture', icon: BookOpen, end: false },
];

export function AppShell({ children }: PropsWithChildren) {
  const [navigationOpen, setNavigationOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const location = useLocation();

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
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <RouteAnnouncer />
      <aside className={`sidebar ${navigationOpen ? 'sidebar-open' : ''}`}>
        <div className="brand-lockup">
          <Link to="/" className="brand" aria-label="NEXORA overview">
            <span className="brand-symbol" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            <span className="brand-word">
              nexora<span className="brand-dot">®</span>
            </span>
          </Link>
          <span className="brand-caption">EVENT OPERATIONS</span>
        </div>
        <div className="sidebar-rule" />
        <p className="nav-section-label">
          Workspace <span>01</span>
        </p>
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
            <p className="micro-label">FOUNDATION 01</p>
            <p>
              Make the invisible
              <br />
              inspectable.
            </p>
            <Link to="/architecture" className="text-link">
              Explore the system <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          </div>
          <div className="sidebar-meta">
            <span className="online-dot" /> Local development{' '}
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
            <span>Workspace</span>
            <ChevronRight size={14} aria-hidden="true" />
            <strong>
              {location.pathname === '/'
                ? 'Overview'
                : location.pathname === '/inspector'
                  ? 'Delivery Inspector'
                  : 'Architecture'}
            </strong>
          </div>
          <div className="topbar-actions">
            <ReadinessBadge />
            <ThemeSwitcher />
          </div>
        </header>
        <main id="main-content" className="main-content" aria-labelledby="page-title">
          {children}
        </main>
        <footer className="site-footer">
          <span>© 2026 NEXORA</span>
          <span>
            Know what happened. Understand what went wrong.{' '}
            <strong>Recover with confidence.</strong>
          </span>
          <span className="footer-index">SPECTRAL FUSION / 001</span>
        </footer>
      </div>
    </div>
  );
}

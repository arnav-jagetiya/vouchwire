import { useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { ArrowRight, Menu, X } from 'lucide-react';
import { ThemeSwitcher } from './ThemeSwitcher';
import { RouteAnnouncer } from './RouteAnnouncer';
import { SkipLink } from './SkipLink';
import { useSession } from '../features/session/session-context';
import '../styles/public.css';

/**
 * Shared chrome for anonymous public pages (/, /playground, /docs) so visitors can explore
 * Vouchwire guides and client-side simulation without touching authenticated console endpoints.
 */
export function PublicLayout({ children }: PropsWithChildren) {
  const { state } = useSession();
  const signedIn = state.kind === 'authenticated';
  const location = useLocation();
  const [openedForPath, setOpenedForPath] = useState<string | null>(null);
  const menuOpen = openedForPath === location.pathname;
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const closeMenu = () => setOpenedForPath(null);

  useEffect(() => {
    if (!menuOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpenedForPath(null);
        menuButtonRef.current?.focus();
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (headerRef.current && !headerRef.current.contains(event.target as Node)) {
        setOpenedForPath(null);
      }
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [menuOpen]);

  return (
    <div className="public-shell">
      <SkipLink />
      <RouteAnnouncer />
      <header ref={headerRef} className="public-header">
        <div className="public-header-inner">
          <div className="public-header-top">
            <Link to="/" onClick={closeMenu} className="public-brand" aria-label="Vouchwire home">
              <span className="brand-symbol" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              <span className="brand-word">
                vouchwire<span className="brand-dot">®</span>
              </span>
            </Link>

            <button
              ref={menuButtonRef}
              type="button"
              className="vw-button vw-button--ghost vw-button--sm public-mobile-toggle"
              aria-expanded={menuOpen}
              aria-controls="public-header-menu"
              aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              onClick={() =>
                setOpenedForPath((prev) => (prev === location.pathname ? null : location.pathname))
              }
            >
              {menuOpen ? (
                <X size={16} aria-hidden="true" />
              ) : (
                <Menu size={16} aria-hidden="true" />
              )}
              <span>{menuOpen ? 'Close' : 'Menu'}</span>
            </button>
          </div>

          <div
            id="public-header-menu"
            className={`public-header-collapse${menuOpen ? ' public-header-collapse--open' : ''}`}
          >
            <nav className="public-nav" aria-label="Public navigation">
              <NavLink
                to="/"
                end
                onClick={closeMenu}
                className={({ isActive }) =>
                  `public-nav-link${isActive ? ' public-nav-link--active' : ''}`
                }
              >
                Overview
              </NavLink>
              <NavLink
                to="/playground"
                onClick={closeMenu}
                className={({ isActive }) =>
                  `public-nav-link${isActive ? ' public-nav-link--active' : ''}`
                }
              >
                Playground
              </NavLink>
              <NavLink
                to="/docs"
                onClick={closeMenu}
                className={({ isActive }) =>
                  `public-nav-link${isActive ? ' public-nav-link--active' : ''}`
                }
              >
                Docs
              </NavLink>
              <NavLink
                to="/evidence"
                onClick={closeMenu}
                className={({ isActive }) =>
                  `public-nav-link${isActive ? ' public-nav-link--active' : ''}`
                }
              >
                Evidence
              </NavLink>
            </nav>

            <div className="public-header-actions">
              <ThemeSwitcher />
              {signedIn ? (
                <Link to="/console" onClick={closeMenu} className="vw-button">
                  Open Console <ArrowRight size={15} aria-hidden="true" />
                </Link>
              ) : (
                <div className="public-account-actions">
                  <Link to="/login" onClick={closeMenu} className="vw-button vw-button--ghost">
                    Sign in
                  </Link>
                  <Link to="/register" onClick={closeMenu} className="vw-button">
                    Create account
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="public-main" aria-labelledby="page-title">
        {children}
      </main>

      <footer className="public-footer">
        <div className="public-footer-inner">
          <span>Vouchwire · Webhook Delivery &amp; Event Reliability</span>
          <span>Every event accounted for. Every delivery understood.</span>
          <div className="public-nav">
            <Link to="/docs/signing" className="text-link">
              Signing spec
            </Link>
            <Link to="/docs/ssrf-and-egress" className="text-link">
              SSRF model
            </Link>
            <Link to="/playground" className="text-link">
              Simulator
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

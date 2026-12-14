import type { PropsWithChildren } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { ThemeSwitcher } from './ThemeSwitcher';
import { RouteAnnouncer } from './RouteAnnouncer';
import { useSession } from '../features/session/session-context';
import '../styles/public.css';

/**
 * Shared chrome for anonymous public pages (/, /playground, /docs) so visitors can explore
 * Vouchwire guides and client-side simulation without touching authenticated console endpoints.
 */
export function PublicLayout({ children }: PropsWithChildren) {
  const { state } = useSession();
  const signedIn = state.kind === 'authenticated';

  return (
    <div className="public-shell">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <RouteAnnouncer />
      <header className="public-header">
        <div className="public-header-inner">
          <Link to="/" className="public-brand" aria-label="Vouchwire home">
            <span className="brand-symbol" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            <span className="brand-word">
              vouchwire<span className="brand-dot">®</span>
            </span>
          </Link>

          <nav className="public-nav" aria-label="Public navigation">
            <NavLink
              to="/"
              end
              className={({ isActive }) =>
                `public-nav-link${isActive ? ' public-nav-link--active' : ''}`
              }
            >
              Overview
            </NavLink>
            <NavLink
              to="/playground"
              className={({ isActive }) =>
                `public-nav-link${isActive ? ' public-nav-link--active' : ''}`
              }
            >
              Playground
            </NavLink>
            <NavLink
              to="/docs"
              className={({ isActive }) =>
                `public-nav-link${isActive ? ' public-nav-link--active' : ''}`
              }
            >
              Docs
            </NavLink>
          </nav>

          <div className="public-header-actions">
            <ThemeSwitcher />
            {signedIn ? (
              <Link to="/console" className="vw-button">
                Open Console <ArrowRight size={15} aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link to="/login" className="vw-button vw-button--ghost">
                  Sign in
                </Link>
                <Link to="/register" className="vw-button">
                  Create account
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main id="main-content" className="public-main" aria-labelledby="page-title">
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

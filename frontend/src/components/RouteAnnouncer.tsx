import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

import { routeTitle } from '../lib/routes';

export function RouteAnnouncer() {
  const location = useLocation();
  const announcementRef = useRef<HTMLParagraphElement>(null);
  const previousPathRef = useRef<string | null>(null);

  useEffect(() => {
    const name = routeTitle(location.pathname);
    document.title = `${name} · Vouchwire`;
    if (announcementRef.current) announcementRef.current.textContent = `${name} loaded`;
    const isRouteTransition =
      previousPathRef.current !== null && previousPathRef.current !== location.pathname;
    previousPathRef.current = location.pathname;
    if (!isRouteTransition) {
      return undefined;
    }
    const rafId = window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body && !active.matches('a, button, [role="link"]')) {
        return;
      }
      const target =
        document.getElementById('page-title') ?? document.querySelector<HTMLElement>('main h1');
      target?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [location.pathname, location.search]);

  return (
    <p
      ref={announcementRef}
      className="sr-only"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    />
  );
}

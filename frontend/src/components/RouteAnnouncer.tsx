import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

import { routeTitle } from '../lib/routes';

export function RouteAnnouncer() {
  const location = useLocation();
  const announcementRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const name = routeTitle(location.pathname);
    document.title = `${name} · Vouchwire`;
    if (announcementRef.current) announcementRef.current.textContent = `${name} loaded`;
    document.getElementById('page-title')?.focus({ preventScroll: true });
  }, [location.pathname]);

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

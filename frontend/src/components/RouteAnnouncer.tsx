import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

const routeNames: Record<string, string> = {
  '/': 'Overview',
  '/inspector': 'Delivery Inspector',
  '/architecture': 'Architecture',
};

export function RouteAnnouncer() {
  const location = useLocation();
  const announcementRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const name = routeNames[location.pathname] ?? 'Page not found';
    document.title = `${name} · NEXORA`;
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

import type { MouseEvent } from 'react';

export interface SkipLinkProps {
  targetId?: string;
}

/**
 * Keyboard-first skip link that reveals on :focus-visible, scrolls the target landmark into view,
 * and programmatically focuses it (when focusable via tabIndex={-1}) without altering route hash.
 */
export function SkipLink({ targetId = 'main-content' }: SkipLinkProps) {
  function handleActivate(event: MouseEvent<HTMLAnchorElement>) {
    const target = document.getElementById(targetId);
    if (!target) {
      return;
    }
    event.preventDefault();
    target.scrollIntoView?.({ block: 'start' });
    target.focus();
  }

  return (
    <a className="skip-link" href={`#${targetId}`} onClick={handleActivate}>
      Skip to main content
    </a>
  );
}

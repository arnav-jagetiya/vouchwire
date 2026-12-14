import type { ReactNode } from 'react';

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export interface StatusBadgeProps {
  tone: StatusTone;
  children: ReactNode;
  pulse?: boolean;
  className?: string;
}

/** Token-driven status pill backed by high-contrast Aurora Instrument surface tints. */
export function StatusBadge({ tone, children, pulse = false, className }: StatusBadgeProps) {
  return (
    <span className={`status-pill status-pill--${tone}${className ? ` ${className}` : ''}`}>
      <span className={`status-dot${pulse ? ' status-dot--pulse' : ''}`} aria-hidden="true" />
      <span>{children}</span>
    </span>
  );
}

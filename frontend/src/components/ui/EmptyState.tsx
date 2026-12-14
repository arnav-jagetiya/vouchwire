import type { ReactNode } from 'react';

export interface EmptyStateProps {
  title: string;
  description: string;
  action?: ReactNode;
}

/** Constructive empty-state card explaining what populates the view and the next step. */
export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <section className="ui-empty-state" aria-label={title}>
      <h3>{title}</h3>
      <p className="page-subtitle">{description}</p>
      {action ? <div>{action}</div> : null}
    </section>
  );
}

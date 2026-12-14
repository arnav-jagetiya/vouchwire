import type { ReactNode } from 'react';

interface PageHeaderProps {
  eyebrow: string;
  title: string;
  description: string;
  actions?: ReactNode;
  marker?: string;
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  marker = '01',
}: PageHeaderProps) {
  return (
    <header className="page-header">
      <div className="page-header-copy">
        <p className="eyebrow">
          <span className="eyebrow-line" />
          {eyebrow}
        </p>
        <h1 id="page-title" tabIndex={-1}>
          {title}
          <span className="title-period" aria-hidden="true">
            .
          </span>
        </h1>
        <p className="page-description">{description}</p>
        {actions ? <div className="page-actions">{actions}</div> : null}
      </div>
      <span className="page-marker" aria-hidden="true">
        {marker}
      </span>
    </header>
  );
}

import type { ReactNode } from 'react';
import { TechnicalLabel } from './TechnicalLabel';

export interface InstrumentHeaderProps {
  eyebrow?: string;
  title: string;
  titleAs?: 'h1' | 'h2' | 'h3';
  titleId?: string;
  editorial?: boolean;
  description?: string;
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export function InstrumentHeader({
  eyebrow,
  title,
  titleAs = 'h2',
  titleId,
  editorial = false,
  description,
  meta,
  actions,
  className,
}: InstrumentHeaderProps) {
  const titleClasses = [
    'vw-inst-header-title',
    editorial ? 'vw-inst-header-title--editorial' : undefined,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={['vw-inst-header', className].filter(Boolean).join(' ')}>
      <div className="vw-inst-header-copy">
        {eyebrow ? <TechnicalLabel tone="signal">{eyebrow}</TechnicalLabel> : null}
        {titleAs === 'h1' ? (
          <h1 id={titleId} className={titleClasses}>
            {title}
          </h1>
        ) : titleAs === 'h3' ? (
          <h3 id={titleId} className={titleClasses}>
            {title}
          </h3>
        ) : (
          <h2 id={titleId} className={titleClasses}>
            {title}
          </h2>
        )}
        {description ? <p className="vw-inst-header-desc">{description}</p> : null}
        {meta ? <div className="vw-inst-header-meta">{meta}</div> : null}
      </div>
      {actions ? <div className="vw-inst-header-actions">{actions}</div> : null}
    </div>
  );
}

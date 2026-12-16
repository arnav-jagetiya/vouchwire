import type { ReactNode } from 'react';

export type TechnicalLabelTone = 'faint' | 'secondary' | 'signal';

export interface TechnicalLabelProps {
  children: ReactNode;
  as?: 'span' | 'label' | 'dt' | 'div';
  htmlFor?: string;
  tone?: TechnicalLabelTone;
  className?: string;
}

const TONE_CLASS: Record<TechnicalLabelTone, string> = {
  faint: 'vw-tech-label--faint',
  secondary: 'vw-tech-label--secondary',
  signal: 'vw-tech-label--signal',
};

export function TechnicalLabel({
  children,
  as = 'span',
  htmlFor,
  tone = 'faint',
  className,
}: TechnicalLabelProps) {
  const classes = ['vw-tech-label', TONE_CLASS[tone], className].filter(Boolean).join(' ');

  if (as === 'label') {
    return (
      <label htmlFor={htmlFor} className={classes}>
        {children}
      </label>
    );
  }
  if (as === 'dt') {
    return <dt className={classes}>{children}</dt>;
  }
  if (as === 'div') {
    return <div className={classes}>{children}</div>;
  }
  return <span className={classes}>{children}</span>;
}

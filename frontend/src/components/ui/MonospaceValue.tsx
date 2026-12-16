import type { ReactNode } from 'react';

export type MonospaceValueTone = 'primary' | 'secondary' | 'faint' | 'signal';

export interface MonospaceValueProps {
  children: ReactNode;
  as?: 'code' | 'span' | 'time' | 'dd' | 'div';
  dateTime?: string;
  title?: string;
  tabular?: boolean;
  truncate?: boolean;
  tone?: MonospaceValueTone;
  className?: string;
}

const TONE_CLASS: Record<MonospaceValueTone, string> = {
  primary: 'vw-mono-value--primary',
  secondary: 'vw-mono-value--secondary',
  faint: 'vw-mono-value--faint',
  signal: 'vw-mono-value--signal',
};

export function MonospaceValue({
  children,
  as = 'code',
  dateTime,
  title,
  tabular = true,
  truncate = false,
  tone = 'primary',
  className,
}: MonospaceValueProps) {
  const classes = [
    'vw-mono-value',
    tabular ? 'vw-mono-value--tabular' : undefined,
    truncate ? 'vw-mono-value--truncate' : undefined,
    TONE_CLASS[tone],
    className,
  ]
    .filter(Boolean)
    .join(' ');

  if (as === 'time') {
    return (
      <time dateTime={dateTime} title={title} className={classes}>
        {children}
      </time>
    );
  }
  if (as === 'span') {
    return (
      <span title={title} className={classes}>
        {children}
      </span>
    );
  }
  if (as === 'dd') {
    return (
      <dd title={title} className={classes}>
        {children}
      </dd>
    );
  }
  if (as === 'div') {
    return (
      <div title={title} className={classes}>
        {children}
      </div>
    );
  }
  return (
    <code title={title} className={classes}>
      {children}
    </code>
  );
}

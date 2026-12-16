import type { ReactNode } from 'react';

export type InstrumentSurfaceTone = 'instrument' | 'ledger' | 'inset' | 'plane' | 'rail';
export type InstrumentSurfaceDensity = 'compact' | 'standard' | 'spacious';

export interface InstrumentSurfaceProps {
  children: ReactNode;
  as?: 'section' | 'div' | 'article' | 'aside';
  tone?: InstrumentSurfaceTone;
  density?: InstrumentSurfaceDensity;
  /** Framed 4-sided container (default true for instrument/ledger/inset, false for plane/rail). */
  framed?: boolean;
  accentEdge?: boolean;
  interactive?: boolean;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  className?: string;
}

const TONE_CLASS: Record<InstrumentSurfaceTone, string> = {
  instrument: 'vw-surface--instrument',
  ledger: 'vw-surface--ledger',
  inset: 'vw-surface--inset',
  plane: 'vw-surface--plane',
  rail: 'vw-surface--rail',
};

const DENSITY_CLASS: Record<InstrumentSurfaceDensity, string> = {
  compact: 'vw-surface--compact',
  standard: 'vw-surface--standard',
  spacious: 'vw-surface--spacious',
};

export function InstrumentSurface({
  children,
  as = 'section',
  tone = 'instrument',
  density = 'standard',
  framed,
  accentEdge = false,
  interactive = false,
  ariaLabel,
  ariaLabelledBy,
  className,
}: InstrumentSurfaceProps) {
  const isFramed = framed ?? (tone !== 'plane' && tone !== 'rail');
  const classes = [
    'vw-surface',
    TONE_CLASS[tone],
    DENSITY_CLASS[density],
    !isFramed ? 'vw-surface--unframed' : undefined,
    accentEdge ? 'vw-surface--accent-edge' : undefined,
    interactive ? 'vw-surface--interactive' : undefined,
    className,
  ]
    .filter(Boolean)
    .join(' ');

  if (as === 'div') {
    return (
      <div aria-label={ariaLabel} aria-labelledby={ariaLabelledBy} className={classes}>
        {children}
      </div>
    );
  }
  if (as === 'article') {
    return (
      <article aria-label={ariaLabel} aria-labelledby={ariaLabelledBy} className={classes}>
        {children}
      </article>
    );
  }
  if (as === 'aside') {
    return (
      <aside aria-label={ariaLabel} aria-labelledby={ariaLabelledBy} className={classes}>
        {children}
      </aside>
    );
  }
  return (
    <section aria-label={ariaLabel} aria-labelledby={ariaLabelledBy} className={classes}>
      {children}
    </section>
  );
}

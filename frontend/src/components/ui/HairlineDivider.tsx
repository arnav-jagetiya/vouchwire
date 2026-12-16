export interface HairlineDividerProps {
  orientation?: 'horizontal' | 'vertical';
  label?: string;
  decorative?: boolean;
  className?: string;
}

export function HairlineDivider({
  orientation = 'horizontal',
  label,
  decorative = !label,
  className,
}: HairlineDividerProps) {
  if (orientation === 'vertical') {
    return (
      <span
        role={decorative ? undefined : 'separator'}
        aria-orientation={decorative ? undefined : 'vertical'}
        aria-hidden={decorative ? 'true' : undefined}
        className={['vw-divider', 'vw-divider--vertical', className].filter(Boolean).join(' ')}
      />
    );
  }

  if (label) {
    return (
      <div
        role="separator"
        aria-label={label}
        className={['vw-divider', 'vw-divider--labeled', className].filter(Boolean).join(' ')}
      >
        <span className="vw-divider-rule" aria-hidden="true" />
        <span className="vw-divider-label">{label}</span>
        <span className="vw-divider-rule" aria-hidden="true" />
      </div>
    );
  }

  return (
    <hr
      aria-hidden={decorative ? 'true' : undefined}
      className={['vw-divider', 'vw-divider--horizontal', className].filter(Boolean).join(' ')}
    />
  );
}

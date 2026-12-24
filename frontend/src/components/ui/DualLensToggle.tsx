import { useRef, type KeyboardEvent } from 'react';
import { runViewTransition } from '../../lib/motion';

export type LensMode = 'human' | 'machine';

export interface DualLensToggleProps {
  value: LensMode;
  onChange: (mode: LensMode) => void;
  humanLabel?: string;
  machineLabel?: string;
  label?: string;
  size?: 'sm' | 'md';
  animateTransition?: boolean;
  className?: string;
}

/**
 * Accessible two-way explanation toggle switching cleanly between plain-language
 * operational cause ("Human Lens") and wire/SQL/worker invariants ("Machine Spec").
 */
export function DualLensToggle({
  value,
  onChange,
  humanLabel = 'Human Lens',
  machineLabel = 'Machine Spec',
  label = 'Explanation detail lens',
  size = 'md',
  animateTransition = true,
  className,
}: DualLensToggleProps) {
  const humanRef = useRef<HTMLButtonElement>(null);
  const machineRef = useRef<HTMLButtonElement>(null);

  const selectMode = (nextMode: LensMode) => {
    if (nextMode === value) return;
    if (animateTransition) {
      void runViewTransition(() => onChange(nextMode));
    } else {
      onChange(nextMode);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, current: LensMode) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const targetMode: LensMode = current === 'human' ? 'machine' : 'human';
      const targetButton = targetMode === 'human' ? humanRef.current : machineRef.current;
      targetButton?.focus();
      selectMode(targetMode);
    } else if (event.key === 'Home') {
      event.preventDefault();
      humanRef.current?.focus();
      selectMode('human');
    } else if (event.key === 'End') {
      event.preventDefault();
      machineRef.current?.focus();
      selectMode('machine');
    }
  };

  const classes = ['vw-lens-toggle', size === 'sm' ? 'vw-lens-toggle--sm' : undefined, className]
    .filter(Boolean)
    .join(' ');

  return (
    <div role="group" aria-label={label} className={classes}>
      <button
        ref={humanRef}
        type="button"
        className={`vw-lens-option${value === 'human' ? ' vw-lens-option--active' : ''}`}
        aria-pressed={value === 'human'}
        onClick={() => selectMode('human')}
        onKeyDown={(event) => handleKeyDown(event, 'human')}
      >
        <span className="vw-lens-indicator" aria-hidden="true" />
        <span>{humanLabel}</span>
      </button>
      <button
        ref={machineRef}
        type="button"
        className={`vw-lens-option${value === 'machine' ? ' vw-lens-option--active' : ''}`}
        aria-pressed={value === 'machine'}
        onClick={() => selectMode('machine')}
        onKeyDown={(event) => handleKeyDown(event, 'machine')}
      >
        <span className="vw-lens-indicator" aria-hidden="true" />
        <span>{machineLabel}</span>
      </button>
    </div>
  );
}

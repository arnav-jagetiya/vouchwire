import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';

export interface ContextualActionDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  eyebrow?: string;
  description?: string;
  /** Accessible label for the inline top-anchored mobile collapse bar */
  mobileTriggerLabel?: string;
  /** Optional explicit trigger ref to receive focus when closed */
  returnFocusRef?: RefObject<HTMLElement | null>;
  className?: string;
  children: ReactNode;
}

/**
 * Responsive SignalLine contextual workspace action panel:
 * - Desktop / Laptop (>= 901px): non-obscuring right-hand contextual drawer.
 * - Tablet / Mobile (<= 900px): inline, top-anchored collapsible disclosure above operational strips
 *   so forms remain keyboard-accessible and avoid virtual keyboard occlusion.
 */
export function ContextualActionDrawer({
  open,
  onOpenChange,
  title,
  eyebrow = 'CONTEXTUAL ACTION',
  description,
  mobileTriggerLabel,
  returnFocusRef,
  className = '',
  children,
}: ContextualActionDrawerProps) {
  const titleId = useId();
  const bodyId = useId();
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const mobileToggleRef = useRef<HTMLButtonElement>(null);
  const openerElementRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(open);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      if (document.activeElement instanceof HTMLElement) {
        openerElementRef.current = document.activeElement;
      }
      closeButtonRef.current?.focus({ preventScroll: true });
    } else if (!open && wasOpenRef.current) {
      const target = returnFocusRef?.current ?? openerElementRef.current ?? mobileToggleRef.current;
      target?.focus();
    }
    wasOpenRef.current = open;
  }, [open, returnFocusRef]);

  useEffect(() => {
    if (!open) return undefined;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onOpenChange(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, onOpenChange]);

  const inlineLabel = mobileTriggerLabel ?? title;

  return (
    <div className={`vw-action-drawer-host${open ? ' vw-action-drawer-host--open' : ''}`}>
      <div className="vw-action-mobile-bar">
        <button
          ref={mobileToggleRef}
          type="button"
          className="vw-action-mobile-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => onOpenChange(!open)}
        >
          <span>{inlineLabel}</span>
          {open ? (
            <ChevronUp size={16} aria-hidden="true" />
          ) : (
            <ChevronDown size={16} aria-hidden="true" />
          )}
        </button>
      </div>

      {open ? (
        <aside
          id={bodyId}
          role="region"
          aria-labelledby={titleId}
          className={`vw-action-drawer${className ? ` ${className}` : ''}`}
        >
          <div className="vw-action-drawer-head">
            <div className="vw-action-drawer-titles">
              {eyebrow ? <span className="micro-label">{eyebrow}</span> : null}
              <h2 id={titleId} className="vw-action-drawer-title">
                {title}
              </h2>
              {description ? <p className="vw-action-drawer-desc">{description}</p> : null}
            </div>
            <button
              ref={closeButtonRef}
              type="button"
              className="icon-button vw-action-drawer-close"
              aria-label={`Close ${title}`}
              onClick={() => onOpenChange(false)}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <div className="vw-action-drawer-body">{children}</div>
        </aside>
      ) : null}
    </div>
  );
}

/**
 * Signal Loom motion foundation: CSS/WAAPI & View Transitions utilities aligned with `--ease-instrument`
 * and `--duration-{micro,state,choreo}` tokens. Always honors `prefers-reduced-motion`, handles
 * concurrent interruptions safely, and preserves keyboard focus across DOM state updates.
 */

export const EASE_INSTRUMENT = 'cubic-bezier(0.16, 1, 0.3, 1)';

export const MOTION_DURATION_MS = {
  micro: 120,
  state: 220,
  choreo: 300,
} as const;

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

const activeDocumentTransitions = new WeakMap<object, { skipTransition?: () => void }>();
const activeElementAnimations = new WeakMap<Element, Animation>();

function getReducedMotionQuery(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return null;
  }
  return window.matchMedia(REDUCED_MOTION_QUERY);
}

/** Returns true when the user agent requests reduced motion or matchMedia is unavailable. */
export function prefersReducedMotion(): boolean {
  return getReducedMotionQuery()?.matches ?? false;
}

export interface ViewTransitionLike {
  finished: Promise<void>;
  ready?: Promise<void>;
  updateCallbackDone?: Promise<void>;
  skipTransition?: () => void;
}

export interface ViewTransitionDocument {
  startViewTransition?: (updateCallback: () => void | Promise<void>) => ViewTransitionLike;
}

function subscribeReducedMotionChange(onReduce: () => void): () => void {
  const mq = getReducedMotionQuery();
  if (!mq || typeof mq.addEventListener !== 'function') {
    return () => undefined;
  }
  const handler = (event: MediaQueryListEvent) => {
    if (event.matches) {
      onReduce();
    }
  };
  mq.addEventListener('change', handler);
  return () => {
    mq.removeEventListener?.('change', handler);
  };
}

/**
 * Executes a state update inside a native View Transition when supported and motion is permitted,
 * interrupting any prior active transition on the same document, skipping cleanly if reduced motion
 * is enabled mid-flight, falling back if `startViewTransition` is unsupported or throws prior to
 * invoking `update`, and preserving focus if it drops to `body` or `null` while the prior element
 * stays connected.
 */
export async function runViewTransition(
  update: () => void | Promise<void>,
  doc: Document & ViewTransitionDocument = document,
): Promise<void> {
  const previouslyFocused =
    typeof doc !== 'undefined' && doc.activeElement instanceof HTMLElement
      ? doc.activeElement
      : null;

  const restoreFocusIfLost = () => {
    if (
      previouslyFocused &&
      previouslyFocused.isConnected &&
      typeof doc !== 'undefined' &&
      previouslyFocused !== doc.activeElement &&
      (doc.activeElement === doc.body || doc.activeElement === null)
    ) {
      previouslyFocused.focus({ preventScroll: true });
    }
  };

  if (prefersReducedMotion() || typeof doc?.startViewTransition !== 'function') {
    await update();
    restoreFocusIfLost();
    return;
  }

  // Interrupt any older active transition cleanly before beginning a new transition.
  activeDocumentTransitions.get(doc)?.skipTransition?.();

  let updateInvoked = false;
  let transition: ViewTransitionLike | undefined;
  let unsubscribeMotion: () => void = () => undefined;

  try {
    transition = doc.startViewTransition(() => {
      updateInvoked = true;
      return update();
    });
    activeDocumentTransitions.set(doc, transition);
    unsubscribeMotion = subscribeReducedMotionChange(() => {
      transition?.skipTransition?.();
    });
    await transition.finished;
  } catch {
    if (!updateInvoked) {
      await update();
    }
  } finally {
    unsubscribeMotion();
    if (transition && activeDocumentTransitions.get(doc) === transition) {
      activeDocumentTransitions.delete(doc);
    }
    restoreFocusIfLost();
  }
}

/**
 * Safely runs an interruptible Web Animations API animation on a DOM/SVG element when supported
 * and motion is permitted, cancelling any prior Signal Loom animation on the same element and
 * cancelling cleanly if reduced motion is enabled mid-flight.
 */
export function animateElement(
  target: Element | null | undefined,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions = {},
): Animation | null {
  if (!target || typeof target.animate !== 'function') {
    return null;
  }

  const prior = activeElementAnimations.get(target);
  if (prior) {
    activeElementAnimations.delete(target);
    try {
      prior.cancel();
    } catch {
      // Ignore already-finished or detached animation cancellation errors.
    }
  }

  if (prefersReducedMotion()) {
    return null;
  }

  try {
    const animation = target.animate(keyframes, {
      duration: MOTION_DURATION_MS.state,
      easing: EASE_INSTRUMENT,
      fill: 'none',
      ...options,
    });
    activeElementAnimations.set(target, animation);

    const unsubscribeMotion = subscribeReducedMotionChange(() => {
      try {
        animation.cancel();
      } catch {
        // Ignore cancellation edge errors.
      }
    });

    const cleanup = () => {
      unsubscribeMotion();
      if (activeElementAnimations.get(target) === animation) {
        activeElementAnimations.delete(target);
      }
    };

    if (animation.finished && typeof animation.finished.then === 'function') {
      animation.finished.then(cleanup, cleanup);
    }
    return animation;
  } catch {
    return null;
  }
}

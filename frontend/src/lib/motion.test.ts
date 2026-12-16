import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensureEditorialFontsLoaded, resetEditorialFontsLoaderForTests } from './editorial-fonts';
import {
  EASE_INSTRUMENT,
  MOTION_DURATION_MS,
  animateElement,
  prefersReducedMotion,
  runViewTransition,
} from './motion';

function stubMatchMedia(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<(e: MediaQueryListEvent) => void>();

  const mql = {
    get matches() {
      return matches;
    },
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn((type: string, cb: (e: MediaQueryListEvent) => void) => {
      if (type === 'change') listeners.add(cb);
    }),
    removeEventListener: vi.fn((type: string, cb: (e: MediaQueryListEvent) => void) => {
      if (type === 'change') listeners.delete(cb);
    }),
    dispatchEvent: vi.fn(),
  } as unknown as MediaQueryList;

  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => mql),
  );

  return {
    setReducedMotion(next: boolean) {
      matches = next;
      const event = {
        matches: next,
        media: '(prefers-reduced-motion: reduce)',
      } as MediaQueryListEvent;
      for (const listener of [...listeners]) {
        listener(event);
      }
    },
    listenerCount() {
      return listeners.size;
    },
  };
}

describe('motion utilities and editorial font loader', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetEditorialFontsLoaderForTests();
  });

  it('detects prefers-reduced-motion accurately', () => {
    const media = stubMatchMedia(true);
    expect(prefersReducedMotion()).toBe(true);
    media.setReducedMotion(false);
    expect(prefersReducedMotion()).toBe(false);
  });

  it('runs View Transitions when supported and restores lost focus cleanly', async () => {
    stubMatchMedia(false);

    const button = document.createElement('button');
    button.textContent = 'Trigger';
    document.body.appendChild(button);
    button.focus();

    const startViewTransition = vi.fn((cb: () => void | Promise<void>) => {
      void cb();
      return { finished: Promise.resolve() };
    });

    const mockDoc = Object.assign(document, { startViewTransition });
    let updated = false;
    await runViewTransition(() => {
      updated = true;
      button.blur();
    }, mockDoc);

    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(updated).toBe(true);
    expect(document.activeElement).toBe(button);

    delete (mockDoc as { startViewTransition?: unknown }).startViewTransition;
    button.remove();
  });

  it('skips prior active View Transition on concurrent calls and on mid-flight reduced-motion toggle', async () => {
    const media = stubMatchMedia(false);

    let resolveFirst!: () => void;
    const firstFinished = new Promise<void>((res) => {
      resolveFirst = res;
    });
    const firstSkip = vi.fn(() => resolveFirst());

    let resolveSecond!: () => void;
    const secondFinished = new Promise<void>((res) => {
      resolveSecond = res;
    });
    const secondSkip = vi.fn(() => resolveSecond());

    let call = 0;
    const startViewTransition = vi.fn((cb: () => void | Promise<void>) => {
      call += 1;
      void cb();
      return call === 1
        ? { finished: firstFinished, skipTransition: firstSkip }
        : { finished: secondFinished, skipTransition: secondSkip };
    });
    const mockDoc = Object.assign(document, { startViewTransition });

    const p1 = runViewTransition(() => undefined, mockDoc);
    const p2 = runViewTransition(() => undefined, mockDoc);
    expect(firstSkip).toHaveBeenCalledTimes(1);

    // Toggle reduced motion mid-flight while second transition is active
    media.setReducedMotion(true);
    expect(secondSkip).toHaveBeenCalledTimes(1);

    await Promise.all([p1, p2]);
    expect(media.listenerCount()).toBe(0);

    delete (mockDoc as { startViewTransition?: unknown }).startViewTransition;
  });

  it('falls back to executing update if startViewTransition throws synchronously before invoking callback', async () => {
    stubMatchMedia(false);
    const startViewTransition = vi.fn(() => {
      throw new DOMException('Transition disallowed', 'InvalidStateError');
    });
    const mockDoc = Object.assign(document, { startViewTransition });

    let ranCount = 0;
    await runViewTransition(() => {
      ranCount += 1;
    }, mockDoc);
    expect(ranCount).toBe(1);

    delete (mockDoc as { startViewTransition?: unknown }).startViewTransition;
  });

  it('cancels prior element WAAPI animation on interruption and on mid-flight reduced-motion change', async () => {
    const media = stubMatchMedia(false);
    const el = document.createElement('div');

    let finishFirst!: () => void;
    let rejectSecond!: (err: unknown) => void;
    const anim1 = {
      cancel: vi.fn(() => finishFirst()),
      finished: new Promise<void>((res) => {
        finishFirst = res;
      }),
    } as unknown as Animation;
    const anim2 = {
      cancel: vi.fn(() => rejectSecond(new DOMException('Cancelled', 'AbortError'))),
      finished: new Promise<void>((_res, rej) => {
        rejectSecond = rej;
      }),
    } as unknown as Animation;

    const animateSpy = vi.fn().mockReturnValueOnce(anim1).mockReturnValueOnce(anim2);
    el.animate = animateSpy;

    const first = animateElement(el, [{ opacity: 0 }, { opacity: 1 }], {
      duration: MOTION_DURATION_MS.micro,
    });
    expect(first).toBe(anim1);
    expect(animateSpy).toHaveBeenCalledWith([{ opacity: 0 }, { opacity: 1 }], {
      duration: MOTION_DURATION_MS.micro,
      easing: EASE_INSTRUMENT,
      fill: 'none',
    });

    const second = animateElement(el, [{ opacity: 1 }, { opacity: 0.5 }]);
    expect(second).toBe(anim2);
    expect(anim1.cancel).toHaveBeenCalledTimes(1);

    // Wait for interrupted anim1 cleanup microtask and verify anim2's WeakMap entry stays intact:
    // a third interruption MUST still cancel anim2 rather than being wiped by anim1 cleanup.
    await Promise.resolve();

    let rejectThird!: (err: unknown) => void;
    const anim3 = {
      cancel: vi.fn(() => rejectThird(new DOMException('Cancelled', 'AbortError'))),
      finished: new Promise<void>((_res, rej) => {
        rejectThird = rej;
      }),
    } as unknown as Animation;
    animateSpy.mockReturnValueOnce(anim3);

    const third = animateElement(el, [{ opacity: 0.5 }, { opacity: 1 }]);
    expect(third).toBe(anim3);
    expect(anim2.cancel).toHaveBeenCalledTimes(1);

    // Mid-flight reduced motion disables active anim3 cleanly without unhandled rejection
    media.setReducedMotion(true);
    expect(anim3.cancel).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(media.listenerCount()).toBe(0);

    // Subsequent calls under reduced motion return null cleanly
    expect(animateElement(el, [{ opacity: 0 }, { opacity: 1 }])).toBeNull();
  });

  it('caches lazy editorial font loading across repeated calls', async () => {
    const p1 = ensureEditorialFontsLoaded();
    const p2 = ensureEditorialFontsLoaded();
    expect(p1).toBe(p2);
    await expect(p1).resolves.toBeUndefined();
  });
});

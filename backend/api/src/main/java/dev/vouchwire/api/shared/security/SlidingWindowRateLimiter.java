package dev.vouchwire.api.shared.security;

import java.time.Clock;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.stereotype.Component;

/**
 * In-process fixed-window request counter (audit finding D-6). Each key owns a window that starts
 * on first use and is replaced once it expires, so blocks recover automatically without a cleanup
 * scheduler. Expired buckets are also purged opportunistically when the map grows large, bounding
 * memory even under key churn (rotating usernames or source addresses).
 *
 * <p>Single-instance semantics only: see {@link RateLimitProperties} for the horizontal-scaling
 * caveat.
 */
@Component
public final class SlidingWindowRateLimiter {

  /**
   * Outcome of a budget check: whether the request may proceed and, if not, the Retry-After hint.
   */
  public record Decision(boolean allowed, long retryAfterSeconds) {}

  private static final int PURGE_THRESHOLD = 10_000;
  private static final int HARD_CAP = 50_000;

  private record Window(AtomicInteger count, long endEpochMillis) {}

  private final ConcurrentMap<String, Window> windows = new ConcurrentHashMap<>();
  private final Clock clock;

  public SlidingWindowRateLimiter() {
    this(Clock.systemUTC());
  }

  SlidingWindowRateLimiter(Clock clock) {
    this.clock = clock;
  }

  /** Counts one attempt against the key's budget and reports whether the limit still allows it. */
  public Decision attempt(String key, int max, int windowSeconds) {
    long now = clock.millis();
    purgeExpiredIfNeeded(now, windowSeconds);
    Window window =
        windows.compute(
            key,
            (ignored, existing) ->
                existing != null && now < existing.endEpochMillis()
                    ? existing
                    : new Window(new AtomicInteger(0), now + windowSeconds * 1000L));
    int count = window.count.incrementAndGet();
    if (count <= max) {
      return new Decision(true, 0);
    }
    return new Decision(false, retryAfterMillis(window.endEpochMillis(), now));
  }

  /** Reports whether the key still has budget, without recording an attempt. */
  public Decision peek(String key, int max, int windowSeconds) {
    long now = clock.millis();
    Window window = windows.get(key);
    if (window == null || now >= window.endEpochMillis()) {
      return new Decision(true, 0);
    }
    if (window.count.get() < max) {
      return new Decision(true, 0);
    }
    return new Decision(false, retryAfterMillis(window.endEpochMillis(), now));
  }

  /** Counts one failed attempt (creating or extending the window as needed). */
  public void recordFailure(String key, int windowSeconds) {
    long now = clock.millis();
    purgeExpiredIfNeeded(now, windowSeconds);
    Window window =
        windows.compute(
            key,
            (ignored, existing) ->
                existing != null && now < existing.endEpochMillis()
                    ? existing
                    : new Window(new AtomicInteger(0), now + windowSeconds * 1000L));
    window.count.incrementAndGet();
  }

  /** Clears the key's budget, e.g. after a successful login resets the failure counter. */
  public void reset(String key) {
    windows.remove(key);
  }

  private static long retryAfterMillis(long endEpochMillis, long now) {
    return Math.max(1, (endEpochMillis - now + 999) / 1000);
  }

  private void purgeExpiredIfNeeded(long now, int windowSeconds) {
    if (windows.size() <= PURGE_THRESHOLD) {
      return;
    }
    long marginMillis = windowSeconds * 1000L;
    windows.entrySet().removeIf(entry -> now - entry.getValue().endEpochMillis() > marginMillis);
    if (windows.size() > HARD_CAP) {
      int excess = windows.size() - PURGE_THRESHOLD;
      var it = windows.keySet().iterator();
      while (it.hasNext() && excess-- > 0) {
        it.next();
        it.remove();
      }
    }
  }
}

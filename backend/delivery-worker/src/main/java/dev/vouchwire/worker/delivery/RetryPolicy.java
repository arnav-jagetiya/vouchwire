package dev.vouchwire.worker.delivery;

import java.time.Duration;
import java.time.Instant;
import java.util.Objects;
import java.util.function.DoubleSupplier;

/**
 * Retry contract approved in B0 Revision 5.
 *
 * <p>After completed attempt {@code n}, the delay before attempt {@code n + 1} is {@code
 * uniform_random(0, min(cap, base * 2^(n - 1)))}. Each delivery draws its own value, so there is no
 * shared or deterministic schedule.
 *
 * <p>The retry horizon is independent of the attempt count and is taken from the canonical {@code
 * event.retry_horizon_at}. A delivery stops on whichever limit is exhausted first: attempts are
 * terminal with {@link #ATTEMPTS_EXHAUSTED}; a delay that would cross the horizon, or a horizon
 * already reached, is terminal with {@link #RETRY_HORIZON_EXHAUSTED}.
 */
public final class RetryPolicy {

  public static final String ATTEMPTS_EXHAUSTED = "ATTEMPTS_EXHAUSTED";
  public static final String RETRY_HORIZON_EXHAUSTED = "RETRY_HORIZON_EXHAUSTED";

  private final Duration baseDelay;
  private final Duration cap;
  private final DoubleSupplier jitter;

  public RetryPolicy(Duration baseDelay, Duration cap, DoubleSupplier jitter) {
    this.baseDelay = Objects.requireNonNull(baseDelay, "baseDelay");
    this.cap = Objects.requireNonNull(cap, "cap");
    this.jitter = Objects.requireNonNull(jitter, "jitter");
    if (baseDelay.isZero() || baseDelay.isNegative()) {
      throw new IllegalArgumentException("baseDelay must be positive");
    }
    if (cap.isZero() || cap.isNegative()) {
      throw new IllegalArgumentException("cap must be positive");
    }
  }

  /**
   * Decides whether a delivery continues after the attempt that just completed.
   *
   * @param completedAttempts attempts already claimed for this delivery, at least 1
   * @param maxAttempts total attempts allowed for this delivery
   * @param now the instant the delay is chosen
   * @param retryHorizonAt the persisted {@code event.retry_horizon_at}, derived once at ingestion
   *     from {@code received_at} plus the configured horizon
   */
  public RetryDecision decide(
      int completedAttempts, int maxAttempts, Instant now, Instant retryHorizonAt) {
    Objects.requireNonNull(now, "now");
    Objects.requireNonNull(retryHorizonAt, "retryHorizonAt");
    if (completedAttempts < 1) {
      throw new IllegalArgumentException("completedAttempts must be at least 1");
    }
    if (maxAttempts < 1) {
      throw new IllegalArgumentException("maxAttempts must be at least 1");
    }
    if (completedAttempts >= maxAttempts) {
      return RetryDecision.terminal(ATTEMPTS_EXHAUSTED);
    }

    long ceilingMillis = ceilingFor(completedAttempts).toMillis();
    double unit = jitter.getAsDouble();
    if (unit < 0.0 || unit >= 1.0) {
      throw new IllegalStateException("jitter must be in [0, 1)");
    }
    long delayMillis = (long) Math.floor(unit * (double) ceilingMillis);
    Instant nextAttemptAt = now.plusMillis(delayMillis);

    if (!now.isBefore(retryHorizonAt) || nextAttemptAt.isAfter(retryHorizonAt)) {
      return RetryDecision.terminal(RETRY_HORIZON_EXHAUSTED);
    }
    return RetryDecision.retry(nextAttemptAt);
  }

  private Duration ceilingFor(int completedAttempts) {
    if (baseDelay.compareTo(cap) >= 0) {
      return cap;
    }
    Duration ceiling = baseDelay;
    for (int i = 1; i < completedAttempts; i++) {
      Duration remaining = cap.minus(ceiling);
      if (ceiling.compareTo(remaining) >= 0) {
        return cap;
      }
      ceiling = ceiling.multipliedBy(2);
    }
    return ceiling;
  }
}

package dev.vouchwire.worker.delivery;

import java.time.Instant;
import java.util.Objects;

/**
 * Result of a retry decision for a completed delivery attempt.
 *
 * <p>A retry carries the scheduled next attempt instant; a terminal decision carries the reason the
 * delivery stopped. Exactly one of the two is present, so a caller can never schedule an attempt
 * that the policy already declared terminal.
 */
public record RetryDecision(boolean retry, Instant nextAttemptAt, String terminalReason) {

  public RetryDecision {
    if (retry) {
      Objects.requireNonNull(nextAttemptAt, "nextAttemptAt is required for a retry");
      if (terminalReason != null) {
        throw new IllegalArgumentException("a retry cannot carry a terminal reason");
      }
    } else {
      Objects.requireNonNull(terminalReason, "terminalReason is required for a terminal decision");
      if (nextAttemptAt != null) {
        throw new IllegalArgumentException("a terminal decision cannot carry a next attempt");
      }
    }
  }

  public static RetryDecision retry(Instant nextAttemptAt) {
    return new RetryDecision(true, nextAttemptAt, null);
  }

  public static RetryDecision terminal(String terminalReason) {
    return new RetryDecision(false, null, terminalReason);
  }
}

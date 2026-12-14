package dev.vouchwire.worker.delivery;

import java.time.Instant;
import java.util.Objects;

/**
 * Pure state decisions shared by finalisation and the reaper.
 *
 * <p>Retry scheduling is delegated unchanged to {@link RetryPolicy}; this class only chooses the
 * delivery row state and the attempt outcome that must be appended.
 */
public final class DeliveryTransitions {

  /**
   * Terminal reason used when the endpoint is not ACTIVE (or is deleted) at finalisation or reaping
   * time.
   */
  public static final String ENDPOINT_INACTIVE = "ENDPOINT_INACTIVE";

  /** Error category written when a lease expires and the attempt is abandoned. */
  public static final String LEASE_EXPIRED = "LEASE_EXPIRED";

  private DeliveryTransitions() {}

  /** Plan for a completed HTTP attempt or for an expired lease. */
  public record Plan(
      DeliveryStatus status,
      String terminalReason,
      Instant nextAttemptAt,
      AttemptOutcome attemptOutcome) {

    public Plan {
      Objects.requireNonNull(status, "status");
      Objects.requireNonNull(attemptOutcome, "attemptOutcome");
      if (status == DeliveryStatus.PENDING && nextAttemptAt == null) {
        throw new IllegalArgumentException("a pending delivery requires a next attempt");
      }
      if (status == DeliveryStatus.FAILED && terminalReason == null) {
        throw new IllegalArgumentException("a failed delivery requires a terminal reason");
      }
      if (status == DeliveryStatus.SUCCEEDED || status == DeliveryStatus.FAILED) {
        if (nextAttemptAt != null) {
          throw new IllegalArgumentException("a terminal delivery cannot carry a next attempt");
        }
        if (status == DeliveryStatus.SUCCEEDED && terminalReason != null) {
          throw new IllegalArgumentException(
              "a successful delivery cannot carry a terminal reason");
        }
      }
    }
  }

  /**
   * Decides the row state after a completed attempt.
   *
   * <p>Success is terminal. A failure against an inactive endpoint is terminal even when attempts
   * remain, so no retry is scheduled onto an endpoint that can no longer receive claims. Otherwise
   * the approved retry policy decides between a jittered retry and an attempts/horizon terminal.
   */
  public static Plan complete(
      DeliveryResult result,
      boolean endpointActive,
      RetryPolicy retryPolicy,
      int completedAttempts,
      int maxAttempts,
      Instant now,
      Instant retryHorizonAt) {
    Objects.requireNonNull(result, "result");
    if (result.success()) {
      return new Plan(DeliveryStatus.SUCCEEDED, null, null, AttemptOutcome.SUCCEEDED);
    }
    if (!endpointActive) {
      return new Plan(DeliveryStatus.FAILED, ENDPOINT_INACTIVE, null, AttemptOutcome.FAILED);
    }
    if (!result.retryable() && result.terminalReasonOverride() != null) {
      return new Plan(
          DeliveryStatus.FAILED, result.terminalReasonOverride(), null, AttemptOutcome.FAILED);
    }
    return retryOrTerminal(
        retryPolicy, completedAttempts, maxAttempts, now, retryHorizonAt, AttemptOutcome.FAILED);
  }

  /**
   * Decides the row state after the reaper abandons an expired lease.
   *
   * <p>An inactive endpoint is terminal even when attempts remain, mirroring finalisation, so the
   * reaper never requeues onto an endpoint that can no longer receive claims. Otherwise the attempt
   * was consumed at claim, so the same approved policy schedules the next attempt; attempts
   * exhausted or a crossed horizon is terminal, which prevents a PENDING row that could never be
   * claimed again.
   */
  public static Plan abandon(
      RetryPolicy retryPolicy,
      boolean endpointActive,
      int completedAttempts,
      int maxAttempts,
      Instant now,
      Instant retryHorizonAt) {
    if (!endpointActive) {
      return new Plan(DeliveryStatus.FAILED, ENDPOINT_INACTIVE, null, AttemptOutcome.ABANDONED);
    }
    return retryOrTerminal(
        retryPolicy, completedAttempts, maxAttempts, now, retryHorizonAt, AttemptOutcome.ABANDONED);
  }

  private static Plan retryOrTerminal(
      RetryPolicy retryPolicy,
      int completedAttempts,
      int maxAttempts,
      Instant now,
      Instant retryHorizonAt,
      AttemptOutcome attemptOutcome) {
    RetryDecision decision =
        retryPolicy.decide(completedAttempts, maxAttempts, now, retryHorizonAt);
    if (decision.retry()) {
      return new Plan(DeliveryStatus.PENDING, null, decision.nextAttemptAt(), attemptOutcome);
    }
    return new Plan(DeliveryStatus.FAILED, decision.terminalReason(), null, attemptOutcome);
  }
}

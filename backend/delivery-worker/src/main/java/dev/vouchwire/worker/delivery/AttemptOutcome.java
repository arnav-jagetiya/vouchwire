package dev.vouchwire.worker.delivery;

/**
 * Append-only attempt outcomes enforced by the V5 {@code ck_delivery_attempt_outcome} constraint.
 */
public enum AttemptOutcome {
  CLAIM_RESULT,
  SUCCEEDED,
  FAILED,
  ABANDONED,
  LATE_SEND
}

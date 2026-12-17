package dev.vouchwire.worker.delivery;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Fenced finalisation of one claimed attempt.
 *
 * <p>The transaction follows the approved order: endpoint {@code FOR SHARE} → delivery {@code FOR
 * UPDATE}. The delivery is matched only while it is IN_FLIGHT, owned by the claim version and still
 * inside its lease. A zero-row match checks whether this claim version already recorded a final
 * outcome ({@code SUCCEEDED} or {@code FAILED}) for idempotency; otherwise the reaper or another
 * owner took the delivery, so the result is appended as {@code LATE_SEND} and the delivery row is
 * left untouched.
 */
public final class DeliveryFinaliser {

  public enum Result {
    APPLIED,
    LATE_SEND
  }

  private static final String NOW_SQL = "SELECT clock_timestamp()";

  private static final String ENDPOINT_SQL =
      """
      SELECT status, deleted_at
        FROM nexora.endpoint
       WHERE id = ? AND workspace_id = ? AND application_id = ?
         FOR SHARE
      """;

  private static final String ENDPOINT_FOR_UPDATE_SQL =
      """
      SELECT status, deleted_at
        FROM nexora.endpoint
       WHERE id = ? AND workspace_id = ? AND application_id = ?
         FOR UPDATE
      """;

  private static final String DISABLE_ENDPOINT_SQL =
      """
      UPDATE nexora.endpoint
         SET status = 'DISABLED',
             disabled_reason = ?,
             updated_at = clock_timestamp()
       WHERE id = ?
         AND workspace_id = ?
         AND application_id = ?
         AND status = 'ACTIVE'
         AND deleted_at IS NULL
      """;

  private static final String SYSTEM_AUDIT_SQL =
      """
      INSERT INTO nexora.audit_event
          (workspace_id, actor_kind, actor_id, action, target_type, target_id, metadata)
      VALUES (?, 'SYSTEM', NULL, 'endpoint.status.disabled', 'endpoint', ?, CAST(? AS jsonb))
      """;

  private static final String FENCED_SELECT_SQL =
      """
      SELECT claimed_at
        FROM nexora.delivery
       WHERE id = ?
         AND workspace_id = ?
         AND application_id = ?
         AND status = 'IN_FLIGHT'
         AND claim_version = ?
         AND lease_expires_at > clock_timestamp()
         FOR UPDATE
      """;

  private static final String ALREADY_APPLIED_SQL =
      """
      SELECT outcome
        FROM nexora.delivery_attempt
       WHERE delivery_id = ?
         AND workspace_id = ?
         AND application_id = ?
         AND claim_version = ?
         AND outcome IN ('SUCCEEDED', 'FAILED')
       LIMIT 1
      """;

  private static final String APPLY_SQL =
      """
      UPDATE nexora.delivery
         SET status = ?,
             terminal_reason = ?,
             next_attempt_at = ?,
             claimed_at = NULL,
             lease_expires_at = NULL,
             last_status_code = ?,
             last_latency_ms = ?,
             last_error_category = ?,
             updated_at = clock_timestamp()
       WHERE id = ?
         AND workspace_id = ?
         AND application_id = ?
         AND status = 'IN_FLIGHT'
         AND claim_version = ?
         AND lease_expires_at > clock_timestamp()
      """;

  private static final String ATTEMPT_SQL =
      """
      INSERT INTO nexora.delivery_attempt
          (id, workspace_id, application_id, delivery_id, attempt_number, claim_version,
           claimed_at, finished_at, outcome, status_code, latency_ms, error_category)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (delivery_id, claim_version, outcome) DO NOTHING
      """;

  private final JdbcTemplate jdbc;
  private final TransactionTemplate transaction;
  private final RetryPolicy retryPolicy;

  public DeliveryFinaliser(
      JdbcTemplate jdbc, TransactionTemplate transaction, RetryPolicy retryPolicy) {
    this.jdbc = jdbc;
    this.transaction = transaction;
    this.retryPolicy = retryPolicy;
  }

  public Result finalise(ClaimedDelivery claim, DeliveryResult result) {
    Objects.requireNonNull(claim, "claim");
    Objects.requireNonNull(result, "result");
    return transaction.execute(
        status -> {
          String endpointSql =
              result.endpointDisableReason() != null ? ENDPOINT_FOR_UPDATE_SQL : ENDPOINT_SQL;
          List<EndpointState> endpoints =
              jdbc.query(
                  endpointSql,
                  (rs, row) -> {
                    Timestamp deletedAt = rs.getTimestamp("deleted_at");
                    return new EndpointState(
                        rs.getString("status"), deletedAt == null ? null : deletedAt.toInstant());
                  },
                  claim.endpointId(),
                  claim.workspaceId(),
                  claim.applicationId());
          boolean deleted = endpoints.isEmpty() || endpoints.get(0).deletedAt() != null;
          boolean active = !deleted && "ACTIVE".equals(endpoints.get(0).status());

          List<Instant> claimedAt =
              jdbc.query(
                  FENCED_SELECT_SQL,
                  (rs, row) -> rs.getTimestamp("claimed_at").toInstant(),
                  claim.deliveryId(),
                  claim.workspaceId(),
                  claim.applicationId(),
                  claim.claimVersion());
          Instant now = jdbc.queryForObject(NOW_SQL, (rs, row) -> rs.getTimestamp(1).toInstant());
          if (claimedAt.isEmpty()) {
            if (alreadyApplied(claim)) {
              return Result.APPLIED;
            }
            insertAttempt(claim, AttemptOutcome.LATE_SEND, result, claim.claimedAt(), now);
            return Result.LATE_SEND;
          }

          DeliveryTransitions.Plan plan =
              DeliveryTransitions.complete(
                  result,
                  active,
                  deleted,
                  retryPolicy,
                  claim.attemptNumber(),
                  claim.maxAttempts(),
                  now,
                  claim.retryHorizonAt());
          int updated =
              jdbc.update(
                  APPLY_SQL,
                  plan.status().name(),
                  plan.terminalReason(),
                  plan.nextAttemptAt() == null ? null : Timestamp.from(plan.nextAttemptAt()),
                  result.statusCode(),
                  result.latencyMs(),
                  result.errorCategory(),
                  claim.deliveryId(),
                  claim.workspaceId(),
                  claim.applicationId(),
                  claim.claimVersion());
          if (updated != 1) {
            Instant lateNow =
                jdbc.queryForObject(NOW_SQL, (rs, row) -> rs.getTimestamp(1).toInstant());
            insertAttempt(claim, AttemptOutcome.LATE_SEND, result, claim.claimedAt(), lateNow);
            return Result.LATE_SEND;
          }
          insertAttempt(claim, plan.attemptOutcome(), result, claimedAt.get(0), now);
          if (active && result.endpointDisableReason() != null) {
            int disabled =
                jdbc.update(
                    DISABLE_ENDPOINT_SQL,
                    result.endpointDisableReason(),
                    claim.endpointId(),
                    claim.workspaceId(),
                    claim.applicationId());
            if (disabled == 1) {
              String metadata =
                  "{\"reason\":\""
                      + result.endpointDisableReason()
                      + "\",\"deliveryId\":\""
                      + claim.deliveryId()
                      + "\",\"claimVersion\":"
                      + claim.claimVersion()
                      + "}";
              jdbc.update(SYSTEM_AUDIT_SQL, claim.workspaceId(), claim.endpointId(), metadata);
            }
          }
          return Result.APPLIED;
        });
  }

  private boolean alreadyApplied(ClaimedDelivery claim) {
    List<String> outcomes =
        jdbc.queryForList(
            ALREADY_APPLIED_SQL,
            String.class,
            claim.deliveryId(),
            claim.workspaceId(),
            claim.applicationId(),
            claim.claimVersion());
    return !outcomes.isEmpty();
  }

  private void insertAttempt(
      ClaimedDelivery claim,
      AttemptOutcome outcome,
      DeliveryResult result,
      Instant claimedAt,
      Instant finishedAt) {
    jdbc.update(
        ATTEMPT_SQL,
        UUID.randomUUID(),
        claim.workspaceId(),
        claim.applicationId(),
        claim.deliveryId(),
        claim.attemptNumber(),
        claim.claimVersion(),
        Timestamp.from(claimedAt),
        Timestamp.from(finishedAt),
        outcome.name(),
        result.statusCode(),
        result.latencyMs(),
        result.errorCategory());
  }

  private record EndpointState(String status, Instant deletedAt) {}
}

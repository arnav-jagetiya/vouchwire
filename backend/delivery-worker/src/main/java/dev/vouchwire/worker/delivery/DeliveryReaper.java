package dev.vouchwire.worker.delivery;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Reaper for expired leases.
 *
 * <p>Candidate discovery is lock-free and paginated by keyset so locked deliveries never starve
 * later expired rows. Each candidate is recovered in its own transaction in the approved lock
 * order: endpoint {@code FOR SHARE}, then delivery {@code FOR UPDATE OF d SKIP LOCKED}. The
 * delivery transition and its single {@code ABANDONED} history row are written by one statement, so
 * they commit or roll back together.
 */
public final class DeliveryReaper {

  private static final int MAX_CANDIDATE_PAGES = 16;
  private static final String NOW_SQL = "SELECT clock_timestamp()";

  private static final String CANDIDATE_FIRST_PAGE_SQL =
      """
      SELECT d.id, d.workspace_id, d.application_id, d.endpoint_id, d.lease_expires_at
        FROM nexora.delivery d
       WHERE d.status = 'IN_FLIGHT'
         AND d.lease_expires_at <= clock_timestamp()
       ORDER BY d.lease_expires_at ASC, d.id ASC
       LIMIT ?
      """;

  private static final String CANDIDATE_NEXT_PAGE_SQL =
      """
      SELECT d.id, d.workspace_id, d.application_id, d.endpoint_id, d.lease_expires_at
        FROM nexora.delivery d
       WHERE d.status = 'IN_FLIGHT'
         AND d.lease_expires_at <= clock_timestamp()
         AND (d.lease_expires_at > ? OR (d.lease_expires_at = ? AND d.id > ?))
       ORDER BY d.lease_expires_at ASC, d.id ASC
       LIMIT ?
      """;

  private static final String ENDPOINT_SQL =
      """
      SELECT status, deleted_at
        FROM nexora.endpoint
       WHERE id = ? AND workspace_id = ? AND application_id = ?
         FOR SHARE
      """;

  private static final String LEASE_SQL =
      """
      SELECT d.id, d.workspace_id, d.application_id, d.claim_version, d.attempt_count,
             d.max_attempts, d.claimed_at, e.retry_horizon_at
        FROM nexora.delivery d
        JOIN nexora.event e
          ON e.id = d.event_id
         AND e.workspace_id = d.workspace_id
         AND e.application_id = d.application_id
       WHERE d.id = ?
         AND d.workspace_id = ?
         AND d.application_id = ?
         AND d.status = 'IN_FLIGHT'
         AND d.lease_expires_at <= clock_timestamp()
         FOR UPDATE OF d SKIP LOCKED
      """;

  private static final String APPLY_SQL =
      """
      WITH upd AS (
        UPDATE nexora.delivery
           SET status = ?,
               terminal_reason = ?,
               next_attempt_at = ?,
               claimed_at = NULL,
               lease_expires_at = NULL,
               last_status_code = NULL,
               last_latency_ms = NULL,
               last_error_category = 'LEASE_EXPIRED',
               updated_at = clock_timestamp()
         WHERE id = ?
           AND workspace_id = ?
           AND application_id = ?
           AND status = 'IN_FLIGHT'
           AND claim_version = ?
           AND lease_expires_at <= clock_timestamp()
         RETURNING 1
      ), ins AS (
        INSERT INTO nexora.delivery_attempt
            (id, workspace_id, application_id, delivery_id, attempt_number,
             claim_version, claimed_at, finished_at, outcome, error_category)
        SELECT gen_random_uuid(), ?, ?, ?, ?, ?, ?, clock_timestamp(), 'ABANDONED', ?
          FROM upd
        ON CONFLICT (delivery_id, claim_version, outcome) DO NOTHING
      )
      SELECT (SELECT count(*) FROM upd)::int
      """;

  private final JdbcTemplate jdbc;
  private final TransactionTemplate transaction;
  private final RetryPolicy retryPolicy;

  public DeliveryReaper(
      JdbcTemplate jdbc, TransactionTemplate transaction, RetryPolicy retryPolicy) {
    this.jdbc = jdbc;
    this.transaction = transaction;
    this.retryPolicy = retryPolicy;
  }

  /**
   * Requeues or terminates up to {@code limit} deliveries whose lease expired.
   *
   * @return the number of deliveries the reaper actually transitioned
   */
  public int reapExpiredLeases(int limit) {
    if (limit < 1) {
      throw new IllegalArgumentException("limit must be at least 1");
    }
    int pageSize = Math.min(Math.max(limit, 16), 200);
    List<Candidate> candidates =
        jdbc.query(CANDIDATE_FIRST_PAGE_SQL, DeliveryReaper::readCandidate, pageSize);
    int reaped = 0;
    for (int page = 0;
        page < MAX_CANDIDATE_PAGES && !candidates.isEmpty() && reaped < limit;
        page++) {
      for (Candidate candidate : candidates) {
        if (reaped >= limit) {
          break;
        }
        Boolean transitioned = transaction.execute(status -> reap(candidate));
        if (Boolean.TRUE.equals(transitioned)) {
          reaped++;
        }
      }
      if (reaped >= limit || candidates.size() < pageSize) {
        break;
      }
      Candidate last = candidates.get(candidates.size() - 1);
      Timestamp cursorTime = Timestamp.from(last.leaseExpiresAt());
      candidates =
          jdbc.query(
              CANDIDATE_NEXT_PAGE_SQL,
              DeliveryReaper::readCandidate,
              cursorTime,
              cursorTime,
              last.id(),
              pageSize);
    }
    return reaped;
  }

  private boolean reap(Candidate candidate) {
    EndpointFlags ep = endpointFlags(candidate);
    List<ExpiredLease> leases =
        jdbc.query(
            LEASE_SQL,
            DeliveryReaper::readLease,
            candidate.id(),
            candidate.workspaceId(),
            candidate.applicationId());
    if (leases.isEmpty()) {
      return false;
    }
    ExpiredLease lease = leases.get(0);
    Instant now = jdbc.queryForObject(NOW_SQL, (rs, row) -> rs.getTimestamp(1).toInstant());
    DeliveryTransitions.Plan plan =
        DeliveryTransitions.abandon(
            retryPolicy,
            ep.active(),
            ep.deleted(),
            lease.attemptNumber(),
            lease.maxAttempts(),
            now,
            lease.retryHorizonAt());
    Integer transitioned =
        jdbc.queryForObject(
            APPLY_SQL,
            Integer.class,
            plan.status().name(),
            plan.terminalReason(),
            plan.nextAttemptAt() == null ? null : Timestamp.from(plan.nextAttemptAt()),
            lease.id(),
            lease.workspaceId(),
            lease.applicationId(),
            lease.claimVersion(),
            lease.workspaceId(),
            lease.applicationId(),
            lease.id(),
            lease.attemptNumber(),
            lease.claimVersion(),
            Timestamp.from(lease.claimedAt()),
            DeliveryTransitions.LEASE_EXPIRED);
    return transitioned != null && transitioned == 1;
  }

  private EndpointFlags endpointFlags(Candidate candidate) {
    List<EndpointState> endpoints =
        jdbc.query(
            ENDPOINT_SQL,
            (rs, row) -> {
              Timestamp deletedAt = rs.getTimestamp("deleted_at");
              return new EndpointState(
                  rs.getString("status"), deletedAt == null ? null : deletedAt.toInstant());
            },
            candidate.endpointId(),
            candidate.workspaceId(),
            candidate.applicationId());
    boolean deleted = endpoints.isEmpty() || endpoints.get(0).deletedAt() != null;
    boolean active = !deleted && "ACTIVE".equals(endpoints.get(0).status());
    return new EndpointFlags(active, deleted);
  }

  private record EndpointFlags(boolean active, boolean deleted) {}

  private static Candidate readCandidate(java.sql.ResultSet rs, int rowNum)
      throws java.sql.SQLException {
    return new Candidate(
        (UUID) rs.getObject("id"),
        (UUID) rs.getObject("workspace_id"),
        (UUID) rs.getObject("application_id"),
        (UUID) rs.getObject("endpoint_id"),
        rs.getTimestamp("lease_expires_at").toInstant());
  }

  private static ExpiredLease readLease(java.sql.ResultSet rs, int rowNum)
      throws java.sql.SQLException {
    return new ExpiredLease(
        (UUID) rs.getObject("id"),
        (UUID) rs.getObject("workspace_id"),
        (UUID) rs.getObject("application_id"),
        rs.getInt("claim_version"),
        rs.getInt("attempt_count"),
        rs.getInt("max_attempts"),
        rs.getTimestamp("claimed_at").toInstant(),
        rs.getTimestamp("retry_horizon_at").toInstant());
  }

  private record Candidate(
      UUID id, UUID workspaceId, UUID applicationId, UUID endpointId, Instant leaseExpiresAt) {}

  private record EndpointState(String status, Instant deletedAt) {}

  private record ExpiredLease(
      UUID id,
      UUID workspaceId,
      UUID applicationId,
      int claimVersion,
      int attemptNumber,
      int maxAttempts,
      Instant claimedAt,
      Instant retryHorizonAt) {}
}

package dev.vouchwire.worker.delivery;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Atomic claim of one PENDING delivery.
 *
 * <p>The approved lock order is endpoint before delivery: the transaction takes the endpoint row
 * {@code FOR SHARE}, re-checks that it is ACTIVE and not deleted, then locks the delivery row
 * {@code FOR UPDATE OF d SKIP LOCKED} before either terminalising an expired retry horizon or
 * claiming the row in a single UPDATE. {@code claim_version} increments only on a successful claim
 * and is the fencing token every later finalisation matches.
 */
public final class DeliveryClaimService {

  private static final int CANDIDATE_BATCH_SIZE = 16;
  private static final int MAX_CANDIDATE_PAGES = 16;

  private static final String CANDIDATE_FIRST_PAGE_SQL =
      """
      SELECT d.id, d.workspace_id, d.application_id, d.endpoint_id, d.next_attempt_at
        FROM nexora.delivery d
        JOIN nexora.endpoint ep
          ON ep.id = d.endpoint_id
         AND ep.workspace_id = d.workspace_id
         AND ep.application_id = d.application_id
        JOIN nexora.application a
          ON a.id = d.application_id
         AND a.workspace_id = d.workspace_id
       WHERE d.status = 'PENDING'
         AND d.next_attempt_at <= clock_timestamp()
         AND d.attempt_count < d.max_attempts
         AND ep.status = 'ACTIVE'
         AND ep.deleted_at IS NULL
         AND a.enabled = true
       ORDER BY d.next_attempt_at ASC, d.id ASC
       LIMIT ?
      """;

  private static final String CANDIDATE_NEXT_PAGE_SQL =
      """
      SELECT d.id, d.workspace_id, d.application_id, d.endpoint_id, d.next_attempt_at
        FROM nexora.delivery d
        JOIN nexora.endpoint ep
          ON ep.id = d.endpoint_id
         AND ep.workspace_id = d.workspace_id
         AND ep.application_id = d.application_id
        JOIN nexora.application a
          ON a.id = d.application_id
         AND a.workspace_id = d.workspace_id
       WHERE d.status = 'PENDING'
         AND d.next_attempt_at <= clock_timestamp()
         AND d.attempt_count < d.max_attempts
         AND ep.status = 'ACTIVE'
         AND ep.deleted_at IS NULL
         AND a.enabled = true
         AND (d.next_attempt_at > ? OR (d.next_attempt_at = ? AND d.id > ?))
       ORDER BY d.next_attempt_at ASC, d.id ASC
       LIMIT ?
      """;

  private static final String DELIVERY_SQL =
      """
      SELECT id, workspace_id, application_id, endpoint_id, next_attempt_at
        FROM nexora.delivery
       WHERE id = ?
      """;

  private static final String APPLICATION_SQL =
      """
      SELECT enabled
        FROM nexora.application
       WHERE id = ? AND workspace_id = ?
         FOR SHARE
      """;

  private static final String ENDPOINT_SQL =
      """
      SELECT status, deleted_at
        FROM nexora.endpoint
       WHERE id = ? AND workspace_id = ? AND application_id = ?
         FOR SHARE
      """;

  private static final String LOCK_SQL =
      """
      SELECT d.id, (e.retry_horizon_at <= clock_timestamp()) AS horizon_expired
        FROM nexora.delivery d
        JOIN nexora.event e
          ON e.id = d.event_id
         AND e.workspace_id = d.workspace_id
         AND e.application_id = d.application_id
       WHERE d.id = ?
         AND d.workspace_id = ?
         AND d.application_id = ?
         AND d.status = 'PENDING'
         AND d.next_attempt_at <= clock_timestamp()
         AND d.attempt_count < d.max_attempts
         FOR UPDATE OF d SKIP LOCKED
      """;

  private static final String EXPIRE_HORIZON_SQL =
      """
      UPDATE nexora.delivery d
         SET status = 'FAILED',
             terminal_reason = ?,
             next_attempt_at = NULL,
             claimed_at = NULL,
             lease_expires_at = NULL,
             updated_at = clock_timestamp()
        FROM nexora.event e
       WHERE d.id = ?
         AND d.workspace_id = ?
         AND d.application_id = ?
         AND e.id = d.event_id
         AND e.workspace_id = d.workspace_id
         AND e.application_id = d.application_id
         AND e.retry_horizon_at <= clock_timestamp()
         AND d.status = 'PENDING'
      """;

  private static final String CLAIM_SQL =
      """
      UPDATE nexora.delivery d
         SET status = 'IN_FLIGHT',
             claim_version = d.claim_version + 1,
             attempt_count = d.attempt_count + 1,
             claimed_at = clock_timestamp(),
             lease_expires_at = clock_timestamp() + (? * interval '1 second'),
             next_attempt_at = NULL,
             updated_at = clock_timestamp()
        FROM nexora.event e
       WHERE d.id = ?
         AND d.workspace_id = ?
         AND d.application_id = ?
         AND e.id = d.event_id
         AND e.workspace_id = d.workspace_id
         AND e.application_id = d.application_id
         AND e.retry_horizon_at > clock_timestamp()
         AND d.status = 'PENDING'
         AND d.next_attempt_at <= clock_timestamp()
         AND d.attempt_count < d.max_attempts
      RETURNING d.event_id, d.claim_version, d.attempt_count, d.max_attempts,
                d.claimed_at, d.lease_expires_at, e.retry_horizon_at
      """;

  private static final String CLAIM_ATTEMPT_SQL =
      """
      INSERT INTO nexora.delivery_attempt
          (id, workspace_id, application_id, delivery_id, attempt_number,
           claim_version, claimed_at, outcome)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'CLAIM_RESULT')
      """;

  private final JdbcTemplate jdbc;
  private final TransactionTemplate transaction;
  private final Duration lease;

  public DeliveryClaimService(JdbcTemplate jdbc, TransactionTemplate transaction, Duration lease) {
    this.jdbc = jdbc;
    this.transaction = transaction;
    this.lease = lease;
    if (lease == null || lease.isZero() || lease.isNegative()) {
      throw new IllegalArgumentException("lease must be positive");
    }
  }

  /** Claims the earliest due delivery whose endpoint is ACTIVE, or empty when none is due. */
  public Optional<ClaimedDelivery> claimNext() {
    List<Candidate> candidates =
        jdbc.query(CANDIDATE_FIRST_PAGE_SQL, (rs, row) -> readCandidate(rs), CANDIDATE_BATCH_SIZE);
    for (int page = 0; page < MAX_CANDIDATE_PAGES && !candidates.isEmpty(); page++) {
      for (Candidate candidate : candidates) {
        Optional<ClaimedDelivery> claimed = claim(candidate);
        if (claimed.isPresent()) {
          return claimed;
        }
      }
      if (candidates.size() < CANDIDATE_BATCH_SIZE) {
        break;
      }
      Candidate last = candidates.get(candidates.size() - 1);
      if (last.nextAttemptAt() == null) {
        break;
      }
      Timestamp cursorTime = Timestamp.from(last.nextAttemptAt());
      candidates =
          jdbc.query(
              CANDIDATE_NEXT_PAGE_SQL,
              (rs, row) -> readCandidate(rs),
              cursorTime,
              cursorTime,
              last.id(),
              CANDIDATE_BATCH_SIZE);
    }
    return Optional.empty();
  }

  /** Claims one specific delivery, or empty when it is not claimable now. */
  public Optional<ClaimedDelivery> claim(UUID deliveryId) {
    List<Candidate> candidates =
        jdbc.query(DELIVERY_SQL, (rs, row) -> readCandidate(rs), deliveryId);
    return candidates.isEmpty() ? Optional.empty() : claim(candidates.get(0));
  }

  private Optional<ClaimedDelivery> claim(Candidate candidate) {
    double leaseSeconds = lease.toMillis() / 1000.0;
    return transaction.execute(
        status -> {
          List<Boolean> appStates =
              jdbc.queryForList(
                  APPLICATION_SQL,
                  Boolean.class,
                  candidate.applicationId(),
                  candidate.workspaceId());
          if (appStates.isEmpty() || !Boolean.TRUE.equals(appStates.get(0))) {
            return Optional.<ClaimedDelivery>empty();
          }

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
          if (endpoints.isEmpty()
              || !"ACTIVE".equals(endpoints.get(0).status())
              || endpoints.get(0).deletedAt() != null) {
            return Optional.<ClaimedDelivery>empty();
          }

          List<LockedCandidate> locked =
              jdbc.query(
                  LOCK_SQL,
                  (rs, row) ->
                      new LockedCandidate(
                          (UUID) rs.getObject("id"), rs.getBoolean("horizon_expired")),
                  candidate.id(),
                  candidate.workspaceId(),
                  candidate.applicationId());
          if (locked.isEmpty()) {
            return Optional.<ClaimedDelivery>empty();
          }

          if (locked.get(0).horizonExpired()) {
            terminaliseExpiredHorizon(candidate);
            return Optional.<ClaimedDelivery>empty();
          }

          List<ClaimedDelivery> claims =
              jdbc.query(
                  CLAIM_SQL,
                  (rs, row) ->
                      new ClaimedDelivery(
                          candidate.id(),
                          candidate.workspaceId(),
                          candidate.applicationId(),
                          (UUID) rs.getObject("event_id"),
                          candidate.endpointId(),
                          rs.getInt("claim_version"),
                          rs.getInt("attempt_count"),
                          rs.getInt("max_attempts"),
                          rs.getTimestamp("claimed_at").toInstant(),
                          rs.getTimestamp("lease_expires_at").toInstant(),
                          rs.getTimestamp("retry_horizon_at").toInstant()),
                  leaseSeconds,
                  candidate.id(),
                  candidate.workspaceId(),
                  candidate.applicationId());
          if (claims.isEmpty()) {
            // clock_timestamp() crossed retry_horizon_at between LOCK_SQL and CLAIM_SQL.
            terminaliseExpiredHorizon(candidate);
            return Optional.<ClaimedDelivery>empty();
          }

          ClaimedDelivery claim = claims.get(0);
          jdbc.update(
              CLAIM_ATTEMPT_SQL,
              UUID.randomUUID(),
              claim.workspaceId(),
              claim.applicationId(),
              claim.deliveryId(),
              claim.attemptNumber(),
              claim.claimVersion(),
              Timestamp.from(claim.claimedAt()));
          return Optional.of(claim);
        });
  }

  private void terminaliseExpiredHorizon(Candidate candidate) {
    jdbc.update(
        EXPIRE_HORIZON_SQL,
        RetryPolicy.RETRY_HORIZON_EXHAUSTED,
        candidate.id(),
        candidate.workspaceId(),
        candidate.applicationId());
  }

  private static Candidate readCandidate(java.sql.ResultSet rs) throws java.sql.SQLException {
    Timestamp nextAttempt = rs.getTimestamp("next_attempt_at");
    return new Candidate(
        (UUID) rs.getObject("id"),
        (UUID) rs.getObject("workspace_id"),
        (UUID) rs.getObject("application_id"),
        (UUID) rs.getObject("endpoint_id"),
        nextAttempt == null ? null : nextAttempt.toInstant());
  }

  private record Candidate(
      UUID id, UUID workspaceId, UUID applicationId, UUID endpointId, Instant nextAttemptAt) {}

  private record LockedCandidate(UUID id, boolean horizonExpired) {}

  private record EndpointState(String status, Instant deletedAt) {}
}

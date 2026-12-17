package dev.vouchwire.worker.delivery;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationInfo;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

@Testcontainers
class DeliveryEngineIntegrationIT {

  @Container
  private static final PostgreSQLContainer<?> POSTGRES =
      new PostgreSQLContainer<>("postgres:17-alpine");

  private static final AtomicInteger SEQ = new AtomicInteger();
  private static final Duration LEASE = Duration.ofSeconds(5);
  private static final Duration SHORT_LEASE = Duration.ofMillis(200);

  private static DriverManagerDataSource dataSource;
  private static JdbcTemplate jdbc;
  private static DeliveryClaimService claims;
  private static DeliveryClaimService shortClaims;
  private static DeliveryFinaliser finaliser;
  private static DeliveryReaper reaper;
  private static Flyway flyway;

  @BeforeAll
  static void migrateAndWire() {
    flyway =
        Flyway.configure()
            .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
            .locations("classpath:db/migration")
            .schemas("nexora")
            .defaultSchema("nexora")
            .load();
    flyway.migrate();

    dataSource =
        new DriverManagerDataSource(
            POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
    jdbc = new JdbcTemplate(dataSource);
    TransactionTemplate transaction =
        new TransactionTemplate(new DataSourceTransactionManager(dataSource));
    RetryPolicy retryPolicy =
        new RetryPolicy(Duration.ofMillis(500), Duration.ofSeconds(5), () -> 0.5);
    claims = new DeliveryClaimService(jdbc, transaction, LEASE);
    shortClaims = new DeliveryClaimService(jdbc, transaction, SHORT_LEASE);
    finaliser = new DeliveryFinaliser(jdbc, transaction, retryPolicy);
    reaper = new DeliveryReaper(jdbc, transaction, retryPolicy);
  }

  @BeforeEach
  void resetData() {
    jdbc.execute(
        """
        TRUNCATE nexora.delivery_attempt, nexora.delivery, nexora.event_idempotency,
                 nexora.event, nexora.endpoint, nexora.subscription, nexora.endpoint_secret,
                 nexora.api_key, nexora.audit_event, nexora.workspace_member,
                 nexora.user_session, nexora.application, nexora.workspace,
                 nexora.user_account CASCADE
        """);
  }

  @Test
  void migrationsApplyThroughLatestVersion() {
    MigrationInfo current = flyway.info().current();

    assertThat(current).isNotNull();
    assertThat(current.getVersion().getVersion()).isEqualTo("13");
    assertThat(flyway.info().pending()).isEmpty();
  }

  @Test
  void claimTakesOwnershipAndAppendsClaimResult() {
    Fixture fixture = seed(8);

    ClaimedDelivery claim = claims.claim(fixture.deliveryId()).orElseThrow();

    assertThat(claim.claimVersion()).isEqualTo(1);
    assertThat(claim.attemptNumber()).isEqualTo(1);
    assertThat(claim.maxAttempts()).isEqualTo(8);
    assertThat(claim.claimedAt()).isNotNull();
    assertThat(claim.leaseExpiresAt()).isAfter(claim.claimedAt());

    Map<String, Object> row = deliveryRow(fixture.deliveryId());
    assertThat(row.get("status")).isEqualTo("IN_FLIGHT");
    assertThat(((Number) row.get("claim_version")).intValue()).isEqualTo(1);
    assertThat(((Number) row.get("attempt_count")).intValue()).isEqualTo(1);
    assertThat(row.get("next_attempt_at")).isNull();
    assertThat(outcomeCount(fixture.deliveryId(), "CLAIM_RESULT")).isEqualTo(1);
    assertThat(attemptClaimedAt(fixture.deliveryId(), "CLAIM_RESULT")).isEqualTo(claim.claimedAt());
  }

  @Test
  void concurrentClaimsElectExactlyOneOwner() throws Exception {
    Fixture fixture = seed(8);
    CountDownLatch start = new CountDownLatch(1);
    ExecutorService pool = Executors.newFixedThreadPool(2);
    try {
      List<Future<Optional<ClaimedDelivery>>> futures = new ArrayList<>();
      for (int i = 0; i < 2; i++) {
        futures.add(
            pool.submit(
                () -> {
                  start.await();
                  return claims.claim(fixture.deliveryId());
                }));
      }
      start.countDown();

      int winners = 0;
      for (Future<Optional<ClaimedDelivery>> future : futures) {
        if (future.get(10, TimeUnit.SECONDS).isPresent()) {
          winners++;
        }
      }

      assertThat(winners).isEqualTo(1);
    } finally {
      pool.shutdownNow();
    }

    assertThat(((Number) deliveryRow(fixture.deliveryId()).get("claim_version")).intValue())
        .isEqualTo(1);
    assertThat(outcomeCount(fixture.deliveryId(), "CLAIM_RESULT")).isEqualTo(1);
  }

  @Test
  void workerThatCommitsFirstLeavesNoAbandonedRow() {
    Fixture fixture = seed(8);
    ClaimedDelivery claim = claims.claim(fixture.deliveryId()).orElseThrow();

    assertThat(finaliser.finalise(claim, DeliveryResult.success(200, 12)))
        .isEqualTo(DeliveryFinaliser.Result.APPLIED);
    assertThat(reaper.reapExpiredLeases(10)).isZero();

    assertThat(deliveryRow(fixture.deliveryId()).get("status")).isEqualTo("SUCCEEDED");
    assertThat(outcomeCount(fixture.deliveryId(), "SUCCEEDED")).isEqualTo(1);
    assertThat(outcomeCount(fixture.deliveryId(), "ABANDONED")).isZero();
  }

  @Test
  void reaperWinsThenLateWorkerAppendsBothAbandonedAndLateSend() throws Exception {
    Fixture fixture = seed(8);
    ClaimedDelivery claim = shortClaims.claim(fixture.deliveryId()).orElseThrow();

    Thread.sleep(350);
    assertThat(reaper.reapExpiredLeases(10)).isEqualTo(1);

    Map<String, Object> requeued = deliveryRow(fixture.deliveryId());
    assertThat(requeued.get("status")).isEqualTo("PENDING");
    assertThat(((Number) requeued.get("claim_version")).intValue()).isEqualTo(1);
    assertThat(((Number) requeued.get("attempt_count")).intValue()).isEqualTo(1);
    assertThat(requeued.get("next_attempt_at")).isNotNull();

    assertThat(finaliser.finalise(claim, DeliveryResult.success(200, 12)))
        .isEqualTo(DeliveryFinaliser.Result.LATE_SEND);

    assertThat(outcomeCount(fixture.deliveryId(), "ABANDONED")).isEqualTo(1);
    assertThat(outcomeCount(fixture.deliveryId(), "LATE_SEND")).isEqualTo(1);
    assertThat(outcomeCount(fixture.deliveryId(), "SUCCEEDED")).isZero();
    assertThat(deliveryRow(fixture.deliveryId()).get("status")).isEqualTo("PENDING");
    assertThat(attemptClaimedAt(fixture.deliveryId(), "ABANDONED"))
        .isEqualTo(attemptClaimedAt(fixture.deliveryId(), "LATE_SEND"));
  }

  @Test
  void repeatedReaperSweepsAppendAbandonedOnce() throws Exception {
    Fixture fixture = seed(8);
    shortClaims.claim(fixture.deliveryId()).orElseThrow();
    Thread.sleep(350);

    assertThat(reaper.reapExpiredLeases(10)).isEqualTo(1);
    Map<String, Object> afterFirst = deliveryRow(fixture.deliveryId());
    assertThat(reaper.reapExpiredLeases(10)).isZero();
    Map<String, Object> afterSecond = deliveryRow(fixture.deliveryId());

    assertThat(afterSecond.get("status")).isEqualTo(afterFirst.get("status"));
    assertThat(afterSecond.get("claim_version")).isEqualTo(afterFirst.get("claim_version"));
    assertThat(afterSecond.get("attempt_count")).isEqualTo(afterFirst.get("attempt_count"));
    assertThat(outcomeCount(fixture.deliveryId(), "ABANDONED")).isEqualTo(1);
  }

  @Test
  void reaperSkipsARowLockedByAnActiveWorker() throws Exception {
    Fixture fixture = seed(8);
    shortClaims.claim(fixture.deliveryId()).orElseThrow();
    Thread.sleep(350);

    ExecutorService pool = Executors.newSingleThreadExecutor();
    try (Connection holder =
        DriverManager.getConnection(
            POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())) {
      holder.setAutoCommit(false);
      try (PreparedStatement lock =
          holder.prepareStatement("SELECT id FROM nexora.delivery WHERE id = ? FOR UPDATE")) {
        lock.setObject(1, fixture.deliveryId());
        try (ResultSet rows = lock.executeQuery()) {
          assertThat(rows.next()).isTrue();
        }
      }

      long started = System.nanoTime();
      Future<Integer> sweep = pool.submit(() -> reaper.reapExpiredLeases(10));
      assertThat(sweep.get(2, TimeUnit.SECONDS)).isZero();
      long elapsedMillis = (System.nanoTime() - started) / 1_000_000;
      assertThat(elapsedMillis).isLessThan(2_000);

      holder.rollback();
    } finally {
      pool.shutdownNow();
    }

    assertThat(reaper.reapExpiredLeases(10)).isEqualTo(1);
    assertThat(outcomeCount(fixture.deliveryId(), "ABANDONED")).isEqualTo(1);
  }

  @Test
  void failedAttemptWithActiveEndpointSchedulesRetryThroughThePolicy() {
    Fixture fixture = seed(8);
    ClaimedDelivery claim = claims.claim(fixture.deliveryId()).orElseThrow();
    Instant before = Instant.now();

    assertThat(finaliser.finalise(claim, DeliveryResult.failure(503, 20, "HTTP_5XX")))
        .isEqualTo(DeliveryFinaliser.Result.APPLIED);

    Map<String, Object> row = deliveryRow(fixture.deliveryId());
    assertThat(row.get("status")).isEqualTo("PENDING");
    assertThat(row.get("terminal_reason")).isNull();
    Timestamp next = (Timestamp) row.get("next_attempt_at");
    assertThat(next).isNotNull();
    // Attempt 1 draws uniform(0, 500ms); factor 0.5 schedules about 250ms out.
    assertThat(next.toInstant()).isBetween(before.plusMillis(100), before.plusSeconds(2));
    assertThat(outcomeCount(fixture.deliveryId(), "FAILED")).isEqualTo(1);
  }

  @Test
  void failureOnTheLastAllowedAttemptIsTerminal() {
    Fixture fixture = seed(1);
    ClaimedDelivery claim = claims.claim(fixture.deliveryId()).orElseThrow();

    assertThat(finaliser.finalise(claim, DeliveryResult.failure(500, 10, "HTTP_5XX")))
        .isEqualTo(DeliveryFinaliser.Result.APPLIED);

    Map<String, Object> row = deliveryRow(fixture.deliveryId());
    assertThat(row.get("status")).isEqualTo("FAILED");
    assertThat(row.get("terminal_reason")).isEqualTo("ATTEMPTS_EXHAUSTED");
    assertThat(row.get("next_attempt_at")).isNull();
  }

  @Test
  void aPausedEndpointFailsTheAttemptWithoutRetrying() {
    Fixture fixture = seed(8);
    ClaimedDelivery claim = claims.claim(fixture.deliveryId()).orElseThrow();
    jdbc.update("UPDATE nexora.endpoint SET status = 'PAUSED' WHERE id = ?", fixture.endpointId());

    assertThat(finaliser.finalise(claim, DeliveryResult.failure(500, 10, "HTTP_5XX")))
        .isEqualTo(DeliveryFinaliser.Result.APPLIED);

    Map<String, Object> row = deliveryRow(fixture.deliveryId());
    assertThat(row.get("status")).isEqualTo("FAILED");
    assertThat(row.get("terminal_reason")).isEqualTo("ENDPOINT_INACTIVE");
    assertThat(row.get("next_attempt_at")).isNull();
  }

  @Test
  void deliveryPastTheRetryHorizonIsTerminalisedWithoutClaiming() {
    Fixture fixture = seed(8);
    jdbc.update(
        """
        UPDATE nexora.event
           SET received_at = now() - interval '25 hours',
               retry_horizon_at = now() - interval '1 hour'
         WHERE id = ?
        """,
        fixture.eventId());

    Optional<ClaimedDelivery> claim = claims.claim(fixture.deliveryId());

    assertThat(claim).isEmpty();
    Map<String, Object> row = deliveryRow(fixture.deliveryId());
    assertThat(row.get("status")).isEqualTo("FAILED");
    assertThat(row.get("terminal_reason")).isEqualTo("RETRY_HORIZON_EXHAUSTED");
    assertThat(((Number) row.get("attempt_count")).intValue()).isZero();
    assertThat(((Number) row.get("claim_version")).intValue()).isZero();
    assertThat(row.get("next_attempt_at")).isNull();
    assertThat(outcomeCount(fixture.deliveryId(), "CLAIM_RESULT")).isZero();
  }

  @Test
  void inFlightFailurePastTheRetryHorizonIsTerminal() throws Exception {
    Fixture fixture = seed(8);
    jdbc.update(
        """
        UPDATE nexora.event
           SET received_at = now() - interval '24 hours',
               retry_horizon_at = now() + interval '150 milliseconds'
         WHERE id = ?
        """,
        fixture.eventId());
    ClaimedDelivery claim = claims.claim(fixture.deliveryId()).orElseThrow();
    Thread.sleep(250);

    assertThat(finaliser.finalise(claim, DeliveryResult.failure(500, 10, "HTTP_5XX")))
        .isEqualTo(DeliveryFinaliser.Result.APPLIED);

    Map<String, Object> row = deliveryRow(fixture.deliveryId());
    assertThat(row.get("status")).isEqualTo("FAILED");
    assertThat(row.get("terminal_reason")).isEqualTo("RETRY_HORIZON_EXHAUSTED");
    assertThat(outcomeCount(fixture.deliveryId(), "FAILED")).isEqualTo(1);
  }

  @Test
  void claimNextSkipsPausedEndpointsAndClaimsTheActiveOne() {
    Fixture paused = seed(8, "PAUSED");
    Fixture active = seed(8, "ACTIVE");

    ClaimedDelivery claim = claims.claimNext().orElseThrow();

    assertThat(claim.deliveryId()).isEqualTo(active.deliveryId());
    assertThat(deliveryRow(paused.deliveryId()).get("status")).isEqualTo("PENDING");
  }

  @Test
  void claimReturnsThePersistedEventHorizon() {
    Fixture fixture = seed(8);
    jdbc.update(
        """
        UPDATE nexora.event
           SET received_at = now() - interval '2 hours',
               retry_horizon_at = now() + interval '1 hour'
         WHERE id = ?
        """,
        fixture.eventId());
    Instant persisted =
        jdbc.queryForObject(
            "SELECT retry_horizon_at FROM nexora.event WHERE id = ?",
            (rs, row) -> rs.getTimestamp("retry_horizon_at").toInstant(),
            fixture.eventId());

    ClaimedDelivery claim = claims.claim(fixture.deliveryId()).orElseThrow();

    assertThat(claim.retryHorizonAt()).isEqualTo(persisted);
  }

  @Test
  void reaperRequeuesAnExpiredLeaseThroughTheRetryPolicy() throws Exception {
    Fixture fixture = seed(8);
    shortClaims.claim(fixture.deliveryId()).orElseThrow();
    Thread.sleep(350);

    assertThat(reaper.reapExpiredLeases(10)).isEqualTo(1);

    Map<String, Object> row = deliveryRow(fixture.deliveryId());
    assertThat(row.get("status")).isEqualTo("PENDING");
    assertThat(row.get("terminal_reason")).isNull();
    assertThat(row.get("next_attempt_at")).isNotNull();
    assertThat(outcomeCount(fixture.deliveryId(), "ABANDONED")).isEqualTo(1);
  }

  @Test
  void reaperTerminalisesWhenAttemptsAreExhausted() throws Exception {
    Fixture fixture = seed(1);
    shortClaims.claim(fixture.deliveryId()).orElseThrow();
    Thread.sleep(350);

    assertThat(reaper.reapExpiredLeases(10)).isEqualTo(1);

    Map<String, Object> row = deliveryRow(fixture.deliveryId());
    assertThat(row.get("status")).isEqualTo("FAILED");
    assertThat(row.get("terminal_reason")).isEqualTo("ATTEMPTS_EXHAUSTED");
    assertThat(row.get("next_attempt_at")).isNull();
    assertThat(outcomeCount(fixture.deliveryId(), "ABANDONED")).isEqualTo(1);
  }

  @Test
  void reaperTerminalisesAnExpiredLeaseOnAnInactiveEndpoint() throws Exception {
    Fixture fixture = seed(8);
    shortClaims.claim(fixture.deliveryId()).orElseThrow();
    jdbc.update("UPDATE nexora.endpoint SET status = 'PAUSED' WHERE id = ?", fixture.endpointId());
    Thread.sleep(350);

    assertThat(reaper.reapExpiredLeases(10)).isEqualTo(1);

    Map<String, Object> row = deliveryRow(fixture.deliveryId());
    assertThat(row.get("status")).isEqualTo("FAILED");
    assertThat(row.get("terminal_reason")).isEqualTo("ENDPOINT_INACTIVE");
    assertThat(row.get("next_attempt_at")).isNull();
    assertThat(outcomeCount(fixture.deliveryId(), "ABANDONED")).isEqualTo(1);
  }

  @Test
  void reaperTerminalisesWhenTheRetryHorizonIsReached() throws Exception {
    Fixture fixture = seed(8);
    jdbc.update(
        """
        UPDATE nexora.event
           SET received_at = now() - interval '2 hours',
               retry_horizon_at = now() + interval '400 milliseconds'
         WHERE id = ?
        """,
        fixture.eventId());
    shortClaims.claim(fixture.deliveryId()).orElseThrow();
    Thread.sleep(500);

    assertThat(reaper.reapExpiredLeases(10)).isEqualTo(1);

    Map<String, Object> row = deliveryRow(fixture.deliveryId());
    assertThat(row.get("status")).isEqualTo("FAILED");
    assertThat(row.get("terminal_reason")).isEqualTo("RETRY_HORIZON_EXHAUSTED");
    assertThat(outcomeCount(fixture.deliveryId(), "ABANDONED")).isEqualTo(1);
  }

  @Test
  void lateWorkerAfterANewClaimDoesNotOverwriteTheNewOwner() throws Exception {
    Fixture fixture = seed(8);
    ClaimedDelivery first = shortClaims.claim(fixture.deliveryId()).orElseThrow();
    Thread.sleep(350);
    assertThat(reaper.reapExpiredLeases(10)).isEqualTo(1);

    jdbc.update(
        "UPDATE nexora.delivery SET next_attempt_at = now() - interval '1 second' WHERE id = ?",
        fixture.deliveryId());
    ClaimedDelivery second = claims.claim(fixture.deliveryId()).orElseThrow();
    assertThat(second.claimVersion()).isEqualTo(2);
    assertThat(second.attemptNumber()).isEqualTo(2);

    assertThat(finaliser.finalise(first, DeliveryResult.success(200, 12)))
        .isEqualTo(DeliveryFinaliser.Result.LATE_SEND);

    Map<String, Object> row = deliveryRow(fixture.deliveryId());
    assertThat(row.get("status")).isEqualTo("IN_FLIGHT");
    assertThat(((Number) row.get("claim_version")).intValue()).isEqualTo(2);
    assertThat(((Number) row.get("attempt_count")).intValue()).isEqualTo(2);
    assertThat(outcomeCount(fixture.deliveryId(), "LATE_SEND")).isEqualTo(1);
    assertThat(outcomeCount(fixture.deliveryId(), "SUCCEEDED")).isZero();

    assertThat(finaliser.finalise(second, DeliveryResult.success(200, 12)))
        .isEqualTo(DeliveryFinaliser.Result.APPLIED);
    assertThat(deliveryRow(fixture.deliveryId()).get("status")).isEqualTo("SUCCEEDED");
  }

  @Test
  void concurrentWorkerAndReaperDoNotAbandonALiveLease() throws Exception {
    Fixture fixture = seed(8);
    ClaimedDelivery claim = claims.claim(fixture.deliveryId()).orElseThrow();
    CountDownLatch start = new CountDownLatch(1);
    ExecutorService pool = Executors.newFixedThreadPool(2);
    try {
      Future<DeliveryFinaliser.Result> worker =
          pool.submit(
              () -> {
                start.await();
                return finaliser.finalise(claim, DeliveryResult.success(200, 12));
              });
      Future<Integer> sweeper =
          pool.submit(
              () -> {
                start.await();
                return reaper.reapExpiredLeases(10);
              });
      start.countDown();

      assertThat(worker.get(10, TimeUnit.SECONDS)).isEqualTo(DeliveryFinaliser.Result.APPLIED);
      assertThat(sweeper.get(10, TimeUnit.SECONDS)).isZero();
    } finally {
      pool.shutdownNow();
    }

    assertThat(deliveryRow(fixture.deliveryId()).get("status")).isEqualTo("SUCCEEDED");
    assertThat(outcomeCount(fixture.deliveryId(), "ABANDONED")).isZero();
  }

  @Test
  void concurrentClaimNextClaimsDistinctDeliveriesWithoutStarvation() throws Exception {
    int workers = 6;
    List<Fixture> fixtures = new ArrayList<>();
    for (int i = 0; i < workers; i++) {
      fixtures.add(seed(8));
    }

    CountDownLatch start = new CountDownLatch(1);
    ExecutorService pool = Executors.newFixedThreadPool(workers);
    try {
      List<Future<Optional<ClaimedDelivery>>> futures = new ArrayList<>();
      for (int i = 0; i < workers; i++) {
        futures.add(
            pool.submit(
                () -> {
                  start.await();
                  return claims.claimNext();
                }));
      }
      start.countDown();

      Set<UUID> claimedIds = new HashSet<>();
      for (Future<Optional<ClaimedDelivery>> future : futures) {
        Optional<ClaimedDelivery> claimed = future.get(10, TimeUnit.SECONDS);
        assertThat(claimed).isPresent();
        claimedIds.add(claimed.get().deliveryId());
      }
      assertThat(claimedIds).hasSize(workers);
      assertThat(claimedIds)
          .containsExactlyInAnyOrderElementsOf(fixtures.stream().map(Fixture::deliveryId).toList());
    } finally {
      pool.shutdownNow();
    }
  }

  @Test
  void claimNextTerminalisesExpiredHorizonCandidateAndAdvancesToNextDueDelivery() {
    Fixture expired = seed(8);
    jdbc.update(
        """
        UPDATE nexora.event
           SET received_at = now() - interval '25 hours',
               retry_horizon_at = now() - interval '1 hour'
         WHERE id = ?
        """,
        expired.eventId());
    jdbc.update(
        "UPDATE nexora.delivery SET next_attempt_at = now() - interval '10 seconds' WHERE id = ?",
        expired.deliveryId());

    Fixture healthy = seed(8);

    ClaimedDelivery claimed = claims.claimNext().orElseThrow();

    assertThat(claimed.deliveryId()).isEqualTo(healthy.deliveryId());
    Map<String, Object> expiredRow = deliveryRow(expired.deliveryId());
    assertThat(expiredRow.get("status")).isEqualTo("FAILED");
    assertThat(expiredRow.get("terminal_reason")).isEqualTo("RETRY_HORIZON_EXHAUSTED");
    assertThat(((Number) expiredRow.get("attempt_count")).intValue()).isZero();
    assertThat(outcomeCount(expired.deliveryId(), "CLAIM_RESULT")).isZero();
  }

  @Test
  void concurrentWorkerAndReaperOnExpiredLeaseConvergeSafely() throws Exception {
    Fixture fixture = seed(8);
    ClaimedDelivery claim = shortClaims.claim(fixture.deliveryId()).orElseThrow();
    Thread.sleep(350);

    CountDownLatch start = new CountDownLatch(1);
    ExecutorService pool = Executors.newFixedThreadPool(2);
    try {
      Future<DeliveryFinaliser.Result> worker =
          pool.submit(
              () -> {
                start.await();
                return finaliser.finalise(claim, DeliveryResult.success(200, 15));
              });
      Future<Integer> sweeper =
          pool.submit(
              () -> {
                start.await();
                return reaper.reapExpiredLeases(10);
              });
      start.countDown();

      assertThat(worker.get(10, TimeUnit.SECONDS)).isEqualTo(DeliveryFinaliser.Result.LATE_SEND);
      assertThat(sweeper.get(10, TimeUnit.SECONDS)).isEqualTo(1);
    } finally {
      pool.shutdownNow();
    }

    Map<String, Object> row = deliveryRow(fixture.deliveryId());
    assertThat(row.get("status")).isEqualTo("PENDING");
    assertThat(row.get("last_error_category")).isEqualTo("LEASE_EXPIRED");
    assertThat(row.get("last_status_code")).isNull();
    assertThat(row.get("last_latency_ms")).isNull();
    assertThat(outcomeCount(fixture.deliveryId(), "ABANDONED")).isEqualTo(1);
    assertThat(outcomeCount(fixture.deliveryId(), "LATE_SEND")).isEqualTo(1);
    assertThat(outcomeCount(fixture.deliveryId(), "SUCCEEDED")).isZero();
  }

  @Test
  void reaperClearsPreviousAttemptStatusAndLatencyOnLeaseExpiry() throws Exception {
    Fixture fixture = seed(8);
    ClaimedDelivery first = claims.claim(fixture.deliveryId()).orElseThrow();
    assertThat(finaliser.finalise(first, DeliveryResult.failure(502, 47, "HTTP_5XX")))
        .isEqualTo(DeliveryFinaliser.Result.APPLIED);

    jdbc.update(
        "UPDATE nexora.delivery SET next_attempt_at = now() - interval '1 second' WHERE id = ?",
        fixture.deliveryId());
    shortClaims.claim(fixture.deliveryId()).orElseThrow();
    Thread.sleep(350);

    assertThat(reaper.reapExpiredLeases(10)).isEqualTo(1);

    Map<String, Object> row = deliveryRow(fixture.deliveryId());
    assertThat(row.get("last_error_category")).isEqualTo("LEASE_EXPIRED");
    assertThat(row.get("last_status_code")).isNull();
    assertThat(row.get("last_latency_ms")).isNull();
  }

  @Test
  void reaperPaginatesPastLockedRowsToReapLimit() throws Exception {
    Fixture lockedFixture = seed(8);
    Fixture unlockedFixture = seed(8);
    shortClaims.claim(lockedFixture.deliveryId()).orElseThrow();
    shortClaims.claim(unlockedFixture.deliveryId()).orElseThrow();
    jdbc.update(
        "UPDATE nexora.delivery SET lease_expires_at = now() - interval '10 seconds' WHERE id = ?",
        lockedFixture.deliveryId());
    jdbc.update(
        "UPDATE nexora.delivery SET lease_expires_at = now() - interval '5 seconds' WHERE id = ?",
        unlockedFixture.deliveryId());

    try (Connection holder =
        DriverManager.getConnection(
            POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())) {
      holder.setAutoCommit(false);
      try (PreparedStatement lock =
          holder.prepareStatement("SELECT id FROM nexora.delivery WHERE id = ? FOR UPDATE")) {
        lock.setObject(1, lockedFixture.deliveryId());
        try (ResultSet rows = lock.executeQuery()) {
          assertThat(rows.next()).isTrue();
        }
      }

      assertThat(reaper.reapExpiredLeases(1)).isEqualTo(1);
      assertThat(deliveryRow(lockedFixture.deliveryId()).get("status")).isEqualTo("IN_FLIGHT");
      assertThat(deliveryRow(unlockedFixture.deliveryId()).get("status")).isEqualTo("PENDING");
      holder.rollback();
    }
  }

  @Test
  void duplicateFinalisationIsIdempotentWithoutWritingLateSend() {
    Fixture fixture = seed(8);
    ClaimedDelivery claim = claims.claim(fixture.deliveryId()).orElseThrow();

    assertThat(finaliser.finalise(claim, DeliveryResult.success(200, 12)))
        .isEqualTo(DeliveryFinaliser.Result.APPLIED);
    assertThat(finaliser.finalise(claim, DeliveryResult.success(200, 12)))
        .isEqualTo(DeliveryFinaliser.Result.APPLIED);

    assertThat(outcomeCount(fixture.deliveryId(), "SUCCEEDED")).isEqualTo(1);
    assertThat(outcomeCount(fixture.deliveryId(), "LATE_SEND")).isZero();
  }

  @Test
  void deliveryAttemptTableRejectsUpdateAndDeleteViaTrigger() {
    Fixture fixture = seed(8);
    ClaimedDelivery claim = claims.claim(fixture.deliveryId()).orElseThrow();
    finaliser.finalise(claim, DeliveryResult.success(200, 12));

    org.assertj.core.api.Assertions.assertThatThrownBy(
            () ->
                jdbc.update(
                    "UPDATE nexora.delivery_attempt SET outcome = 'FAILED' WHERE delivery_id = ?",
                    fixture.deliveryId()))
        .isInstanceOf(DataAccessException.class);
    org.assertj.core.api.Assertions.assertThatThrownBy(
            () ->
                jdbc.update(
                    "DELETE FROM nexora.delivery_attempt WHERE delivery_id = ?",
                    fixture.deliveryId()))
        .isInstanceOf(DataAccessException.class);
  }

  @Test
  void endpointTransitionsCoverDisabledDeletedAndInFlightSuccessAfterPause() {
    Fixture disabled = seed(8);
    ClaimedDelivery disabledClaim = claims.claim(disabled.deliveryId()).orElseThrow();
    jdbc.update(
        "UPDATE nexora.endpoint SET status = 'DISABLED', disabled_reason = 'MANUAL' WHERE id = ?",
        disabled.endpointId());
    assertThat(finaliser.finalise(disabledClaim, DeliveryResult.failure(500, 10, "HTTP_5XX")))
        .isEqualTo(DeliveryFinaliser.Result.APPLIED);
    assertThat(deliveryRow(disabled.deliveryId()).get("status")).isEqualTo("FAILED");
    assertThat(deliveryRow(disabled.deliveryId()).get("terminal_reason"))
        .isEqualTo("ENDPOINT_INACTIVE");

    Fixture deleted = seed(8);
    ClaimedDelivery deletedClaim = claims.claim(deleted.deliveryId()).orElseThrow();
    jdbc.update(
        "UPDATE nexora.endpoint SET status = 'DELETED', disabled_reason = NULL, deleted_at = now() WHERE id = ?",
        deleted.endpointId());
    assertThat(finaliser.finalise(deletedClaim, DeliveryResult.failure(500, 10, "HTTP_5XX")))
        .isEqualTo(DeliveryFinaliser.Result.APPLIED);
    assertThat(deliveryRow(deleted.deliveryId()).get("status")).isEqualTo("FAILED");
    assertThat(deliveryRow(deleted.deliveryId()).get("terminal_reason"))
        .isEqualTo("ENDPOINT_DELETED");

    Fixture pausedMidFlight = seed(8);
    ClaimedDelivery succeededClaim = claims.claim(pausedMidFlight.deliveryId()).orElseThrow();
    jdbc.update(
        "UPDATE nexora.endpoint SET status = 'PAUSED' WHERE id = ?", pausedMidFlight.endpointId());
    assertThat(finaliser.finalise(succeededClaim, DeliveryResult.success(200, 8)))
        .isEqualTo(DeliveryFinaliser.Result.APPLIED);
    assertThat(deliveryRow(pausedMidFlight.deliveryId()).get("status")).isEqualTo("SUCCEEDED");
    assertThat(outcomeCount(pausedMidFlight.deliveryId(), "SUCCEEDED")).isEqualTo(1);
  }

  @Test
  void disabledApplicationBlocksClaimsPreservesPendingAndAllowsInFlightFinalisationAndReaping()
      throws Exception {
    Fixture fSuccess = seed(8);
    ClaimedDelivery claimedSuccess = claims.claim(fSuccess.deliveryId()).orElseThrow();

    Fixture fRetry = seed(8);
    ClaimedDelivery claimedRetry = claims.claim(fRetry.deliveryId()).orElseThrow();

    Fixture fReap = seed(8);
    shortClaims.claim(fReap.deliveryId()).orElseThrow();

    Fixture fQueued = seed(8);

    // Disable all four applications while three deliveries are IN_FLIGHT and one is PENDING.
    for (UUID appId :
        List.of(
            fSuccess.applicationId(),
            fRetry.applicationId(),
            fReap.applicationId(),
            fQueued.applicationId())) {
      jdbc.update("UPDATE nexora.application SET enabled = false WHERE id = ?", appId);
    }

    // Pending delivery on disabled app cannot be claimed.
    assertThat(claims.claim(fQueued.deliveryId())).isEmpty();
    assertThat(deliveryRow(fQueued.deliveryId()).get("status")).isEqualTo("PENDING");

    // In-flight HTTP 200 and HTTP 500 still finalize legitimately without losing outcomes.
    assertThat(finaliser.finalise(claimedSuccess, DeliveryResult.success(200, 11)))
        .isEqualTo(DeliveryFinaliser.Result.APPLIED);
    assertThat(deliveryRow(fSuccess.deliveryId()).get("status")).isEqualTo("SUCCEEDED");

    assertThat(finaliser.finalise(claimedRetry, DeliveryResult.failure(503, 19, "HTTP_5XX")))
        .isEqualTo(DeliveryFinaliser.Result.APPLIED);
    assertThat(deliveryRow(fRetry.deliveryId()).get("status")).isEqualTo("PENDING");
    assertThat(claims.claim(fRetry.deliveryId())).isEmpty();

    // Expired lease on disabled app abandons back to PENDING (held until reactivation).
    Thread.sleep(350);
    assertThat(reaper.reapExpiredLeases(10)).isEqualTo(1);
    assertThat(deliveryRow(fReap.deliveryId()).get("status")).isEqualTo("PENDING");
    assertThat(outcomeCount(fReap.deliveryId(), "ABANDONED")).isEqualTo(1);
    assertThat(claims.claim(fReap.deliveryId())).isEmpty();

    // Reactivating resumes pending deliveries cleanly.
    jdbc.update(
        "UPDATE nexora.application SET enabled = true WHERE id = ?", fQueued.applicationId());
    ClaimedDelivery resumed = claims.claim(fQueued.deliveryId()).orElseThrow();
    assertThat(resumed.deliveryId()).isEqualTo(fQueued.deliveryId());
  }

  @Test
  void reaperTerminatesExpiredLeaseOnDeletedEndpointAsEndpointDeletedWhileHttp2xxStaysSucceeded()
      throws Exception {
    Fixture fExpiredDeleted = seed(8);
    shortClaims.claim(fExpiredDeleted.deliveryId()).orElseThrow();
    jdbc.update(
        "UPDATE nexora.endpoint SET status = 'DELETED', deleted_at = now() WHERE id = ?",
        fExpiredDeleted.endpointId());
    Thread.sleep(350);

    assertThat(reaper.reapExpiredLeases(10)).isEqualTo(1);
    Map<String, Object> reapedRow = deliveryRow(fExpiredDeleted.deliveryId());
    assertThat(reapedRow.get("status")).isEqualTo("FAILED");
    assertThat(reapedRow.get("terminal_reason")).isEqualTo("ENDPOINT_DELETED");
    assertThat(reapedRow.get("next_attempt_at")).isNull();
    assertThat(outcomeCount(fExpiredDeleted.deliveryId(), "ABANDONED")).isEqualTo(1);

    Fixture fSuccessDeleted = seed(8);
    ClaimedDelivery claimSuccess = claims.claim(fSuccessDeleted.deliveryId()).orElseThrow();
    jdbc.update(
        "UPDATE nexora.endpoint SET status = 'DELETED', deleted_at = now() WHERE id = ?",
        fSuccessDeleted.endpointId());
    assertThat(finaliser.finalise(claimSuccess, DeliveryResult.success(204, 7)))
        .isEqualTo(DeliveryFinaliser.Result.APPLIED);
    assertThat(deliveryRow(fSuccessDeleted.deliveryId()).get("status")).isEqualTo("SUCCEEDED");
    assertThat(outcomeCount(fSuccessDeleted.deliveryId(), "SUCCEEDED")).isEqualTo(1);
  }

  private static Fixture seed(int maxAttempts) {
    return seed(maxAttempts, "ACTIVE");
  }

  private static Fixture seed(int maxAttempts, String endpointStatus) {
    int n = SEQ.incrementAndGet();
    UUID userId = UUID.randomUUID();
    jdbc.update(
        "INSERT INTO nexora.user_account (id, username, display_name, password_hash)"
            + " VALUES (?, ?, ?, ?)",
        userId,
        "worker" + n,
        "Worker " + n,
        "not-a-real-hash");
    UUID workspaceId = UUID.randomUUID();
    jdbc.update(
        "INSERT INTO nexora.workspace (id, name, slug, created_by) VALUES (?, ?, ?, ?)",
        workspaceId,
        "Worker Workspace " + n,
        "worker-ws-" + n,
        userId);
    jdbc.update(
        "INSERT INTO nexora.workspace_member (workspace_id, user_id, role)"
            + " VALUES (?, ?, 'OWNER')",
        workspaceId,
        userId);
    UUID applicationId = UUID.randomUUID();
    jdbc.update(
        "INSERT INTO nexora.application (id, workspace_id, name, slug) VALUES (?, ?, ?, ?)",
        applicationId,
        workspaceId,
        "Worker App " + n,
        "worker-app-" + n);
    UUID endpointId = UUID.randomUUID();
    jdbc.update(
        "INSERT INTO nexora.endpoint"
            + " (id, workspace_id, application_id, name, url, status, created_by)"
            + " VALUES (?, ?, ?, ?, ?, ?, ?)",
        endpointId,
        workspaceId,
        applicationId,
        "Worker Endpoint " + n,
        "https://example.test/hook",
        endpointStatus,
        userId);
    UUID eventId = UUID.randomUUID();
    Instant receivedAt = Instant.now().minus(Duration.ofMinutes(1));
    jdbc.update(
        "INSERT INTO nexora.event"
            + " (id, workspace_id, application_id, event_type, received_at, retry_horizon_at,"
            + " payload_size_bytes, payload_sha256, payload)"
            + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        eventId,
        workspaceId,
        applicationId,
        "worker.test",
        Timestamp.from(receivedAt),
        Timestamp.from(receivedAt.plus(Duration.ofHours(24))),
        5,
        "0".repeat(64),
        new byte[] {1, 2, 3, 4, 5});
    UUID deliveryId = UUID.randomUUID();
    jdbc.update(
        "INSERT INTO nexora.delivery"
            + " (id, workspace_id, application_id, event_id, endpoint_id, status,"
            + " attempt_count, max_attempts, next_attempt_at)"
            + " VALUES (?, ?, ?, ?, ?, 'PENDING', 0, ?, now() - interval '1 second')",
        deliveryId,
        workspaceId,
        applicationId,
        eventId,
        endpointId,
        maxAttempts);
    return new Fixture(workspaceId, applicationId, endpointId, eventId, deliveryId);
  }

  private static Map<String, Object> deliveryRow(UUID deliveryId) {
    return jdbc.queryForMap("SELECT * FROM nexora.delivery WHERE id = ?", deliveryId);
  }

  private static int outcomeCount(UUID deliveryId, String outcome) {
    Integer count =
        jdbc.queryForObject(
            "SELECT count(*) FROM nexora.delivery_attempt WHERE delivery_id = ? AND outcome = ?",
            Integer.class,
            deliveryId,
            outcome);
    return count == null ? 0 : count;
  }

  private static Instant attemptClaimedAt(UUID deliveryId, String outcome) {
    return jdbc.queryForObject(
        "SELECT claimed_at FROM nexora.delivery_attempt WHERE delivery_id = ? AND outcome = ?",
        (rs, row) -> rs.getTimestamp("claimed_at").toInstant(),
        deliveryId,
        outcome);
  }

  private record Fixture(
      UUID workspaceId, UUID applicationId, UUID endpointId, UUID eventId, UUID deliveryId) {}
}

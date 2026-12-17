package dev.vouchwire.api.session;

import static org.assertj.core.api.Assertions.assertThat;

import dev.vouchwire.api.identity.UserAccount;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Deterministic concurrency & expiration verification for {@link SessionService#verify(String)}
 * across both the 60s throttle/no-update branch and the conditional {@code last_seen_at} update
 * branch (NX-DEF-003).
 */
@SpringBootTest(
    properties = {
      "vouchwire.auth.session-idle-minutes=5",
      "vouchwire.auth.session-absolute-hours=2",
      "vouchwire.auth.session-activity-update-interval=60s"
    })
@Testcontainers
class SessionServiceRaceIntegrationIT {

  @Container
  private static final PostgreSQLContainer<?> POSTGRES =
      new PostgreSQLContainer<>("postgres:17-alpine");

  @DynamicPropertySource
  static void dbProperties(DynamicPropertyRegistry registry) {
    registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
    registry.add("spring.datasource.username", POSTGRES::getUsername);
    registry.add("spring.datasource.password", POSTGRES::getPassword);
  }

  @Autowired private SessionService sessionService;
  @Autowired private JdbcTemplate jdbc;

  @AfterEach
  void resetHook() {
    sessionService.setVerifyRaceHook(null);
  }

  @Test
  void throttlesWritesInsideIntervalAndAdvancesAfterInterval() {
    SessionService.IssuedSession issued = createUserAndSession("sess_throttle");
    Timestamp initialLastSeen =
        jdbc.queryForObject(
            "SELECT last_seen_at FROM nexora.user_session WHERE id = ?",
            Timestamp.class,
            issued.sessionId());

    // Calls inside 60s must authenticate cleanly without updating last_seen_at.
    for (int i = 0; i < 4; i++) {
      assertThat(sessionService.verify(issued.rawToken())).isPresent();
    }
    Timestamp afterThrottled =
        jdbc.queryForObject(
            "SELECT last_seen_at FROM nexora.user_session WHERE id = ?",
            Timestamp.class,
            issued.sessionId());
    assertThat(afterThrottled).isEqualTo(initialLastSeen);

    // Move last_seen_at back 75s -> next verify() triggers conditional UPDATE.
    jdbc.update(
        "UPDATE nexora.user_session SET last_seen_at = clock_timestamp() - interval '75 seconds' WHERE id = ?",
        issued.sessionId());
    Timestamp aged =
        jdbc.queryForObject(
            "SELECT last_seen_at FROM nexora.user_session WHERE id = ?",
            Timestamp.class,
            issued.sessionId());

    assertThat(sessionService.verify(issued.rawToken())).isPresent();
    Timestamp refreshed =
        jdbc.queryForObject(
            "SELECT last_seen_at FROM nexora.user_session WHERE id = ?",
            Timestamp.class,
            issued.sessionId());
    assertThat(refreshed.toInstant()).isAfter(aged.toInstant());
  }

  @Test
  void throttleNoUpdateBranchRejectsIdleExpiryCrossingBeforeDecisionPoint() {
    SessionService.IssuedSession issued = createUserAndSession("sess_no_upd_idle");
    // Session was seen 10s ago -> enters no-update throttle branch (10s < 60s).
    jdbc.update(
        "UPDATE nexora.user_session SET last_seen_at = clock_timestamp() - interval '10 seconds' WHERE id = ?",
        issued.sessionId());

    AtomicInteger enteredNoUpdate = new AtomicInteger();
    sessionService.setVerifyRaceHook(
        willTouch -> {
          assertThat(willTouch).isFalse();
          enteredNoUpdate.incrementAndGet();
          // Simulate pause across idle expiration before final decision check.
          jdbc.update(
              "UPDATE nexora.user_session SET last_seen_at = clock_timestamp() - interval '6 minutes' WHERE id = ?",
              issued.sessionId());
        });

    Optional<AuthenticatedUser> verified = sessionService.verify(issued.rawToken());
    assertThat(enteredNoUpdate.get()).isEqualTo(1);
    assertThat(verified).isEmpty();
    assertThat(sessionCount(issued.sessionId())).isZero();
  }

  @Test
  void throttleNoUpdateBranchRejectsAbsoluteExpiryCrossingBeforeDecisionPoint() {
    SessionService.IssuedSession issued = createUserAndSession("sess_no_upd_abs");
    jdbc.update(
        "UPDATE nexora.user_session SET last_seen_at = clock_timestamp() - interval '10 seconds' WHERE id = ?",
        issued.sessionId());

    sessionService.setVerifyRaceHook(
        willTouch -> {
          assertThat(willTouch).isFalse();
          jdbc.update(
              "UPDATE nexora.user_session SET created_at = clock_timestamp() - interval '3 hours', expires_at = clock_timestamp() - interval '1 second' WHERE id = ?",
              issued.sessionId());
        });

    assertThat(sessionService.verify(issued.rawToken())).isEmpty();
    assertThat(sessionCount(issued.sessionId())).isZero();
  }

  @Test
  void throttleNoUpdateBranchRejectsConcurrentHardDeleteLogout() {
    SessionService.IssuedSession issued = createUserAndSession("sess_no_upd_logout");
    sessionService.setVerifyRaceHook(
        willTouch -> {
          assertThat(willTouch).isFalse();
          sessionService.revoke(issued.sessionId());
        });

    assertThat(sessionService.verify(issued.rawToken())).isEmpty();
    assertThat(sessionCount(issued.sessionId())).isZero();
  }

  @Test
  void conditionalUpdateBranchRejectsIdleAndAbsoluteExpiryAndHandlesConcurrentRefresh()
      throws Exception {
    // 1. Idle expiry crosses between SELECT and UPDATE -> UPDATE affects 0 rows, session deleted.
    SessionService.IssuedSession sIdle = createUserAndSession("sess_upd_idle");
    jdbc.update(
        "UPDATE nexora.user_session SET last_seen_at = clock_timestamp() - interval '4 minutes 50 seconds' WHERE id = ?",
        sIdle.sessionId());
    sessionService.setVerifyRaceHook(
        willTouch -> {
          assertThat(willTouch).isTrue();
          jdbc.update(
              "UPDATE nexora.user_session SET last_seen_at = clock_timestamp() - interval '6 minutes' WHERE id = ?",
              sIdle.sessionId());
        });
    assertThat(sessionService.verify(sIdle.rawToken())).isEmpty();
    assertThat(sessionCount(sIdle.sessionId())).isZero();

    // 2. Absolute expiry crosses between SELECT and UPDATE -> UPDATE affects 0 rows, session
    // deleted.
    SessionService.IssuedSession sAbs = createUserAndSession("sess_upd_abs");
    jdbc.update(
        "UPDATE nexora.user_session SET last_seen_at = clock_timestamp() - interval '90 seconds' WHERE id = ?",
        sAbs.sessionId());
    sessionService.setVerifyRaceHook(
        willTouch -> {
          assertThat(willTouch).isTrue();
          jdbc.update(
              "UPDATE nexora.user_session SET created_at = clock_timestamp() - interval '3 hours', expires_at = clock_timestamp() - interval '1 second' WHERE id = ?",
              sAbs.sessionId());
        });
    assertThat(sessionService.verify(sAbs.rawToken())).isEmpty();
    assertThat(sessionCount(sAbs.sessionId())).isZero();

    // 3. Concurrent peer request wins the 60s touch while Thread A waits before UPDATE -> Thread A
    // still authenticates via Decision Point B and does not fail or overwrite cleanly refreshed
    // state.
    SessionService.IssuedSession sConc = createUserAndSession("sess_upd_conc");
    jdbc.update(
        "UPDATE nexora.user_session SET last_seen_at = clock_timestamp() - interval '90 seconds' WHERE id = ?",
        sConc.sessionId());
    CountDownLatch threadAPaused = new CountDownLatch(1);
    CountDownLatch peerFinished = new CountDownLatch(1);
    sessionService.setVerifyRaceHook(
        willTouch -> {
          if (willTouch) {
            sessionService.setVerifyRaceHook(null);
            threadAPaused.countDown();
            try {
              peerFinished.await(10, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
              Thread.currentThread().interrupt();
            }
          }
        });

    ExecutorService pool = Executors.newSingleThreadExecutor();
    try {
      Future<Optional<AuthenticatedUser>> threadAFuture =
          pool.submit(() -> sessionService.verify(sConc.rawToken()));
      assertThat(threadAPaused.await(10, TimeUnit.SECONDS)).isTrue();

      Optional<AuthenticatedUser> peerResult = sessionService.verify(sConc.rawToken());
      assertThat(peerResult).isPresent();
      peerFinished.countDown();

      assertThat(threadAFuture.get(10, TimeUnit.SECONDS)).isPresent();
      assertThat(sessionCount(sConc.sessionId())).isEqualTo(1);
    } finally {
      pool.shutdownNow();
    }
  }

  private SessionService.IssuedSession createUserAndSession(String username) {
    UUID userId = UUID.randomUUID();
    jdbc.update(
        "INSERT INTO nexora.user_account (id, username, display_name, password_hash)"
            + " VALUES (?, ?, ?, 'not-used')",
        userId,
        username,
        "Display " + username);
    UserAccount account =
        new UserAccount(userId, username, "Display " + username, "not-used", Instant.now());
    return sessionService.issue(account);
  }

  private int sessionCount(UUID sessionId) {
    Integer count =
        jdbc.queryForObject(
            "SELECT count(*) FROM nexora.user_session WHERE id = ?", Integer.class, sessionId);
    return count == null ? 0 : count;
  }
}

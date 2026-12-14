package dev.vouchwire.worker.delivery;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.vouchwire.worker.DeliveryWorkerApplication;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

@SpringBootTest(
    classes = {DeliveryWorkerApplication.class, DeliveryWorkerLifecycleIT.ExecutorHarness.class},
    properties = {
      "vouchwire.delivery.retry.base-delay=5s",
      "vouchwire.delivery.retry.cap=1m",
      "vouchwire.delivery.lease.duration=15s",
      "vouchwire.delivery.http.dns-timeout=1s",
      "vouchwire.delivery.http.connect-timeout=2s",
      "vouchwire.delivery.http.response-timeout=3s",
      "vouchwire.delivery.http.attempt-timeout=5s",
      "vouchwire.delivery.worker.enabled=true",
      "vouchwire.delivery.worker.concurrency=2",
      "vouchwire.delivery.worker.poll-interval=30ms",
      "vouchwire.delivery.worker.reap-interval=60ms",
      "vouchwire.delivery.worker.reap-batch-size=20",
      "vouchwire.delivery.worker.shutdown-timeout=600ms"
    })
@Testcontainers
class DeliveryWorkerLifecycleIT {

  @Container
  private static final PostgreSQLContainer<?> POSTGRES =
      new PostgreSQLContainer<>("postgres:17-alpine");

  private static final AtomicReference<DeliveryExecutor> DELEGATE =
      new AtomicReference<>(delivery -> DeliveryResult.success(200, 1));
  private static final AtomicInteger SEQ = new AtomicInteger();

  @DynamicPropertySource
  static void databaseProperties(DynamicPropertyRegistry registry) {
    registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
    registry.add("spring.datasource.username", POSTGRES::getUsername);
    registry.add("spring.datasource.password", POSTGRES::getPassword);
  }

  @TestConfiguration(proxyBeanMethods = false)
  static class ExecutorHarness {
    @Bean
    @Primary
    DeliveryExecutor testDeliveryExecutor() {
      return delivery -> DELEGATE.get().execute(delivery);
    }
  }

  @Autowired private JdbcTemplate jdbc;
  @Autowired private DeliveryWorkerCoordinator coordinator;
  @Autowired private DeliveryWorkerProperties workerProperties;
  @Autowired private DeliveryRetryProperties retryProperties;
  @Autowired private DeliveryLeaseProperties leaseProperties;

  @BeforeEach
  void resetAndEnsureRunning() {
    coordinator.stop();
    DELEGATE.set(delivery -> DeliveryResult.success(200, 1));
    jdbc.execute(
        """
        TRUNCATE nexora.delivery_attempt, nexora.delivery, nexora.event_idempotency,
                 nexora.event, nexora.endpoint, nexora.subscription, nexora.endpoint_secret,
                 nexora.api_key, nexora.audit_event, nexora.workspace_member,
                 nexora.user_session, nexora.application, nexora.workspace,
                 nexora.user_account CASCADE
        """);
  }

  @AfterEach
  void stopCoordinator() {
    coordinator.stop();
  }

  @Test
  void springBootWiresPropertiesAndLifecycleBeans() {
    assertThat(workerProperties.enabled()).isTrue();
    assertThat(workerProperties.concurrency()).isEqualTo(2);
    assertThat(retryProperties.baseDelay()).isEqualTo(Duration.ofSeconds(5));
    assertThat(leaseProperties.duration()).isEqualTo(Duration.ofSeconds(15));

    coordinator.start();
    assertThat(coordinator.isRunning()).isTrue();
    coordinator.stop();
    assertThat(coordinator.isRunning()).isFalse();
  }

  @Test
  void executesClaimedDeliveriesWithBoundedConcurrency() throws Exception {
    int total = 6;
    AtomicInteger active = new AtomicInteger(0);
    AtomicInteger maxActive = new AtomicInteger(0);
    CountDownLatch twoConcurrent = new CountDownLatch(2);
    CountDownLatch releaseGate = new CountDownLatch(1);

    DELEGATE.set(
        delivery -> {
          int nowActive = active.incrementAndGet();
          maxActive.accumulateAndGet(nowActive, Math::max);
          twoConcurrent.countDown();
          try {
            releaseGate.await(5, TimeUnit.SECONDS);
          } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
          } finally {
            active.decrementAndGet();
          }
          return DeliveryResult.success(202, 5);
        });

    for (int i = 0; i < total; i++) {
      seedDelivery(8);
    }

    coordinator.start();
    assertThat(twoConcurrent.await(5, TimeUnit.SECONDS)).isTrue();
    Thread.sleep(100);
    assertThat(maxActive.get()).isEqualTo(2);
    assertThat(coordinator.snapshot().inFlight()).isLessThanOrEqualTo(2);

    releaseGate.countDown();
    awaitCondition(() -> countDeliveriesByStatus("SUCCEEDED") == total, Duration.ofSeconds(10));

    assertThat(maxActive.get()).isEqualTo(2);
    assertThat(countDeliveriesByStatus("SUCCEEDED")).isEqualTo(total);
  }

  @Test
  void executorFailureTriggersRetryAndSubsequentSuccess() throws Exception {
    UUID deliveryId = seedDelivery(8);
    AtomicInteger attempts = new AtomicInteger(0);
    DELEGATE.set(
        delivery -> {
          if (attempts.incrementAndGet() == 1) {
            throw new IllegalStateException("simulated executor failure");
          }
          return DeliveryResult.success(200, 7);
        });

    coordinator.start();
    awaitCondition(
        () -> attempts.get() >= 1 && "PENDING".equals(statusOf(deliveryId)), Duration.ofSeconds(5));
    assertThat(deliveryRow(deliveryId).get("last_error_category")).isEqualTo("EXECUTOR_ERROR");

    // Fast-forward retry window for deterministic test completion.
    jdbc.update(
        "UPDATE nexora.delivery SET next_attempt_at = now() - interval '1 second' WHERE id = ?",
        deliveryId);
    awaitCondition(() -> "SUCCEEDED".equals(statusOf(deliveryId)), Duration.ofSeconds(5));

    assertThat(attempts.get()).isEqualTo(2);
    assertThat(outcomesOf(deliveryId))
        .containsExactly("CLAIM_RESULT", "FAILED", "CLAIM_RESULT", "SUCCEEDED");
  }

  @Test
  void periodicReaperRecoversExpiredLeaseAndLateResultBecomesLateSend() throws Exception {
    UUID deliveryId = seedDelivery(8);
    AtomicInteger attempts = new AtomicInteger(0);
    CountDownLatch attemptOneFinishedWait = new CountDownLatch(1);
    AtomicBoolean attemptOneMayReturn = new AtomicBoolean(false);

    DELEGATE.set(
        delivery -> {
          int attempt = attempts.incrementAndGet();
          if (attempt == 1) {
            // Simulate lease expiry while attempt 1 is stuck in execution.
            jdbc.update(
                "UPDATE nexora.delivery SET lease_expires_at = now() - interval '1 second'"
                    + " WHERE id = ?",
                delivery.deliveryId());
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
            while (!attemptOneMayReturn.get() && System.nanoTime() < deadline) {
              try {
                Thread.sleep(20);
              } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                break;
              }
            }
            attemptOneFinishedWait.countDown();
            return DeliveryResult.success(200, 120);
          }
          try {
            attemptOneFinishedWait.await(5, TimeUnit.SECONDS);
          } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
          }
          return DeliveryResult.success(200, 10);
        });

    coordinator.start();

    // Wait for background reaperThread to transition expired lease to PENDING with ABANDONED.
    awaitCondition(
        () ->
            outcomesOf(deliveryId).contains("ABANDONED") && "PENDING".equals(statusOf(deliveryId)),
        Duration.ofSeconds(5));

    // Pause attempt 2 schedule momentarily while attempt 1 finishes and records LATE_SEND.
    jdbc.update(
        "UPDATE nexora.delivery SET next_attempt_at = now() + interval '10 seconds' WHERE id = ?",
        deliveryId);
    attemptOneMayReturn.set(true);
    assertThat(attemptOneFinishedWait.await(5, TimeUnit.SECONDS)).isTrue();
    awaitCondition(() -> outcomesOf(deliveryId).contains("LATE_SEND"), Duration.ofSeconds(5));

    // Release attempt 2 and verify clean completion.
    jdbc.update(
        "UPDATE nexora.delivery SET next_attempt_at = now() - interval '1 second' WHERE id = ?",
        deliveryId);
    awaitCondition(() -> "SUCCEEDED".equals(statusOf(deliveryId)), Duration.ofSeconds(5));

    assertThat(outcomesOf(deliveryId))
        .containsExactlyInAnyOrder(
            "CLAIM_RESULT", "ABANDONED", "LATE_SEND", "CLAIM_RESULT", "SUCCEEDED");
    assertThat(((Number) deliveryRow(deliveryId).get("attempt_count")).intValue()).isEqualTo(2);
    assertThat(((Number) deliveryRow(deliveryId).get("claim_version")).intValue()).isEqualTo(2);
  }

  @Test
  void gracefulShutdownDrainsInFlightExecutionBeforeStopping() throws Exception {
    UUID deliveryId = seedDelivery(8);
    CountDownLatch started = new CountDownLatch(1);
    DELEGATE.set(
        delivery -> {
          started.countDown();
          try {
            Thread.sleep(200);
          } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return DeliveryResult.failure(null, 0, "INTERRUPTED");
          }
          return DeliveryResult.success(204, 200);
        });

    coordinator.start();
    assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();

    coordinator.stop();

    assertThat(coordinator.isRunning()).isFalse();
    assertThat(coordinator.snapshot().inFlight()).isZero();
    assertThat(statusOf(deliveryId)).isEqualTo("SUCCEEDED");
    assertThat(outcomesOf(deliveryId)).containsExactly("CLAIM_RESULT", "SUCCEEDED");
  }

  @Test
  void forcedShutdownInterruptsHungExecutionWithoutCorruptingState() throws Exception {
    UUID deliveryId = seedDelivery(8);
    CountDownLatch started = new CountDownLatch(1);
    CountDownLatch interruptedObserved = new CountDownLatch(1);
    DELEGATE.set(
        delivery -> {
          started.countDown();
          try {
            Thread.sleep(10_000);
          } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            interruptedObserved.countDown();
          }
          return DeliveryResult.success(200, 1);
        });

    coordinator.start();
    assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();

    // Shutdown timeout is 600ms; stop() will force-interrupt the 10s execution.
    coordinator.stop();

    assertThat(interruptedObserved.await(3, TimeUnit.SECONDS)).isTrue();
    assertThat(coordinator.isRunning()).isFalse();
    assertThat(statusOf(deliveryId)).isEqualTo("IN_FLIGHT");
    assertThat(outcomesOf(deliveryId)).containsExactly("CLAIM_RESULT");
  }

  @Test
  void disabledDefaultStartupWithoutExecutorDoesNotClaimOrMutateDeliveries() throws Exception {
    UUID deliveryId = seedDelivery(8);
    try (ConfigurableApplicationContext isolated =
        new SpringApplicationBuilder(DeliveryWorkerApplication.class)
            .web(WebApplicationType.NONE)
            .run(
                "--spring.datasource.url=" + POSTGRES.getJdbcUrl(),
                "--spring.datasource.username=" + POSTGRES.getUsername(),
                "--spring.datasource.password=" + POSTGRES.getPassword(),
                "--vouchwire.delivery.worker.poll-interval=30ms",
                "--vouchwire.delivery.worker.reap-interval=50ms")) {
      DeliveryWorkerProperties props = isolated.getBean(DeliveryWorkerProperties.class);
      DeliveryWorkerCoordinator isolatedCoordinator =
          isolated.getBean(DeliveryWorkerCoordinator.class);

      assertThat(isolated.isActive()).isTrue();
      assertThat(props.enabled()).isFalse();
      assertThat(isolated.getBeanProvider(DeliveryExecutor.class).getIfAvailable()).isNull();
      assertThat(isolatedCoordinator.isAutoStartup()).isFalse();
      assertThat(isolatedCoordinator.isRunning()).isFalse();

      // Even an explicit start() call must remain a safe no-op when disabled.
      isolatedCoordinator.start();
      Thread.sleep(150);

      assertThat(isolatedCoordinator.isRunning()).isFalse();
      assertThat(isolatedCoordinator.snapshot().claimed()).isZero();
    }

    Map<String, Object> row = deliveryRow(deliveryId);
    assertThat(row.get("status")).isEqualTo("PENDING");
    assertThat(((Number) row.get("attempt_count")).intValue()).isZero();
    assertThat(((Number) row.get("claim_version")).intValue()).isZero();
    assertThat(row.get("last_error_category")).isNull();
    assertThat(outcomesOf(deliveryId)).isEmpty();
  }

  @Test
  void enabledStartupWithoutExecutorFailsFastBeforeClaimingAnything() {
    UUID deliveryId = seedDelivery(8);

    assertThatThrownBy(
            () ->
                new SpringApplicationBuilder(DeliveryWorkerApplication.class)
                    .web(WebApplicationType.NONE)
                    .run(
                        "--spring.datasource.url=" + POSTGRES.getJdbcUrl(),
                        "--spring.datasource.username=" + POSTGRES.getUsername(),
                        "--spring.datasource.password=" + POSTGRES.getPassword(),
                        "--vouchwire.delivery.worker.enabled=true"))
        .hasRootCauseInstanceOf(IllegalStateException.class)
        .hasMessageContaining("DeliveryExecutor");

    Map<String, Object> row = deliveryRow(deliveryId);
    assertThat(row.get("status")).isEqualTo("PENDING");
    assertThat(((Number) row.get("attempt_count")).intValue()).isZero();
    assertThat(((Number) row.get("claim_version")).intValue()).isZero();
    assertThat(row.get("last_error_category")).isNull();
    assertThat(outcomesOf(deliveryId)).isEmpty();
  }

  @Test
  void enabledStartupWithRealExecutorProcessesQueuedDeliveryAutomatically() throws Exception {
    UUID deliveryId = seedDelivery(8);
    try (ConfigurableApplicationContext isolated =
        new SpringApplicationBuilder(DeliveryWorkerApplication.class, ExecutorHarness.class)
            .web(WebApplicationType.NONE)
            .run(
                "--spring.datasource.url=" + POSTGRES.getJdbcUrl(),
                "--spring.datasource.username=" + POSTGRES.getUsername(),
                "--spring.datasource.password=" + POSTGRES.getPassword(),
                "--vouchwire.delivery.worker.enabled=true",
                "--vouchwire.delivery.worker.poll-interval=30ms",
                "--vouchwire.delivery.worker.reap-interval=60ms",
                "--vouchwire.delivery.worker.shutdown-timeout=600ms")) {
      DeliveryWorkerCoordinator isolatedCoordinator =
          isolated.getBean(DeliveryWorkerCoordinator.class);
      assertThat(isolatedCoordinator.isRunning()).isTrue();

      awaitCondition(() -> "SUCCEEDED".equals(statusOf(deliveryId)), Duration.ofSeconds(5));
      assertThat(outcomesOf(deliveryId)).containsExactly("CLAIM_RESULT", "SUCCEEDED");
    }
  }

  private UUID seedDelivery(int maxAttempts) {
    int n = SEQ.incrementAndGet();
    UUID userId = UUID.randomUUID();
    jdbc.update(
        "INSERT INTO nexora.user_account (id, username, display_name, password_hash)"
            + " VALUES (?, ?, ?, ?)",
        userId,
        "lcworker" + n,
        "Lifecycle Worker " + n,
        "not-a-real-hash");
    UUID workspaceId = UUID.randomUUID();
    jdbc.update(
        "INSERT INTO nexora.workspace (id, name, slug, created_by) VALUES (?, ?, ?, ?)",
        workspaceId,
        "Lifecycle WS " + n,
        "lc-ws-" + n,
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
        "Lifecycle App " + n,
        "lc-app-" + n);
    UUID endpointId = UUID.randomUUID();
    jdbc.update(
        "INSERT INTO nexora.endpoint"
            + " (id, workspace_id, application_id, name, url, status, created_by)"
            + " VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?)",
        endpointId,
        workspaceId,
        applicationId,
        "Lifecycle Endpoint " + n,
        "https://example.test/hook",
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
        "worker.lifecycle",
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
    return deliveryId;
  }

  private Map<String, Object> deliveryRow(UUID deliveryId) {
    return jdbc.queryForMap("SELECT * FROM nexora.delivery WHERE id = ?", deliveryId);
  }

  private String statusOf(UUID deliveryId) {
    return jdbc.queryForObject(
        "SELECT status FROM nexora.delivery WHERE id = ?", String.class, deliveryId);
  }

  private int countDeliveriesByStatus(String status) {
    Integer count =
        jdbc.queryForObject(
            "SELECT count(*) FROM nexora.delivery WHERE status = ?", Integer.class, status);
    return count == null ? 0 : count;
  }

  private List<String> outcomesOf(UUID deliveryId) {
    return jdbc.queryForList(
        "SELECT outcome FROM nexora.delivery_attempt WHERE delivery_id = ? ORDER BY created_at ASC",
        String.class,
        deliveryId);
  }

  private static void awaitCondition(BooleanSupplier condition, Duration timeout)
      throws InterruptedException {
    long deadline = System.nanoTime() + timeout.toNanos();
    while (System.nanoTime() < deadline) {
      if (condition.getAsBoolean()) {
        return;
      }
      Thread.sleep(25);
    }
    assertThat(condition.getAsBoolean()).isTrue();
  }
}

package dev.vouchwire.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.vouchwire.api.retention.PayloadRetentionProperties;
import dev.vouchwire.api.retention.PayloadRetentionService;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.servlet.http.Cookie;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * M9-B integration verification for {@link PayloadRetentionService}, V14 partial index, lifecycle
 * exemptions, post-purge 409 PAYLOAD_PURGED guards, and concurrent transaction safety.
 */
@SpringBootTest(
    properties = {
      "vouchwire.rate-limit.ip-max-requests=10000",
      "vouchwire.rate-limit.account-max-requests=10000"
    })
@AutoConfigureMockMvc
@Testcontainers(disabledWithoutDocker = true)
class PayloadRetentionIntegrationIT {

  @Container
  static final PostgreSQLContainer<?> postgres =
      new PostgreSQLContainer<>("postgres:17-alpine")
          .withDatabaseName("nexora")
          .withUsername("nexora")
          .withPassword("nexora_test_pw");

  @DynamicPropertySource
  static void registerDataSource(DynamicPropertyRegistry registry) {
    registry.add("spring.datasource.url", postgres::getJdbcUrl);
    registry.add("spring.datasource.username", postgres::getUsername);
    registry.add("spring.datasource.password", postgres::getPassword);
  }

  @Autowired MockMvc mockMvc;
  @Autowired ObjectMapper objectMapper;
  @Autowired JdbcTemplate jdbc;
  @Autowired PlatformTransactionManager transactionManager;
  @Autowired PayloadRetentionService retentionService;
  @Autowired PayloadRetentionProperties retentionProperties;
  @Autowired MeterRegistry meterRegistry;

  @Test
  void retentionIsDisabledByDefaultAndV14IndexExists() {
    assertThat(retentionProperties.enabled()).isFalse();
    assertThat(retentionProperties.payloadDays()).isEqualTo(90);

    Integer idxCount =
        jdbc.queryForObject(
            "SELECT count(*) FROM pg_indexes WHERE schemaname = 'nexora' AND tablename = 'event' AND indexname = 'ix_event_unpurged_received'",
            Integer.class);
    assertThat(idxCount).isEqualTo(1);
  }

  @Test
  void boundedPurgeRespectsExemptionsPreservesLineageAndBlocksRetryReplay() throws Exception {
    Cookie session = registerUser("retowner_" + shortId());
    UUID workspaceId = createWorkspace(session, "Retention WS " + shortId());
    UUID appId = createApplication(session, workspaceId, "Retention App");
    UUID endpointId = createEndpoint(session, workspaceId, appId, "https://example.com/hook");

    Instant now = Instant.now();
    Instant expiredAt = now.minus(95, ChronoUnit.DAYS);
    Instant expiredHorizon = expiredAt.plus(24, ChronoUnit.HOURS);

    // 3 eligible expired terminal events
    UUID eligible1 = insertEvent(workspaceId, appId, expiredAt, expiredHorizon);
    UUID delEligible1 = insertDelivery(workspaceId, appId, eligible1, endpointId, "FAILED");
    insertAttempt(workspaceId, appId, delEligible1, "FAILED");

    UUID eligible2 = insertEvent(workspaceId, appId, expiredAt.minusSeconds(10), expiredHorizon);
    insertDelivery(workspaceId, appId, eligible2, endpointId, "SUCCEEDED");

    UUID eligible3 = insertEvent(workspaceId, appId, expiredAt.minusSeconds(20), expiredHorizon);
    insertDelivery(workspaceId, appId, eligible3, endpointId, "FAILED");

    // Exempt 1: active PENDING delivery
    UUID pendingEvent = insertEvent(workspaceId, appId, expiredAt, expiredHorizon);
    UUID pendingDelivery = insertDelivery(workspaceId, appId, pendingEvent, endpointId, "PENDING");

    // Exempt 2: active IN_FLIGHT delivery
    UUID inFlightEvent = insertEvent(workspaceId, appId, expiredAt, expiredHorizon);
    insertDelivery(workspaceId, appId, inFlightEvent, endpointId, "IN_FLIGHT");

    // Exempt 3: unexpired retry_horizon_at (within 72h of received_at)
    UUID futureHorizonEvent =
        insertEvent(
            workspaceId, appId, now.minus(2, ChronoUnit.DAYS), now.plus(1, ChronoUnit.HOURS));
    insertDelivery(workspaceId, appId, futureHorizonEvent, endpointId, "FAILED");

    // Run bounded purge with batchSize=2 -> 2 batches for 3 eligible events
    PayloadRetentionService.RetentionRunResult result =
        retentionService.purgeExpiredPayloads(90, 2);
    assertThat(result.purgedEvents()).isEqualTo(3);
    assertThat(result.batchesExecuted()).isEqualTo(2);
    assertThat(result.hitRunCap()).isFalse();

    // Idempotent re-run purges 0
    PayloadRetentionService.RetentionRunResult rerun = retentionService.purgeExpiredPayloads(90, 2);
    assertThat(rerun.purgedEvents()).isZero();

    // Verify metadata, delivery, and attempt lineage preserved on eligible1
    Integer purgedCount =
        jdbc.queryForObject(
            "SELECT count(*) FROM nexora.event WHERE id IN (?, ?, ?) AND payload IS NULL AND payload_purged_at IS NOT NULL AND payload_size_bytes > 0",
            Integer.class,
            eligible1,
            eligible2,
            eligible3);
    assertThat(purgedCount).isEqualTo(3);

    Integer attemptCount =
        jdbc.queryForObject(
            "SELECT count(*) FROM nexora.delivery_attempt WHERE delivery_id = ?",
            Integer.class,
            delEligible1);
    assertThat(attemptCount).isEqualTo(1);

    // Verify exempted events retain payloads
    Integer unpurgedCount =
        jdbc.queryForObject(
            "SELECT count(*) FROM nexora.event WHERE id IN (?, ?, ?) AND payload IS NOT NULL AND payload_purged_at IS NULL",
            Integer.class,
            pendingEvent,
            inFlightEvent,
            futureHorizonEvent);
    assertThat(unpurgedCount).isEqualTo(3);

    // Verify replay on purged event returns 409 PAYLOAD_PURGED
    mockMvc
        .perform(
            post(
                    "/api/v1/workspaces/{w}/applications/{a}/deliveries/{d}/replay",
                    workspaceId,
                    appId,
                    delEligible1)
                .cookie(session)
                .with(csrf()))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("PAYLOAD_PURGED"));

    // Defense-in-depth: even if an event had payload_purged_at stamped while retry_horizon_at >
    // now,
    // retryDelivery must return 409 PAYLOAD_PURGED.
    UUID syntheticPurgedPending =
        insertEvent(
            workspaceId, appId, now.minus(1, ChronoUnit.HOURS), now.plus(2, ChronoUnit.HOURS));
    UUID syntheticDelivery =
        insertDelivery(workspaceId, appId, syntheticPurgedPending, endpointId, "PENDING");
    jdbc.update(
        "UPDATE nexora.event SET payload = NULL, payload_purged_at = clock_timestamp() WHERE id = ?",
        syntheticPurgedPending);

    mockMvc
        .perform(
            post(
                    "/api/v1/workspaces/{w}/applications/{a}/deliveries/{d}/retry",
                    workspaceId,
                    appId,
                    syntheticDelivery)
                .cookie(session)
                .with(csrf()))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("PAYLOAD_PURGED"));

    // Clean up pendingDelivery reference check
    assertThat(pendingDelivery).isNotNull();
    assertThat(meterRegistry.get("vouchwire_retention_purged_events_total").counter().count())
        .isGreaterThanOrEqualTo(3.0);
  }

  @Test
  void concurrentLockOnEventSkipsLockedRowWithoutDeadlock() throws Exception {
    Cookie session = registerUser("retconc_" + shortId());
    UUID workspaceId = createWorkspace(session, "Concurrent WS " + shortId());
    UUID appId = createApplication(session, workspaceId, "Concurrent App");
    UUID endpointId = createEndpoint(session, workspaceId, appId, "https://example.com/conc");

    Instant expiredAt = Instant.now().minus(95, ChronoUnit.DAYS);
    Instant expiredHorizon = expiredAt.plus(24, ChronoUnit.HOURS);

    UUID lockedEvent = insertEvent(workspaceId, appId, expiredAt, expiredHorizon);
    insertDelivery(workspaceId, appId, lockedEvent, endpointId, "SUCCEEDED");
    UUID unlockedEvent = insertEvent(workspaceId, appId, expiredAt.minusSeconds(5), expiredHorizon);
    insertDelivery(workspaceId, appId, unlockedEvent, endpointId, "SUCCEEDED");

    CountDownLatch lockAcquired = new CountDownLatch(1);
    CountDownLatch releaseLock = new CountDownLatch(1);
    ExecutorService pool = Executors.newSingleThreadExecutor();

    try {
      Future<?> locker =
          pool.submit(
              () ->
                  new TransactionTemplate(transactionManager)
                      .executeWithoutResult(
                          status -> {
                            jdbc.queryForObject(
                                "SELECT id FROM nexora.event WHERE id = ? FOR UPDATE",
                                UUID.class,
                                lockedEvent);
                            lockAcquired.countDown();
                            try {
                              releaseLock.await(10, TimeUnit.SECONDS);
                            } catch (InterruptedException e) {
                              Thread.currentThread().interrupt();
                            }
                          }));

      assertThat(lockAcquired.await(5, TimeUnit.SECONDS)).isTrue();

      // Retention skips the locked row cleanly and purges the unlocked row
      PayloadRetentionService.RetentionRunResult result =
          retentionService.purgeExpiredPayloads(90, 50);
      assertThat(result.purgedEvents()).isGreaterThanOrEqualTo(1);

      Integer unlockedPurged =
          jdbc.queryForObject(
              "SELECT count(*) FROM nexora.event WHERE id = ? AND payload_purged_at IS NOT NULL",
              Integer.class,
              unlockedEvent);
      assertThat(unlockedPurged).isEqualTo(1);

      Integer lockedStillUnpurged =
          jdbc.queryForObject(
              "SELECT count(*) FROM nexora.event WHERE id = ? AND payload_purged_at IS NULL",
              Integer.class,
              lockedEvent);
      assertThat(lockedStillUnpurged).isEqualTo(1);

      releaseLock.countDown();
      locker.get(5, TimeUnit.SECONDS);

      // Once lock is released, subsequent run purges the previously locked event
      PayloadRetentionService.RetentionRunResult afterRelease =
          retentionService.purgeExpiredPayloads(90, 50);
      assertThat(afterRelease.purgedEvents()).isEqualTo(1);
    } finally {
      releaseLock.countDown();
      pool.shutdownNow();
    }
  }

  @Test
  void concurrentRetentionVsWorkerClaimAndFinalizationPreservesPayloadUntilTerminal()
      throws Exception {
    Cookie session = registerUser("retworker_" + shortId());
    UUID workspaceId = createWorkspace(session, "Worker Race WS " + shortId());
    UUID appId = createApplication(session, workspaceId, "Worker Race App");
    UUID endpointId = createEndpoint(session, workspaceId, appId, "https://example.com/wrace");

    Instant expiredAt = Instant.now().minus(95, ChronoUnit.DAYS);
    Instant expiredHorizon = expiredAt.plus(24, ChronoUnit.HOURS);

    UUID activeEvent = insertEvent(workspaceId, appId, expiredAt, expiredHorizon);
    UUID activeDelivery = insertDelivery(workspaceId, appId, activeEvent, endpointId, "PENDING");
    UUID terminalEvent =
        insertEvent(workspaceId, appId, expiredAt.minusSeconds(10), expiredHorizon);
    insertDelivery(workspaceId, appId, terminalEvent, endpointId, "SUCCEEDED");

    CountDownLatch claimedInFlightGate = new CountDownLatch(1);
    CountDownLatch retentionCompletedGate = new CountDownLatch(1);
    ExecutorService pool = Executors.newFixedThreadPool(2);
    try {
      Future<PayloadRetentionService.RetentionRunResult> retentionFuture =
          pool.submit(
              () -> {
                assertThat(claimedInFlightGate.await(10, TimeUnit.SECONDS)).isTrue();
                try {
                  return retentionService.purgeExpiredPayloads(90, 10);
                } finally {
                  retentionCompletedGate.countDown();
                }
              });

      Future<byte[]> workerFuture =
          pool.submit(
              () -> {
                byte[] claimedPayload =
                    new TransactionTemplate(transactionManager)
                        .execute(
                            status -> {
                              UUID claimedId =
                                  jdbc.queryForObject(
                                      """
                                      UPDATE nexora.delivery
                                         SET status = 'IN_FLIGHT',
                                             claimed_at = clock_timestamp(),
                                             lease_expires_at = clock_timestamp() + interval '60 seconds',
                                             claim_version = claim_version + 1
                                       WHERE id = (
                                         SELECT id FROM nexora.delivery
                                          WHERE id = ? AND status = 'PENDING'
                                          FOR UPDATE SKIP LOCKED
                                       )
                                      RETURNING id
                                      """,
                                      UUID.class,
                                      activeDelivery);
                              assertThat(claimedId).isEqualTo(activeDelivery);
                              return jdbc.queryForObject(
                                  "SELECT payload FROM nexora.event WHERE id = ?",
                                  byte[].class,
                                  activeEvent);
                            });

                // Hold in-flight state until retention has executed its bounded pass
                claimedInFlightGate.countDown();
                assertThat(retentionCompletedGate.await(10, TimeUnit.SECONDS)).isTrue();

                // Simulate outbound HTTP execution and finalization
                new TransactionTemplate(transactionManager)
                    .executeWithoutResult(
                        status -> {
                          jdbc.update(
                              """
                              UPDATE nexora.delivery
                                 SET status = 'SUCCEEDED',
                                     claimed_at = NULL,
                                     lease_expires_at = NULL,
                                     last_status_code = 200
                               WHERE id = ? AND status = 'IN_FLIGHT'
                              """,
                              activeDelivery);
                          insertAttempt(workspaceId, appId, activeDelivery, "SUCCEEDED");
                        });
                return claimedPayload;
              });

      PayloadRetentionService.RetentionRunResult retentionRes =
          retentionFuture.get(15, TimeUnit.SECONDS);
      byte[] workerPayload = workerFuture.get(15, TimeUnit.SECONDS);

      assertThat(workerPayload).isNotNull();
      assertThat(workerPayload.length).isGreaterThan(0);
      assertThat(retentionRes.purgedEvents()).isEqualTo(1);

      // Once finalized SUCCEEDED, a subsequent retention run purges the now-terminal event
      PayloadRetentionService.RetentionRunResult followUp =
          retentionService.purgeExpiredPayloads(90, 10);
      assertThat(followUp.purgedEvents()).isEqualTo(1);

      Integer activeNowPurged =
          jdbc.queryForObject(
              "SELECT count(*) FROM nexora.event WHERE id = ? AND payload IS NULL AND payload_purged_at IS NOT NULL",
              Integer.class,
              activeEvent);
      assertThat(activeNowPurged).isEqualTo(1);
    } finally {
      pool.shutdownNow();
    }
  }

  @Test
  void concurrentRetentionVsOperationsRetryAndReplayHasNoDeadlocksOrCorruptState()
      throws Exception {
    Cookie session = registerUser("retops_" + shortId());
    UUID workspaceId = createWorkspace(session, "Ops Race WS " + shortId());
    UUID appId = createApplication(session, workspaceId, "Ops Race App");
    UUID endpointId = createEndpoint(session, workspaceId, appId, "https://example.com/opsrace");

    Instant now = Instant.now();
    Instant expiredAt = now.minus(95, ChronoUnit.DAYS);
    Instant expiredHorizon = expiredAt.plus(24, ChronoUnit.HOURS);

    UUID expiredTerminalEvent = insertEvent(workspaceId, appId, expiredAt, expiredHorizon);
    UUID expiredFailedDelivery =
        insertDelivery(workspaceId, appId, expiredTerminalEvent, endpointId, "FAILED");
    insertAttempt(workspaceId, appId, expiredFailedDelivery, "FAILED");

    UUID activePendingEvent =
        insertEvent(
            workspaceId, appId, now.minus(1, ChronoUnit.HOURS), now.plus(2, ChronoUnit.HOURS));
    UUID activePendingDelivery =
        insertDelivery(workspaceId, appId, activePendingEvent, endpointId, "PENDING");

    CountDownLatch startGate = new CountDownLatch(1);
    ExecutorService pool = Executors.newFixedThreadPool(3);
    try {
      Future<PayloadRetentionService.RetentionRunResult> retentionFuture =
          pool.submit(
              () -> {
                startGate.await(5, TimeUnit.SECONDS);
                return retentionService.purgeExpiredPayloads(90, 10);
              });

      Future<Integer> replayFuture =
          pool.submit(
              () -> {
                startGate.await(5, TimeUnit.SECONDS);
                MvcResult res =
                    mockMvc
                        .perform(
                            post(
                                    "/api/v1/workspaces/{w}/applications/{a}/deliveries/{d}/replay",
                                    workspaceId,
                                    appId,
                                    expiredFailedDelivery)
                                .cookie(session)
                                .with(csrf()))
                        .andReturn();
                return res.getResponse().getStatus();
              });

      Future<Integer> retryFuture =
          pool.submit(
              () -> {
                startGate.await(5, TimeUnit.SECONDS);
                MvcResult res =
                    mockMvc
                        .perform(
                            post(
                                    "/api/v1/workspaces/{w}/applications/{a}/deliveries/{d}/retry",
                                    workspaceId,
                                    appId,
                                    activePendingDelivery)
                                .cookie(session)
                                .with(csrf()))
                        .andReturn();
                return res.getResponse().getStatus();
              });

      startGate.countDown();
      PayloadRetentionService.RetentionRunResult retentionRes =
          retentionFuture.get(10, TimeUnit.SECONDS);
      int replayStatus = replayFuture.get(10, TimeUnit.SECONDS);
      int retryStatus = retryFuture.get(10, TimeUnit.SECONDS);

      assertThat(retentionRes.purgedEvents()).isGreaterThanOrEqualTo(1);
      assertThat(replayStatus).isEqualTo(409);
      assertThat(retryStatus).isEqualTo(200);

      // Active pending event was NOT purged; expired terminal event WAS purged with attempt
      // preserved
      Integer pendingUnpurged =
          jdbc.queryForObject(
              "SELECT count(*) FROM nexora.event WHERE id = ? AND payload IS NOT NULL AND payload_purged_at IS NULL",
              Integer.class,
              activePendingEvent);
      assertThat(pendingUnpurged).isEqualTo(1);

      Integer attemptPreserved =
          jdbc.queryForObject(
              "SELECT count(*) FROM nexora.delivery_attempt WHERE delivery_id = ?",
              Integer.class,
              expiredFailedDelivery);
      assertThat(attemptPreserved).isEqualTo(1);
    } finally {
      pool.shutdownNow();
    }
  }

  private UUID insertEvent(
      UUID workspaceId, UUID applicationId, Instant receivedAt, Instant retryHorizonAt)
      throws Exception {
    UUID id = UUID.randomUUID();
    byte[] bytes = ("{\"event\":\"" + id + "\"}").getBytes(StandardCharsets.UTF_8);
    String sha256 = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    jdbc.update(
        """
        INSERT INTO nexora.event
          (id, workspace_id, application_id, event_type, received_at, retry_horizon_at,
           payload_size_bytes, payload_sha256, payload, content_type)
        VALUES (?, ?, ?, 'invoice.paid', ?, ?, ?, ?, ?, 'application/json')
        """,
        id,
        workspaceId,
        applicationId,
        Timestamp.from(receivedAt),
        Timestamp.from(retryHorizonAt),
        bytes.length,
        sha256,
        bytes);
    return id;
  }

  private UUID insertDelivery(
      UUID workspaceId, UUID applicationId, UUID eventId, UUID endpointId, String status) {
    UUID id = UUID.randomUUID();
    Instant now = Instant.now();
    if ("IN_FLIGHT".equals(status)) {
      jdbc.update(
          """
          INSERT INTO nexora.delivery
            (id, workspace_id, application_id, event_id, endpoint_id, status, attempt_count,
             max_attempts, next_attempt_at, claimed_at, claim_version, lease_expires_at)
          VALUES (?, ?, ?, ?, ?, 'IN_FLIGHT', 1, 8, ?, ?, 1, ?)
          """,
          id,
          workspaceId,
          applicationId,
          eventId,
          endpointId,
          Timestamp.from(now),
          Timestamp.from(now),
          Timestamp.from(now.plusSeconds(60)));
    } else {
      jdbc.update(
          """
          INSERT INTO nexora.delivery
            (id, workspace_id, application_id, event_id, endpoint_id, status, attempt_count,
             max_attempts, next_attempt_at)
          VALUES (?, ?, ?, ?, ?, ?, 1, 8, ?)
          """,
          id,
          workspaceId,
          applicationId,
          eventId,
          endpointId,
          status,
          Timestamp.from(now));
    }
    return id;
  }

  private void insertAttempt(
      UUID workspaceId, UUID applicationId, UUID deliveryId, String outcome) {
    Instant now = Instant.now();
    jdbc.update(
        """
        INSERT INTO nexora.delivery_attempt
          (id, workspace_id, application_id, delivery_id, attempt_number, claim_version,
           claimed_at, finished_at, outcome, status_code, latency_ms)
        VALUES (?, ?, ?, ?, 1, 1, ?, ?, ?, 500, 42)
        """,
        UUID.randomUUID(),
        workspaceId,
        applicationId,
        deliveryId,
        Timestamp.from(now.minusSeconds(2)),
        Timestamp.from(now),
        outcome);
  }

  private Cookie registerUser(String username) throws Exception {
    MvcResult res =
        mockMvc
            .perform(
                post("/api/v1/auth/register")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        """
                        {"username":"%s","displayName":"Retention Test","password":"Str0ng!RetentionPass"}
                        """
                            .formatted(username)))
            .andExpect(status().isCreated())
            .andReturn();
    return res.getResponse().getCookie("vouchwire_session");
  }

  private UUID createWorkspace(Cookie session, String name) throws Exception {
    MvcResult res =
        mockMvc
            .perform(
                post("/api/v1/workspaces")
                    .cookie(session)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        """
                        {"name":"%s","slug":"ws-%s"}
                        """
                            .formatted(name, shortId())))
            .andExpect(status().isCreated())
            .andReturn();
    JsonNode node = objectMapper.readTree(res.getResponse().getContentAsString());
    JsonNode idNode = node.has("endpoint") ? node.get("endpoint").get("id") : node.get("id");
    return UUID.fromString(idNode.asText());
  }

  private UUID createApplication(Cookie session, UUID workspaceId, String name) throws Exception {
    MvcResult res =
        mockMvc
            .perform(
                post("/api/v1/workspaces/{w}/applications", workspaceId)
                    .cookie(session)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        """
                        {"name":"%s","slug":"app-%s"}
                        """
                            .formatted(name, shortId())))
            .andExpect(status().isCreated())
            .andReturn();
    JsonNode node = objectMapper.readTree(res.getResponse().getContentAsString());
    JsonNode idNode = node.has("endpoint") ? node.get("endpoint").get("id") : node.get("id");
    return UUID.fromString(idNode.asText());
  }

  private UUID createEndpoint(Cookie session, UUID workspaceId, UUID appId, String url)
      throws Exception {
    MvcResult res =
        mockMvc
            .perform(
                post("/api/v1/workspaces/{w}/applications/{a}/endpoints", workspaceId, appId)
                    .cookie(session)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        """
                        {"name":"Retention Endpoint","url":"%s"}
                        """
                            .formatted(url)))
            .andExpect(status().isCreated())
            .andReturn();
    JsonNode node = objectMapper.readTree(res.getResponse().getContentAsString());
    JsonNode idNode = node.has("endpoint") ? node.get("endpoint").get("id") : node.get("id");
    return UUID.fromString(idNode.asText());
  }

  private static String shortId() {
    return UUID.randomUUID().toString().substring(0, 8);
  }
}

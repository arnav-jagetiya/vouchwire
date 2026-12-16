package dev.vouchwire.api.operations;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.vouchwire.api.operations.OperationsService.ApplicationSummaryView;
import dev.vouchwire.api.operations.OperationsService.HourlyDeliveryBucketView;
import dev.vouchwire.api.operations.OperationsService.WorkspaceSummaryView;
import dev.vouchwire.api.session.AuthenticatedUser;
import dev.vouchwire.api.shared.api.ApiException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Signal Loom Batch 1 verification for 24-hour UTC delivery telemetry buckets, transaction snapshot
 * consistency, lifecycle-only classification, replay handling, tenant isolation, DST/midnight
 * boundaries, and PostgreSQL index plans.
 */
@SpringBootTest(
    properties = {
      "vouchwire.rate-limit.ip-max-requests=10000",
      "vouchwire.rate-limit.account-max-requests=10000"
    })
@AutoConfigureMockMvc
@Testcontainers
class OperationsTelemetryIntegrationIT {

  @Container
  private static final PostgreSQLContainer<?> POSTGRES =
      new PostgreSQLContainer<>("postgres:17-alpine");

  @DynamicPropertySource
  static void databaseProperties(DynamicPropertyRegistry registry) {
    registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
    registry.add("spring.datasource.username", POSTGRES::getUsername);
    registry.add("spring.datasource.password", POSTGRES::getPassword);
  }

  @Autowired private MockMvc mockMvc;
  @Autowired private ObjectMapper objectMapper;
  @Autowired private JdbcTemplate jdbc;
  @Autowired private OperationsService operations;
  @Autowired private TransactionTemplate transactionTemplate;

  @Test
  void emptyWorkspaceAndApplicationReturn24ContiguousUtcZeroBucketsWithoutAbandonedField()
      throws Exception {
    String owner = register("tel_empty_owner");
    UUID wsId = UUID.fromString(createWorkspace(owner, "Empty Tel", "empty-tel"));
    UUID appId = UUID.fromString(createApplication(owner, wsId.toString(), "empty-app"));

    MvcResult wsRes =
        mockMvc
            .perform(get("/api/v1/workspaces/" + wsId + "/summary").cookie(parse(owner)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.hourlyBuckets24h.length()").value(24))
            .andReturn();

    MvcResult appRes =
        mockMvc
            .perform(
                get("/api/v1/workspaces/" + wsId + "/applications/" + appId + "/summary")
                    .cookie(parse(owner)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.hourlyBuckets24h.length()").value(24))
            .andReturn();

    for (MvcResult res : List.of(wsRes, appRes)) {
      JsonNode buckets = json(res).path("hourlyBuckets24h");
      assertContiguous24ZeroFilled(buckets);
    }
  }

  @Test
  void classifiesAllFourLifecycleStatusesIncludesPartialHourExcludesFutureAndExcludesAbandoned()
      throws Exception {
    String owner = register("tel_status_owner");
    UUID wsId = UUID.fromString(createWorkspace(owner, "Status Tel", "status-tel"));
    UUID appId = UUID.fromString(createApplication(owner, wsId.toString(), "status-app"));
    UUID endpointId =
        UUID.fromString(
            createEndpoint(
                owner,
                wsId.toString(),
                appId.toString(),
                "Status Hook",
                "https://93.184.216.34/s"));

    // Anchor at a safe offset inside a fixed current UTC hour so test execution stays in the same
    // UTC hour cleanly even near :00.
    Instant captured =
        jdbc.queryForObject("SELECT now()", Timestamp.class)
            .toInstant()
            .truncatedTo(ChronoUnit.HOURS)
            .plusSeconds(1200);
    Instant currentHourStart = captured.truncatedTo(ChronoUnit.HOURS);
    Instant windowStart = currentHourStart.minus(23, ChronoUnit.HOURS);
    Instant fiveHoursAgo = currentHourStart.minus(5, ChronoUnit.HOURS).plusSeconds(600);

    UUID dPending =
        insertEventAndDelivery(
            wsId, appId, endpointId, "PENDING", captured.minusSeconds(120), null);
    insertEventAndDelivery(
        wsId, appId, endpointId, "IN_FLIGHT", currentHourStart.plusSeconds(5), null);
    UUID dSucceeded =
        insertEventAndDelivery(wsId, appId, endpointId, "SUCCEEDED", fiveHoursAgo, null);
    UUID dFailed =
        insertEventAndDelivery(
            wsId, appId, endpointId, "FAILED", fiveHoursAgo.plusSeconds(30), null);

    // 1) Just before hourlyBuckets24h[0] (windowStart - 1s): still within rolling 24h when
    //    captured is inside the current hour, so excluded from hourlyBuckets24h while included
    //    in rolling 24h deliveriesLast24h/eventsLast24h.
    insertEventAndDelivery(wsId, appId, endpointId, "FAILED", windowStart.minusSeconds(1), null);
    // 2) Before rolling 24h window & before bucket window: excluded from both.
    insertEventAndDelivery(
        wsId,
        appId,
        endpointId,
        "FAILED",
        captured.minus(24, ChronoUnit.HOURS).minusSeconds(1),
        null);
    // 3) Future (> captured): excluded from both.
    insertEventAndDelivery(wsId, appId, endpointId, "SUCCEEDED", captured.plusSeconds(120), null);

    // Append ABANDONED attempt rows onto dFailed; must NOT create extra counts or abandoned metric.
    Instant claimAt = fiveHoursAgo.plusSeconds(31);
    jdbc.update(
        """
        INSERT INTO nexora.delivery_attempt
          (id, workspace_id, application_id, delivery_id, attempt_number, claim_version, claimed_at, finished_at, outcome, error_category)
        VALUES
          (?, ?, ?, ?, 1, 1, ?, NULL, 'CLAIM_RESULT', NULL),
          (?, ?, ?, ?, 1, 1, ?, ?, 'ABANDONED', 'LEASE_EXPIRED')
        """,
        UUID.randomUUID(),
        wsId,
        appId,
        dFailed,
        Timestamp.from(claimAt),
        UUID.randomUUID(),
        wsId,
        appId,
        dFailed,
        Timestamp.from(claimAt),
        Timestamp.from(claimAt.plusSeconds(15)));

    // Also exercise real HTTP serialization (MockMvc -> TelemetryController) on live non-zero
    // bucket data in the current UTC hour while rejecting a future delivery (> DB now()).
    String liveOwner = register("tel_live_http_owner");
    UUID liveWsId = UUID.fromString(createWorkspace(liveOwner, "Live HTTP Tel", "live-http-tel"));
    UUID liveAppId = UUID.fromString(createApplication(liveOwner, liveWsId.toString(), "live-app"));
    UUID liveEpId =
        UUID.fromString(
            createEndpoint(
                liveOwner,
                liveWsId.toString(),
                liveAppId.toString(),
                "Live Hook",
                "https://93.184.216.34/live"));
    Instant dbNow = jdbc.queryForObject("SELECT now()", Instant.class);
    Instant safeInCurrentHour = dbNow.truncatedTo(ChronoUnit.HOURS).plusSeconds(1);
    if (safeInCurrentHour.isAfter(dbNow)) {
      safeInCurrentHour = dbNow;
    }
    insertEventAndDelivery(liveWsId, liveAppId, liveEpId, "PENDING", safeInCurrentHour, null);
    insertEventAndDelivery(liveWsId, liveAppId, liveEpId, "SUCCEEDED", dbNow.minusSeconds(1), null);
    insertEventAndDelivery(
        liveWsId, liveAppId, liveEpId, "FAILED", dbNow.plus(2, ChronoUnit.HOURS), null);

    MvcResult liveHttpRes =
        mockMvc
            .perform(get("/api/v1/workspaces/" + liveWsId + "/summary").cookie(parse(liveOwner)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.hourlyBuckets24h.length()").value(24))
            .andExpect(jsonPath("$.hourlyBuckets24h[23].pending").value(1))
            .andExpect(jsonPath("$.hourlyBuckets24h[23].inFlight").value(0))
            .andExpect(jsonPath("$.hourlyBuckets24h[23].succeeded").value(1))
            .andExpect(jsonPath("$.hourlyBuckets24h[23].failed").value(0))
            .andExpect(jsonPath("$.deliveriesLast24h.total").value(2))
            .andReturn();
    assertThat(liveHttpRes.getResponse().getContentAsString()).doesNotContain("\"abandoned\"");

    AuthenticatedUser actor = userFor("tel_status_owner");
    WorkspaceSummaryView wsSummary = operations.workspaceSummaryAt(actor, wsId, captured);
    ApplicationSummaryView appSummary =
        operations.applicationSummaryAt(actor, wsId, appId, captured);

    assertThat(dPending).isNotNull();
    assertThat(dSucceeded).isNotNull();
    assertThat(wsSummary.deliveriesLast24h())
        .satisfies(
            c -> {
              assertThat(c.total()).isEqualTo(5);
              assertThat(c.pending()).isEqualTo(1);
              assertThat(c.inFlight()).isEqualTo(1);
              assertThat(c.succeeded()).isEqualTo(1);
              assertThat(c.failed()).isEqualTo(2);
            });
    assertThat(wsSummary.eventsLast24h()).isEqualTo(5);
    assertThat(appSummary.eventsLast24h()).isEqualTo(5);
    assertThat(appSummary.deliveriesLast24h()).isEqualTo(wsSummary.deliveriesLast24h());

    assertThat(wsSummary.hourlyBuckets24h()).hasSize(24);
    assertThat(appSummary.hourlyBuckets24h()).isEqualTo(wsSummary.hourlyBuckets24h());
    int bucketSum =
        wsSummary.hourlyBuckets24h().stream()
            .mapToInt(b -> b.pending() + b.inFlight() + b.succeeded() + b.failed())
            .sum();
    assertThat(bucketSum).isEqualTo(4);

    HourlyDeliveryBucketView fiveHoursBucket =
        bucketAt(wsSummary.hourlyBuckets24h(), fiveHoursAgo.truncatedTo(ChronoUnit.HOURS));
    assertThat(fiveHoursBucket.succeeded()).isEqualTo(1);
    assertThat(fiveHoursBucket.failed()).isEqualTo(1);
    assertThat(fiveHoursBucket.pending()).isZero();
    assertThat(fiveHoursBucket.inFlight()).isZero();

    HourlyDeliveryBucketView currentBucket =
        wsSummary.hourlyBuckets24h().get(wsSummary.hourlyBuckets24h().size() - 1);
    assertThat(currentBucket.bucketStart()).isEqualTo(currentHourStart);
    assertThat(currentBucket.pending()).isEqualTo(1);
    assertThat(currentBucket.inFlight()).isEqualTo(1);
    assertThat(currentBucket.succeeded()).isZero();
    assertThat(currentBucket.failed()).isZero();
  }

  @Test
  void countsOriginalAndReplayedDeliveriesInTheirRespectiveCreationHours() throws Exception {
    String owner = register("tel_replay_owner");
    UUID wsId = UUID.fromString(createWorkspace(owner, "Replay Tel", "replay-tel"));
    UUID appId = UUID.fromString(createApplication(owner, wsId.toString(), "replay-app"));
    UUID endpointId =
        UUID.fromString(
            createEndpoint(
                owner,
                wsId.toString(),
                appId.toString(),
                "Replay Hook",
                "https://93.184.216.34/r"));

    Instant captured = Instant.parse("2026-12-15T06:20:00Z");
    Instant hourOrigin = Instant.parse("2026-12-15T02:15:00Z");
    Instant hourReplay = Instant.parse("2026-12-15T05:40:00Z");

    UUID d0 = insertEventAndDelivery(wsId, appId, endpointId, "FAILED", hourOrigin, null);
    UUID d1 = insertEventAndDelivery(wsId, appId, endpointId, "FAILED", hourReplay, d0);
    UUID d2 =
        insertEventAndDelivery(
            wsId, appId, endpointId, "SUCCEEDED", hourReplay.plusSeconds(60), d1);

    assertThat(d1).isNotEqualTo(d0);
    assertThat(d2).isNotEqualTo(d1);
    AuthenticatedUser actor = userFor("tel_replay_owner");
    WorkspaceSummaryView summary = operations.workspaceSummaryAt(actor, wsId, captured);
    ApplicationSummaryView appSummary =
        operations.applicationSummaryAt(actor, wsId, appId, captured);

    HourlyDeliveryBucketView originBucket =
        bucketAt(summary.hourlyBuckets24h(), hourOrigin.truncatedTo(ChronoUnit.HOURS));
    HourlyDeliveryBucketView replayBucket =
        bucketAt(summary.hourlyBuckets24h(), hourReplay.truncatedTo(ChronoUnit.HOURS));

    assertThat(originBucket.failed()).isEqualTo(1);
    assertThat(originBucket.succeeded()).isZero();
    assertThat(replayBucket.failed()).isEqualTo(1);
    assertThat(replayBucket.succeeded()).isEqualTo(1);
    assertThat(replayBucket.pending()).isZero();
    assertThat(appSummary.hourlyBuckets24h()).isEqualTo(summary.hourlyBuckets24h());
  }

  @Test
  void utcMidnightAndDstTransitionsRemainExactUnderNonUtcDatabaseSessionTimezone()
      throws Exception {
    String owner = register("tel_dst_owner");
    UUID wsId = UUID.fromString(createWorkspace(owner, "DST Tel", "dst-tel"));
    UUID appId = UUID.fromString(createApplication(owner, wsId.toString(), "dst-app"));
    UUID endpointId =
        UUID.fromString(
            createEndpoint(
                owner, wsId.toString(), appId.toString(), "DST Hook", "https://93.184.216.34/d"));
    AuthenticatedUser actor = userFor("tel_dst_owner");

    // 1. UTC Midnight boundary (23:59:59.999Z vs 00:00:00.000Z)
    insertEventAndDelivery(
        wsId, appId, endpointId, "SUCCEEDED", Instant.parse("2026-12-14T23:59:59.999Z"), null);
    insertEventAndDelivery(
        wsId, appId, endpointId, "FAILED", Instant.parse("2026-12-15T00:00:00.000Z"), null);

    WorkspaceSummaryView midnightSummary =
        operations.workspaceSummaryAt(actor, wsId, Instant.parse("2026-12-15T00:15:30Z"));
    assertThat(midnightSummary.hourlyBuckets24h()).hasSize(24);
    assertThat(midnightSummary.hourlyBuckets24h().get(0).bucketStart())
        .isEqualTo(Instant.parse("2026-12-14T01:00:00Z"));
    assertThat(midnightSummary.hourlyBuckets24h().get(22))
        .isEqualTo(new HourlyDeliveryBucketView(Instant.parse("2026-12-14T23:00:00Z"), 0, 0, 1, 0));
    assertThat(midnightSummary.hourlyBuckets24h().get(23))
        .isEqualTo(new HourlyDeliveryBucketView(Instant.parse("2026-12-15T00:00:00Z"), 0, 0, 0, 1));

    // 2. US Spring-Forward DST (2026-03-08 02:00 EST -> 03:00 EDT == 07:00 UTC) with session TZ set
    insertEventAndDelivery(
        wsId, appId, endpointId, "PENDING", Instant.parse("2026-03-08T06:55:00Z"), null);
    insertEventAndDelivery(
        wsId, appId, endpointId, "IN_FLIGHT", Instant.parse("2026-03-08T07:05:00Z"), null);

    WorkspaceSummaryView springSummary =
        transactionTemplate.execute(
            status -> {
              jdbc.execute("SET LOCAL TIME ZONE 'America/New_York'");
              return operations.workspaceSummaryAt(
                  actor, wsId, Instant.parse("2026-03-08T12:10:00Z"));
            });
    assertContiguousUtcHours(springSummary.hourlyBuckets24h());
    assertThat(
            bucketAt(springSummary.hourlyBuckets24h(), Instant.parse("2026-03-08T06:00:00Z"))
                .pending())
        .isEqualTo(1);
    assertThat(
            bucketAt(springSummary.hourlyBuckets24h(), Instant.parse("2026-03-08T07:00:00Z"))
                .inFlight())
        .isEqualTo(1);

    // 3. US Fall-Back DST (2026-11-01 repeated 01:00..01:59 local = 05:00Z EDT & 06:00Z EST)
    insertEventAndDelivery(
        wsId, appId, endpointId, "SUCCEEDED", Instant.parse("2026-11-01T05:30:00Z"), null);
    insertEventAndDelivery(
        wsId, appId, endpointId, "FAILED", Instant.parse("2026-11-01T06:30:00Z"), null);

    ApplicationSummaryView fallSummary =
        transactionTemplate.execute(
            status -> {
              jdbc.execute("SET LOCAL TIME ZONE 'America/New_York'");
              return operations.applicationSummaryAt(
                  actor, wsId, appId, Instant.parse("2026-11-01T12:10:00Z"));
            });
    assertContiguousUtcHours(fallSummary.hourlyBuckets24h());
    assertThat(
            bucketAt(fallSummary.hourlyBuckets24h(), Instant.parse("2026-11-01T05:00:00Z"))
                .succeeded())
        .isEqualTo(1);
    assertThat(
            bucketAt(fallSummary.hourlyBuckets24h(), Instant.parse("2026-11-01T06:00:00Z"))
                .failed())
        .isEqualTo(1);
  }

  @Test
  void isolatesWorkspacesApplicationsAndReturns404ForUnauthorizedAccess() throws Exception {
    String ownerA = register("tel_iso_a");
    String outsider = register("tel_iso_outsider");
    UUID wsA = UUID.fromString(createWorkspace(ownerA, "Iso WS A", "iso-ws-a"));
    UUID wsB = UUID.fromString(createWorkspace(ownerA, "Iso WS B", "iso-ws-b"));
    UUID appA1 = UUID.fromString(createApplication(ownerA, wsA.toString(), "iso-app-a1"));
    UUID appA2 = UUID.fromString(createApplication(ownerA, wsA.toString(), "iso-app-a2"));
    UUID appB1 = UUID.fromString(createApplication(ownerA, wsB.toString(), "iso-app-b1"));

    UUID epA1 =
        UUID.fromString(
            createEndpoint(
                ownerA, wsA.toString(), appA1.toString(), "EP A1", "https://93.184.216.34/a1"));
    UUID epA2 =
        UUID.fromString(
            createEndpoint(
                ownerA, wsA.toString(), appA2.toString(), "EP A2", "https://93.184.216.34/a2"));
    UUID epB1 =
        UUID.fromString(
            createEndpoint(
                ownerA, wsB.toString(), appB1.toString(), "EP B1", "https://93.184.216.34/b1"));

    Instant now = Instant.now().minusSeconds(30);
    insertEventAndDelivery(wsA, appA1, epA1, "SUCCEEDED", now, null);
    insertEventAndDelivery(wsA, appA2, epA2, "FAILED", now, null);
    insertEventAndDelivery(wsB, appB1, epB1, "PENDING", now, null);

    // Workspace A sees App A1 + App A2 (1 succeeded + 1 failed), never App B1.
    MvcResult wsARes =
        mockMvc
            .perform(get("/api/v1/workspaces/" + wsA + "/summary").cookie(parse(ownerA)))
            .andExpect(status().isOk())
            .andReturn();
    JsonNode wsABuckets = json(wsARes).path("hourlyBuckets24h");
    JsonNode wsALast = wsABuckets.get(23);
    assertThat(wsALast.path("succeeded").asInt()).isEqualTo(1);
    assertThat(wsALast.path("failed").asInt()).isEqualTo(1);
    assertThat(wsALast.path("pending").asInt()).isZero();

    // App A1 sees only App A1 (1 succeeded), never App A2 or B1.
    MvcResult appA1Res =
        mockMvc
            .perform(
                get("/api/v1/workspaces/" + wsA + "/applications/" + appA1 + "/summary")
                    .cookie(parse(ownerA)))
            .andExpect(status().isOk())
            .andReturn();
    JsonNode appA1Last = json(appA1Res).path("hourlyBuckets24h").get(23);
    assertThat(appA1Last.path("succeeded").asInt()).isEqualTo(1);
    assertThat(appA1Last.path("failed").asInt()).isZero();
    assertThat(appA1Last.path("pending").asInt()).isZero();

    // Non-member outsider gets 404 WORKSPACE_NOT_FOUND on both endpoints.
    mockMvc
        .perform(get("/api/v1/workspaces/" + wsA + "/summary").cookie(parse(outsider)))
        .andExpect(status().isNotFound())
        .andExpect(jsonPath("$.error.code").value("WORKSPACE_NOT_FOUND"));
    mockMvc
        .perform(
            get("/api/v1/workspaces/" + wsA + "/applications/" + appA1 + "/summary")
                .cookie(parse(outsider)))
        .andExpect(status().isNotFound())
        .andExpect(jsonPath("$.error.code").value("WORKSPACE_NOT_FOUND"));

    // Cross-workspace application lookup returns 404 APPLICATION_NOT_FOUND.
    mockMvc
        .perform(
            get("/api/v1/workspaces/" + wsA + "/applications/" + appB1 + "/summary")
                .cookie(parse(ownerA)))
        .andExpect(status().isNotFound())
        .andExpect(jsonPath("$.error.code").value("APPLICATION_NOT_FOUND"));
    assertThatThrownBy(() -> operations.applicationSummary(userFor("tel_iso_a"), wsA, appB1))
        .isInstanceOf(ApiException.class);
  }

  @Test
  void usesRepeatableReadSnapshotAndExistingTenantTimeIndexesForHourlyQueries() throws Exception {
    // 1. Verify Spring @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    Method wsMethod =
        OperationsService.class.getMethod("workspaceSummary", AuthenticatedUser.class, UUID.class);
    Method appMethod =
        OperationsService.class.getMethod(
            "applicationSummary", AuthenticatedUser.class, UUID.class, UUID.class);
    for (Method m : List.of(wsMethod, appMethod)) {
      Transactional tx = m.getAnnotation(Transactional.class);
      assertThat(tx).isNotNull();
      assertThat(tx.readOnly()).isTrue();
      assertThat(tx.isolation()).isEqualTo(Isolation.REPEATABLE_READ);
    }

    // 2. Seed multi-tenant deliveries and verify PostgreSQL query plans use existing indexes.
    String owner = register("tel_plan_owner");
    UUID wsId = UUID.fromString(createWorkspace(owner, "Plan Tel", "plan-tel"));
    UUID otherWsId = UUID.fromString(createWorkspace(owner, "Other Plan Tel", "other-plan-tel"));
    UUID appId = UUID.fromString(createApplication(owner, wsId.toString(), "plan-app"));
    UUID otherAppId = UUID.fromString(createApplication(owner, otherWsId.toString(), "other-plan"));
    UUID ep1 =
        UUID.fromString(
            createEndpoint(
                owner, wsId.toString(), appId.toString(), "Plan EP 1", "https://93.184.216.34/p1"));
    UUID ep2 =
        UUID.fromString(
            createEndpoint(
                owner, wsId.toString(), appId.toString(), "Plan EP 2", "https://93.184.216.34/p2"));
    UUID ep3 =
        UUID.fromString(
            createEndpoint(
                owner, wsId.toString(), appId.toString(), "Plan EP 3", "https://93.184.216.34/p3"));
    List<UUID> appEndpoints = List.of(ep1, ep2, ep3);
    UUID otherEpId =
        UUID.fromString(
            createEndpoint(
                owner,
                otherWsId.toString(),
                otherAppId.toString(),
                "Other EP",
                "https://93.184.216.34/op"));

    Instant base = Instant.now().minusSeconds(600);
    // Bulk seed 2,000 events & deliveries via SQL so planner chooses index scans without hitting
    // workspace endpoint quota (50 endpoints max per workspace).
    jdbc.update(
        """
        WITH seq AS (SELECT generate_series(1, 2000) AS i),
        inserted_events AS (
            INSERT INTO nexora.event
              (id, workspace_id, application_id, event_type, content_type, received_at, retry_horizon_at,
               payload_size_bytes, payload_sha256, payload, created_at)
            SELECT gen_random_uuid(),
                   ?,
                   ?,
                   'order.created',
                   'application/json',
                   ?::timestamptz - ((i % 96) * interval '1 hour'),
                   ?::timestamptz - ((i % 96) * interval '1 hour') + interval '24 hours',
                   2,
                   '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
                   '{}'::bytea,
                   ?::timestamptz - ((i % 96) * interval '1 hour')
              FROM seq
            RETURNING id, workspace_id, application_id, created_at
        )
        INSERT INTO nexora.delivery
          (id, workspace_id, application_id, event_id, endpoint_id, status, attempt_count, max_attempts, created_at, updated_at)
        SELECT gen_random_uuid(), workspace_id, application_id, id, ?, 'SUCCEEDED', 1, 8, created_at, created_at
          FROM inserted_events
        """,
        otherWsId,
        otherAppId,
        Timestamp.from(base),
        Timestamp.from(base),
        Timestamp.from(base),
        otherEpId);

    for (int i = 0; i < 12; i++) {
      insertEventAndDelivery(
          wsId,
          appId,
          appEndpoints.get(i % appEndpoints.size()),
          "SUCCEEDED",
          base.minusSeconds(i * 10L),
          null);
    }
    jdbc.execute("ANALYZE nexora.delivery");

    Instant captured = base.plusSeconds(300);
    Timestamp capturedTs = Timestamp.from(captured);
    Timestamp windowStartTs =
        Timestamp.from(captured.truncatedTo(ChronoUnit.HOURS).minus(23, ChronoUnit.HOURS));

    List<String> wsPlan =
        jdbc.queryForList(
            """
            EXPLAIN (ANALYZE, BUFFERS)
            WITH buckets AS (
                SELECT date_trunc('hour', ?::timestamptz, 'UTC') - (gs.n * interval '1 hour')
                         AS bucket_start
                  FROM generate_series(23, 0, -1) AS gs(n)
            ),
            agg AS (
                SELECT date_trunc('hour', d.created_at, 'UTC') AS bucket_start,
                       count(*) FILTER (WHERE d.status = 'PENDING')::int AS pending,
                       count(*) FILTER (WHERE d.status = 'IN_FLIGHT')::int AS in_flight,
                       count(*) FILTER (WHERE d.status = 'SUCCEEDED')::int AS succeeded,
                       count(*) FILTER (WHERE d.status = 'FAILED')::int AS failed
                  FROM nexora.delivery d
                 WHERE d.workspace_id = ?
                   AND d.created_at >= ?::timestamptz
                   AND d.created_at <= ?::timestamptz
                 GROUP BY 1
            )
            SELECT b.bucket_start,
                   COALESCE(a.pending, 0), COALESCE(a.in_flight, 0),
                   COALESCE(a.succeeded, 0), COALESCE(a.failed, 0)
              FROM buckets b LEFT JOIN agg a ON a.bucket_start = b.bucket_start
             ORDER BY b.bucket_start ASC
            """,
            String.class,
            capturedTs,
            wsId,
            windowStartTs,
            capturedTs);
    String wsPlanText = String.join("\n", wsPlan);
    System.out.println("=== WORKSPACE TELEMETRY EXPLAIN ===\n" + wsPlanText);
    assertThat(wsPlanText).doesNotContain("Seq Scan on delivery");
    assertThat(wsPlanText).contains("ix_delivery_workspace_created");

    List<String> appPlan =
        jdbc.queryForList(
            """
            EXPLAIN (ANALYZE, BUFFERS)
            WITH buckets AS (
                SELECT date_trunc('hour', ?::timestamptz, 'UTC') - (gs.n * interval '1 hour')
                         AS bucket_start
                  FROM generate_series(23, 0, -1) AS gs(n)
            ),
            agg AS (
                SELECT date_trunc('hour', d.created_at, 'UTC') AS bucket_start,
                       count(*) FILTER (WHERE d.status = 'PENDING')::int AS pending,
                       count(*) FILTER (WHERE d.status = 'IN_FLIGHT')::int AS in_flight,
                       count(*) FILTER (WHERE d.status = 'SUCCEEDED')::int AS succeeded,
                       count(*) FILTER (WHERE d.status = 'FAILED')::int AS failed
                  FROM nexora.delivery d
                 WHERE d.workspace_id = ?
                   AND d.application_id = ?
                   AND d.created_at >= ?::timestamptz
                   AND d.created_at <= ?::timestamptz
                 GROUP BY 1
            )
            SELECT b.bucket_start,
                   COALESCE(a.pending, 0), COALESCE(a.in_flight, 0),
                   COALESCE(a.succeeded, 0), COALESCE(a.failed, 0)
              FROM buckets b LEFT JOIN agg a ON a.bucket_start = b.bucket_start
             ORDER BY b.bucket_start ASC
            """,
            String.class,
            capturedTs,
            wsId,
            appId,
            windowStartTs,
            capturedTs);
    String appPlanText = String.join("\n", appPlan);
    System.out.println("=== APPLICATION TELEMETRY EXPLAIN ===\n" + appPlanText);
    assertThat(appPlanText).doesNotContain("Seq Scan on delivery");
    assertThat(appPlanText)
        .containsAnyOf("ix_delivery_tenant_created", "ix_delivery_tenant_endpoint_created");
  }

  private void assertContiguous24ZeroFilled(JsonNode buckets) {
    assertThat(buckets.size()).isEqualTo(24);
    Instant prev = null;
    for (int i = 0; i < 24; i++) {
      JsonNode b = buckets.get(i);
      Instant ts = Instant.parse(b.path("bucketStart").asText());
      assertThat(ts).isEqualTo(ts.truncatedTo(ChronoUnit.HOURS));
      if (prev != null) {
        assertThat(ts).isEqualTo(prev.plus(1, ChronoUnit.HOURS));
      }
      prev = ts;
      assertThat(b.path("pending").asInt()).isZero();
      assertThat(b.path("inFlight").asInt()).isZero();
      assertThat(b.path("succeeded").asInt()).isZero();
      assertThat(b.path("failed").asInt()).isZero();
      assertThat(b.has("abandoned")).isFalse();
    }
  }

  private static void assertContiguousUtcHours(List<HourlyDeliveryBucketView> buckets) {
    assertThat(buckets).hasSize(24);
    for (int i = 1; i < buckets.size(); i++) {
      assertThat(buckets.get(i).bucketStart())
          .isEqualTo(buckets.get(i - 1).bucketStart().plus(1, ChronoUnit.HOURS));
    }
  }

  private static HourlyDeliveryBucketView bucketAt(
      List<HourlyDeliveryBucketView> buckets, Instant targetHourUtc) {
    return buckets.stream()
        .filter(b -> b.bucketStart().equals(targetHourUtc))
        .findFirst()
        .orElseThrow(() -> new AssertionError("Missing bucket for UTC hour " + targetHourUtc));
  }

  private AuthenticatedUser userFor(String username) {
    UUID userId =
        jdbc.queryForObject(
            "SELECT id FROM nexora.user_account WHERE username = ?", UUID.class, username);
    return new AuthenticatedUser(
        userId, username, UUID.randomUUID(), Instant.now().plusSeconds(3600));
  }

  private UUID insertEventOnly(UUID wsId, UUID appId, Instant receivedAt) throws Exception {
    UUID eventId = UUID.randomUUID();
    byte[] payload = ("{\"id\":\"" + eventId + "\"}").getBytes(StandardCharsets.UTF_8);
    String sha = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(payload));
    jdbc.update(
        """
        INSERT INTO nexora.event
          (id, workspace_id, application_id, event_type, content_type, received_at, retry_horizon_at,
           payload_size_bytes, payload_sha256, payload, created_at)
        VALUES (?, ?, ?, 'order.created', 'application/json', ?, ?, ?, ?, ?, ?)
        """,
        eventId,
        wsId,
        appId,
        Timestamp.from(receivedAt),
        Timestamp.from(receivedAt.plus(24, ChronoUnit.HOURS)),
        payload.length,
        sha,
        payload,
        Timestamp.from(receivedAt));
    return eventId;
  }

  private UUID insertEventAndDelivery(
      UUID wsId,
      UUID appId,
      UUID endpointId,
      String status,
      Instant createdAt,
      UUID replayOfDeliveryId)
      throws Exception {
    UUID eventId = insertEventOnly(wsId, appId, createdAt);
    UUID deliveryId = UUID.randomUUID();
    Timestamp ts = Timestamp.from(createdAt);
    Timestamp nextAttemptAt = "PENDING".equals(status) ? ts : null;
    Timestamp claimedAt = "IN_FLIGHT".equals(status) ? ts : null;
    Timestamp leaseExpiresAt =
        "IN_FLIGHT".equals(status) ? Timestamp.from(createdAt.plusSeconds(30)) : null;
    jdbc.update(
        """
        INSERT INTO nexora.delivery
          (id, workspace_id, application_id, event_id, endpoint_id, replay_of_delivery_id,
           status, attempt_count, max_attempts, next_attempt_at, claimed_at, lease_expires_at,
           created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 8, ?, ?, ?, ?, ?)
        """,
        deliveryId,
        wsId,
        appId,
        eventId,
        endpointId,
        replayOfDeliveryId,
        status,
        "PENDING".equals(status) ? 0 : 1,
        nextAttemptAt,
        claimedAt,
        leaseExpiresAt,
        ts,
        ts);
    return deliveryId;
  }

  private String register(String username) throws Exception {
    MvcResult result =
        mockMvc
            .perform(
                post("/api/v1/auth/register")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        "{\"username\":\"%s\",\"displayName\":\"Tel %s\",\"password\":\"core-platform-passphrase\"}"
                            .formatted(username, username)))
            .andExpect(status().isCreated())
            .andReturn();
    String rawCookie = result.getResponse().getHeader(HttpHeaders.SET_COOKIE);
    return rawCookie.substring(0, rawCookie.indexOf(';'));
  }

  private String createWorkspace(String cookie, String name, String slug) throws Exception {
    MvcResult result =
        mockMvc
            .perform(
                post("/api/v1/workspaces")
                    .with(csrf())
                    .cookie(parse(cookie))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"name\":\"%s\",\"slug\":\"%s\"}".formatted(name, slug)))
            .andExpect(status().isCreated())
            .andReturn();
    return json(result).path("id").asText();
  }

  private String createApplication(String cookie, String workspaceId, String slug)
      throws Exception {
    MvcResult result =
        mockMvc
            .perform(
                post("/api/v1/workspaces/" + workspaceId + "/applications")
                    .with(csrf())
                    .cookie(parse(cookie))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"name\":\"App %s\",\"slug\":\"%s\"}".formatted(slug, slug)))
            .andExpect(status().isCreated())
            .andReturn();
    return json(result).path("id").asText();
  }

  private String createEndpoint(
      String cookie, String workspaceId, String applicationId, String name, String url)
      throws Exception {
    MvcResult result =
        mockMvc
            .perform(
                post("/api/v1/workspaces/"
                        + workspaceId
                        + "/applications/"
                        + applicationId
                        + "/endpoints")
                    .with(csrf())
                    .cookie(parse(cookie))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"name\":\"%s\",\"url\":\"%s\"}".formatted(name, url)))
            .andExpect(status().isCreated())
            .andReturn();
    return json(result).path("endpoint").path("id").asText();
  }

  private JsonNode json(MvcResult result) throws Exception {
    return objectMapper.readTree(result.getResponse().getContentAsString());
  }

  private jakarta.servlet.http.Cookie parse(String pair) {
    int separator = pair.indexOf('=');
    return new jakarta.servlet.http.Cookie(
        pair.substring(0, separator), pair.substring(separator + 1));
  }
}

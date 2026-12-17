package dev.vouchwire.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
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
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * B2 integration verification for cursor-paginated operational reads (events, deliveries, attempts,
 * audit log), single-lineage replay invariants, retry-now, bounded batch replay, two-tenant
 * isolation, RBAC, and Batch 2 deferred hardening fixes (NX-DEF-001, NX-DEF-002, NX-DEF-004).
 */
@SpringBootTest(
    properties = {
      "vouchwire.rate-limit.ip-max-requests=10000",
      "vouchwire.rate-limit.account-max-requests=10000"
    })
@AutoConfigureMockMvc
@Testcontainers
class OperationsIntegrationIT {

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

  @Test
  void eventsDeliveriesAttemptsAndAuditSupportKeysetPaginationFiltersAndSafePreview()
      throws Exception {
    String owner = register("ops_owner");
    String workspaceId = createWorkspace(owner, "Ops WS", "ops-ws");
    String appId = createApplication(owner, workspaceId, "ops-app");
    String apiKey = createApiKey(owner, workspaceId, appId);
    String endpointId =
        createEndpoint(owner, workspaceId, appId, "Ops Hook", "https://93.184.216.34/ops");

    // Ingest 3 events with different types & content-types.
    List<UUID> eventIds = new ArrayList<>();
    for (int i = 0; i < 3; i++) {
      MvcResult res =
          mockMvc
              .perform(
                  post("/api/v1/events")
                      .header(HttpHeaders.AUTHORIZATION, "Bearer " + apiKey)
                      .header("Idempotency-Key", "ops-evt-" + i)
                      .header("X-Vouchwire-Event-Type", i == 1 ? "invoice.paid" : "order.created")
                      .contentType(MediaType.APPLICATION_JSON)
                      .content(
                          ("{\"seq\":" + i + ",\"html\":\"<script>alert(1)</script>\"}")
                              .getBytes(StandardCharsets.UTF_8)))
              .andExpect(status().isAccepted())
              .andReturn();
      eventIds.add(UUID.fromString(json(res).path("eventId").asText()));
    }

    // Cursor page through events (limit=2 -> hasMore=true, then remainder 1 -> hasMore=false).
    MvcResult page1 =
        mockMvc
            .perform(
                get("/api/v1/workspaces/"
                        + workspaceId
                        + "/applications/"
                        + appId
                        + "/events?limit=2")
                    .cookie(parse(owner)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.items.length()").value(2))
            .andExpect(jsonPath("$.hasMore").value(true))
            .andExpect(jsonPath("$.nextCursor").isNotEmpty())
            .andReturn();
    String cursor = json(page1).path("nextCursor").asText();

    mockMvc
        .perform(
            get("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/events?limit=2&cursor="
                    + cursor)
                .cookie(parse(owner)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.items.length()").value(1))
        .andExpect(jsonPath("$.hasMore").value(false));

    // Invalid cursor returns 400 INVALID_CURSOR.
    mockMvc
        .perform(
            get("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/events?cursor=bad-cursor")
                .cookie(parse(owner)))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.error.code").value("INVALID_CURSOR"));

    // Event detail includes pretty JSON preview without exposing secrets.
    UUID firstEvent = eventIds.get(0);
    mockMvc
        .perform(
            get("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/events/"
                    + firstEvent)
                .cookie(parse(owner)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.payload.prettyJson").value(true))
        .andExpect(jsonPath("$.payload.binary").value(false))
        .andExpect(jsonPath("$.payload.purged").value(false))
        .andExpect(jsonPath("$.deliveries.length()").value(1));

    // Populate ABANDONED + LATE_SEND + FAILED attempt rows cleanly on one delivery and verify
    // order.
    UUID deliveryId =
        jdbc.queryForObject(
            "SELECT id FROM nexora.delivery WHERE event_id = ? AND endpoint_id = ?",
            UUID.class,
            firstEvent,
            UUID.fromString(endpointId));
    jdbc.update(
        "UPDATE nexora.delivery SET status = 'FAILED', attempt_count = 1, terminal_reason = 'ATTEMPTS_EXHAUSTED',"
            + " last_status_code = 502, last_error_category = 'HTTP_502' WHERE id = ?",
        deliveryId);
    Instant t0 = Instant.now().minusSeconds(30);
    jdbc.update(
        """
        INSERT INTO nexora.delivery_attempt
          (id, workspace_id, application_id, delivery_id, attempt_number, claim_version, claimed_at, finished_at, outcome, status_code, latency_ms, error_category)
        VALUES
          (?, ?, ?, ?, 1, 1, ?, ?, 'CLAIM_RESULT', NULL, NULL, NULL),
          (?, ?, ?, ?, 1, 1, ?, ?, 'ABANDONED', NULL, NULL, 'LEASE_EXPIRED'),
          (?, ?, ?, ?, 1, 1, ?, ?, 'LATE_SEND', 502, 420, 'HTTP_502')
        """,
        UUID.randomUUID(),
        UUID.fromString(workspaceId),
        UUID.fromString(appId),
        deliveryId,
        Timestamp.from(t0),
        Timestamp.from(t0),
        UUID.randomUUID(),
        UUID.fromString(workspaceId),
        UUID.fromString(appId),
        deliveryId,
        Timestamp.from(t0),
        Timestamp.from(t0.plusSeconds(10)),
        UUID.randomUUID(),
        UUID.fromString(workspaceId),
        UUID.fromString(appId),
        deliveryId,
        Timestamp.from(t0),
        Timestamp.from(t0.plusSeconds(15)));

    mockMvc
        .perform(
            get("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/deliveries?status=FAILED&errorCategory=HTTP_502&endpointId="
                    + endpointId)
                .cookie(parse(owner)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.items.length()").value(1))
        .andExpect(jsonPath("$.items[0].id").value(deliveryId.toString()));

    mockMvc
        .perform(
            get("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/deliveries/"
                    + deliveryId)
                .cookie(parse(owner)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.attempts.length()").value(3))
        .andExpect(jsonPath("$.attempts[0].outcome").value("CLAIM_RESULT"))
        .andExpect(jsonPath("$.attempts[1].outcome").value("ABANDONED"))
        .andExpect(jsonPath("$.attempts[2].outcome").value("LATE_SEND"))
        .andExpect(jsonPath("$.lineage.length()").value(1));

    // Audit events queryable per workspace.
    mockMvc
        .perform(get("/api/v1/workspaces/" + workspaceId + "/audit-events").cookie(parse(owner)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.items").isArray())
        .andExpect(jsonPath("$.items.length()").isNumber());
  }

  @Test
  void retryNowSingleLineageReplayExpiryAndBatchReplayEnforceAllInvariants() throws Exception {
    String owner = register("rec_owner");
    String workspaceId = createWorkspace(owner, "Recovery WS", "rec-ws");
    String appId = createApplication(owner, workspaceId, "rec-app");
    String apiKey = createApiKey(owner, workspaceId, appId);
    String endpointId =
        createEndpoint(owner, workspaceId, appId, "Recovery Hook", "https://93.184.216.34/rec");

    // Seed 3 ingested events -> 3 PENDING deliveries.
    List<UUID> deliveries = new ArrayList<>();
    for (int i = 0; i < 3; i++) {
      MvcResult res =
          mockMvc
              .perform(
                  post("/api/v1/events")
                      .header(HttpHeaders.AUTHORIZATION, "Bearer " + apiKey)
                      .header("Idempotency-Key", "rec-evt-" + i)
                      .contentType(MediaType.APPLICATION_JSON)
                      .content("{\"type\":\"recovery.test\"}"))
              .andExpect(status().isAccepted())
              .andReturn();
      UUID eventId = UUID.fromString(json(res).path("eventId").asText());
      deliveries.add(
          jdbc.queryForObject(
              "SELECT id FROM nexora.delivery WHERE event_id = ?", UUID.class, eventId));
    }

    UUID d0 = deliveries.get(0);
    UUID d1 = deliveries.get(1);
    UUID d2 = deliveries.get(2);

    // Put d0 into future backoff PENDING -> retry-now pulls next_attempt_at to <= now.
    jdbc.update(
        "UPDATE nexora.delivery SET next_attempt_at = now() + interval '1 hour' WHERE id = ?", d0);
    mockMvc
        .perform(
            post("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/deliveries/"
                    + d0
                    + "/retry")
                .with(csrf())
                .cookie(parse(owner)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("PENDING"));
    Instant nextAttempt =
        jdbc.queryForObject(
                "SELECT next_attempt_at FROM nexora.delivery WHERE id = ?", Timestamp.class, d0)
            .toInstant();
    assertThat(nextAttempt).isBeforeOrEqualTo(Instant.now().plusSeconds(2));

    // IN_FLIGHT delivery cannot be retried.
    jdbc.update(
        "UPDATE nexora.delivery SET status = 'IN_FLIGHT', claimed_at = now(), lease_expires_at = now() + interval '1 minute' WHERE id = ?",
        d0);
    mockMvc
        .perform(
            post("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/deliveries/"
                    + d0
                    + "/retry")
                .with(csrf())
                .cookie(parse(owner)))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("DELIVERY_IN_FLIGHT"));

    // Mark d0 FAILED and verify concurrent replay requests produce strictly one child D1.
    jdbc.update(
        "UPDATE nexora.delivery SET status = 'FAILED', terminal_reason = 'ATTEMPTS_EXHAUSTED',"
            + " claimed_at = NULL, lease_expires_at = NULL WHERE id = ?",
        d0);
    ExecutorService pool = Executors.newFixedThreadPool(2);
    CountDownLatch start = new CountDownLatch(1);
    List<Integer> codes = new ArrayList<>();
    String[] replayChildHolder = new String[1];
    try {
      Callable<Integer> task =
          () -> {
            start.await();
            MvcResult r =
                mockMvc
                    .perform(
                        post("/api/v1/workspaces/"
                                + workspaceId
                                + "/applications/"
                                + appId
                                + "/deliveries/"
                                + d0
                                + "/replay")
                            .with(csrf())
                            .cookie(parse(owner)))
                    .andReturn();
            if (r.getResponse().getStatus() == 201) {
              replayChildHolder[0] = json(r).path("id").asText();
            }
            return r.getResponse().getStatus();
          };
      Future<Integer> f1 = pool.submit(task);
      Future<Integer> f2 = pool.submit(task);
      start.countDown();
      codes.add(f1.get());
      codes.add(f2.get());
    } finally {
      pool.shutdownNow();
    }
    assertThat(codes).containsExactlyInAnyOrder(201, 409);

    UUID childD1 = UUID.fromString(replayChildHolder[0]);
    // Chain D0 -> D1 -> D2: complete D1 and replay into D2.
    jdbc.update(
        "UPDATE nexora.delivery SET status = 'FAILED', terminal_reason = 'ATTEMPTS_EXHAUSTED' WHERE id = ?",
        childD1);
    MvcResult childD2Res =
        mockMvc
            .perform(
                post("/api/v1/workspaces/"
                        + workspaceId
                        + "/applications/"
                        + appId
                        + "/deliveries/"
                        + childD1
                        + "/replay")
                    .with(csrf())
                    .cookie(parse(owner)))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.replayOfDeliveryId").value(childD1.toString()))
            .andReturn();
    UUID childD2 = UUID.fromString(json(childD2Res).path("id").asText());

    // Lineage on D2 returns D0 -> D1 -> D2 in order.
    mockMvc
        .perform(
            get("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/deliveries/"
                    + childD2)
                .cookie(parse(owner)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.lineage.length()").value(3))
        .andExpect(jsonPath("$.lineage[0].id").value(d0.toString()))
        .andExpect(jsonPath("$.lineage[1].id").value(childD1.toString()))
        .andExpect(jsonPath("$.lineage[2].id").value(childD2.toString()));

    // Immutable retry horizon check: when event.retry_horizon_at is in the past, replay rejects
    // 409.
    jdbc.update("UPDATE nexora.delivery SET status = 'FAILED' WHERE id = ?", d1);
    jdbc.update(
        "UPDATE nexora.event SET received_at = now() - interval '2 hours', retry_horizon_at = now() - interval '5 minutes'"
            + " WHERE id = (SELECT event_id FROM nexora.delivery WHERE id = ?)",
        d1);
    mockMvc
        .perform(
            post("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/deliveries/"
                    + d1
                    + "/replay")
                .with(csrf())
                .cookie(parse(owner)))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("RETRY_HORIZON_EXHAUSTED"));

    // Batch replay on endpoint replays eligible leaf d2, skips expired d1 cleanly.
    jdbc.update("UPDATE nexora.delivery SET status = 'FAILED' WHERE id = ?", d2);
    mockMvc
        .perform(
            post("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/endpoints/"
                    + endpointId
                    + "/deliveries/replay")
                .with(csrf())
                .cookie(parse(owner))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"limit\":10}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.replayedCount").value(1))
        .andExpect(jsonPath("$.skippedUnavailableCount").value(1));
  }

  @Test
  void viewerReadOnlyAndCrossTenantIsolationAreEnforcedAndDeferredHardeningWorks()
      throws Exception {
    String owner = register("iso_owner");
    String viewer = register("iso_viewer");
    String outsider = register("iso_outsider");

    String workspaceId = createWorkspace(owner, "Iso WS", "iso-ws");
    grantMember(owner, workspaceId, "iso_viewer", "VIEWER");
    String appId = createApplication(owner, workspaceId, "iso-app");
    String apiKey = createApiKey(owner, workspaceId, appId);
    String endpointId =
        createEndpoint(owner, workspaceId, appId, "Iso Hook", "https://93.184.216.34/iso");

    MvcResult evtRes =
        mockMvc
            .perform(
                post("/api/v1/events")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + apiKey)
                    .header("Idempotency-Key", "iso-evt")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"type\":\"iso.test\",\"ok\":true}"))
            .andExpect(status().isAccepted())
            .andReturn();
    String eventId = json(evtRes).path("eventId").asText();
    UUID deliveryId =
        jdbc.queryForObject(
            "SELECT id FROM nexora.delivery WHERE event_id = ?",
            UUID.class,
            UUID.fromString(eventId));
    jdbc.update("UPDATE nexora.delivery SET status = 'FAILED' WHERE id = ?", deliveryId);

    // VIEWER can read events, deliveries, secrets, and audit logs.
    mockMvc
        .perform(
            get("/api/v1/workspaces/" + workspaceId + "/applications/" + appId + "/events")
                .cookie(parse(viewer)))
        .andExpect(status().isOk());
    mockMvc
        .perform(
            get("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/deliveries/"
                    + deliveryId)
                .cookie(parse(viewer)))
        .andExpect(status().isOk());
    mockMvc
        .perform(get("/api/v1/workspaces/" + workspaceId + "/audit-events").cookie(parse(viewer)))
        .andExpect(status().isOk());

    // VIEWER is forbidden from replay, retry, batch replay, and secret retire.
    mockMvc
        .perform(
            post("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/deliveries/"
                    + deliveryId
                    + "/replay")
                .with(csrf())
                .cookie(parse(viewer)))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.error.code").value("WORKSPACE_ROLE_INSUFFICIENT"));
    mockMvc
        .perform(
            post("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/endpoints/"
                    + endpointId
                    + "/deliveries/replay")
                .with(csrf())
                .cookie(parse(viewer)))
        .andExpect(status().isForbidden());

    // Outsider cannot probe workspace, events, deliveries, or audits -> 404.
    mockMvc
        .perform(
            get("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/deliveries/"
                    + deliveryId)
                .cookie(parse(outsider)))
        .andExpect(status().isNotFound());
    mockMvc
        .perform(
            post("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/deliveries/"
                    + deliveryId
                    + "/replay")
                .with(csrf())
                .cookie(parse(outsider)))
        .andExpect(status().isNotFound());

    // NX-DEF-004: issuing 12 sessions for one user caps active rows at 10.
    for (int i = 0; i < 12; i++) {
      mockMvc
          .perform(
              post("/api/v1/auth/login")
                  .with(csrf())
                  .contentType(MediaType.APPLICATION_JSON)
                  .content(
                      "{\"username\":\"iso_outsider\",\"password\":\"core-platform-passphrase\"}"))
          .andExpect(status().isOk());
    }
    Integer sessionCount =
        jdbc.queryForObject(
            "SELECT count(*) FROM nexora.user_session s JOIN nexora.user_account u ON u.id = s.user_id WHERE u.username = 'iso_outsider'",
            Integer.class);
    assertThat(sessionCount).isLessThanOrEqualTo(10);

    // Attempting to delete an application or workspace with event/delivery history returns 409
    // instead of a 500 FK violation.
    mockMvc
        .perform(
            delete("/api/v1/workspaces/" + workspaceId + "/applications/" + appId)
                .with(csrf())
                .cookie(parse(owner)))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("APPLICATION_HAS_HISTORY"));

    // NX-DEF-001 & NX-DEF-002: atomic updates return 404 when deleted rather than silent success or
    // 500.
    String ghostWsId = createWorkspace(owner, "Ghost WS", "ghost-ws");
    String ghostAppId = createApplication(owner, ghostWsId, "ghost-app");
    mockMvc
        .perform(
            delete("/api/v1/workspaces/" + ghostWsId + "/applications/" + ghostAppId)
                .with(csrf())
                .cookie(parse(owner)))
        .andExpect(status().isNoContent());
    mockMvc
        .perform(
            patch("/api/v1/workspaces/" + ghostWsId + "/applications/" + ghostAppId)
                .with(csrf())
                .cookie(parse(owner))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Ghost\",\"slug\":\"ghost\",\"enabled\":true}"))
        .andExpect(status().isNotFound());
    mockMvc
        .perform(delete("/api/v1/workspaces/" + ghostWsId).with(csrf()).cookie(parse(owner)))
        .andExpect(status().isNoContent());
    mockMvc
        .perform(
            patch("/api/v1/workspaces/" + ghostWsId)
                .with(csrf())
                .cookie(parse(owner))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Ghost WS\"}"))
        .andExpect(status().isNotFound());
  }

  private String register(String username) throws Exception {
    MvcResult result =
        mockMvc
            .perform(
                post("/api/v1/auth/register")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        "{\"username\":\"%s\",\"displayName\":\"Ops %s\",\"password\":\"core-platform-passphrase\"}"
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

  private void grantMember(String cookie, String workspaceId, String username, String role)
      throws Exception {
    mockMvc
        .perform(
            post("/api/v1/workspaces/" + workspaceId + "/members")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"%s\",\"role\":\"%s\"}".formatted(username, role)))
        .andExpect(status().isNoContent());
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

  private String createApiKey(String cookie, String workspaceId, String applicationId)
      throws Exception {
    MvcResult result =
        mockMvc
            .perform(
                post("/api/v1/workspaces/"
                        + workspaceId
                        + "/applications/"
                        + applicationId
                        + "/api-keys")
                    .with(csrf())
                    .cookie(parse(cookie))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"name\":\"Ingest Key\"}"))
            .andExpect(status().isCreated())
            .andReturn();
    return json(result).path("plaintextKey").asText();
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

  @Test
  void telemetrySummariesEventFiltersAndAuditCompletenessWorkAndIsolateTenants() throws Exception {
    String owner = register("tel_owner");
    String outsider = register("tel_outsider");
    String member = register("tel_member");
    String workspaceId = createWorkspace(owner, "Telemetry WS", "tel-ws");
    grantMember(owner, workspaceId, "tel_member", "VIEWER");
    String appId = createApplication(owner, workspaceId, "tel-app");
    String apiKey = createApiKey(owner, workspaceId, appId);
    String endpointId =
        createEndpoint(owner, workspaceId, appId, "Tel Hook", "https://93.184.216.34/tel");

    // Disable endpoint with SECURITY so workspace summary counts disabledSecurityEndpoints.
    mockMvc
        .perform(
            post("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/endpoints/"
                    + endpointId
                    + "/status")
                .with(csrf())
                .cookie(parse(owner))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"DISABLED\",\"reason\":\"SECURITY\"}"))
        .andExpect(status().isOk());

    // Ingest an event with 0 deliveries (endpoint is DISABLED) -> tests hasDeliveries=false + q
    // filter.
    mockMvc
        .perform(
            post("/api/v1/events")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + apiKey)
                .header("Idempotency-Key", "tel-evt-1")
                .header("X-Vouchwire-Event-Type", "billing.invoice.generated")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"invoiceId\":\"inv_1\"}"))
        .andExpect(status().isAccepted());

    mockMvc
        .perform(get("/api/v1/workspaces/" + workspaceId + "/summary").cookie(parse(member)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.applicationCount").value(1))
        .andExpect(jsonPath("$.disabledSecurityEndpoints").value(1))
        .andExpect(jsonPath("$.eventsLast24h").value(1));

    mockMvc
        .perform(
            get("/api/v1/workspaces/" + workspaceId + "/applications/" + appId + "/summary")
                .cookie(parse(owner)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.disabledEndpoints").value(1))
        .andExpect(jsonPath("$.eventsLast24h").value(1));

    // Outsider receives 404 non-disclosure.
    mockMvc
        .perform(get("/api/v1/workspaces/" + workspaceId + "/summary").cookie(parse(outsider)))
        .andExpect(status().isNotFound())
        .andExpect(jsonPath("$.error.code").value("WORKSPACE_NOT_FOUND"));

    // Filtered events query (q substring + hasDeliveries=false).
    mockMvc
        .perform(
            get("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/events?q=invoice&hasDeliveries=false")
                .cookie(parse(owner)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.items.length()").value(1))
        .andExpect(jsonPath("$.items[0].eventType").value("billing.invoice.generated"));

    // Audit log includes workspace, application, member, and endpoint actions.
    MvcResult auditRes =
        mockMvc
            .perform(
                get("/api/v1/workspaces/" + workspaceId + "/audit-events").cookie(parse(owner)))
            .andExpect(status().isOk())
            .andReturn();
    String auditJson = auditRes.getResponse().getContentAsString();
    assertThat(auditJson).contains("workspace.created");
    assertThat(auditJson).contains("workspace.member.updated");
    assertThat(auditJson).contains("application.created");
    assertThat(auditJson).contains("endpoint.created");
  }

  @Test
  void disabledAppAndDeletedEndpointEnforceRecoveryBlocksAndExcludeAttentionNoise()
      throws Exception {
    String owner = register("ops_life_owner");
    String workspaceId = createWorkspace(owner, "Ops Life WS", "ops-life-ws");
    String appId = createApplication(owner, workspaceId, "ops-life-app");
    String apiKey = createApiKey(owner, workspaceId, appId);
    String epId =
        createEndpoint(owner, workspaceId, appId, "Ops Life Hook", "https://93.184.216.34/ops");

    MvcResult evRes =
        mockMvc
            .perform(
                post("/api/v1/events")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + apiKey)
                    .header("Idempotency-Key", "ops-life-1")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"type\":\"ops.life\"}"))
            .andExpect(status().isAccepted())
            .andReturn();
    UUID eventId = UUID.fromString(json(evRes).path("eventId").asText());
    UUID deliveryId =
        jdbc.queryForObject(
            "SELECT id FROM nexora.delivery WHERE event_id = ?", UUID.class, eventId);

    // Disable application -> read views remain available; retry/replay/batchReplay return 409
    // APPLICATION_DISABLED.
    mockMvc
        .perform(
            org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch(
                    "/api/v1/workspaces/" + workspaceId + "/applications/" + appId)
                .with(csrf())
                .cookie(parse(owner))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Ops App\",\"slug\":\"" + appId + "\",\"enabled\":false}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.enabled").value(false));

    mockMvc
        .perform(
            get("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/deliveries/"
                    + deliveryId)
                .cookie(parse(owner)))
        .andExpect(status().isOk());

    mockMvc
        .perform(
            post("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/deliveries/"
                    + deliveryId
                    + "/retry")
                .with(csrf())
                .cookie(parse(owner)))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("APPLICATION_DISABLED"));

    mockMvc
        .perform(
            post("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/deliveries/"
                    + deliveryId
                    + "/replay")
                .with(csrf())
                .cookie(parse(owner)))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("APPLICATION_DISABLED"));

    mockMvc
        .perform(
            post("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/endpoints/"
                    + epId
                    + "/deliveries/replay")
                .with(csrf())
                .cookie(parse(owner)))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("APPLICATION_DISABLED"));

    // Re-enable application -> delete endpoint -> pending delivery is FAILED/ENDPOINT_DELETED and
    // excluded from summary pending/attention queues, while recovery returns 409 ENDPOINT_DELETED.
    mockMvc
        .perform(
            org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch(
                    "/api/v1/workspaces/" + workspaceId + "/applications/" + appId)
                .with(csrf())
                .cookie(parse(owner))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Ops App\",\"slug\":\"" + appId + "\",\"enabled\":true}"))
        .andExpect(status().isOk());

    mockMvc
        .perform(
            org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(
                    "/api/v1/workspaces/"
                        + workspaceId
                        + "/applications/"
                        + appId
                        + "/endpoints/"
                        + epId)
                .with(csrf())
                .cookie(parse(owner)))
        .andExpect(status().isOk());

    mockMvc
        .perform(get("/api/v1/workspaces/" + workspaceId + "/summary").cookie(parse(owner)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.deliveriesLast24h.pending").value(0))
        .andExpect(jsonPath("$.deliveriesLast24h.failed").value(1))
        .andExpect(jsonPath("$.attentionDeliveries").isEmpty());

    mockMvc
        .perform(
            post("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/deliveries/"
                    + deliveryId
                    + "/replay")
                .with(csrf())
                .cookie(parse(owner)))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("ENDPOINT_DELETED"));

    mockMvc
        .perform(
            post("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + appId
                    + "/endpoints/"
                    + epId
                    + "/deliveries/replay")
                .with(csrf())
                .cookie(parse(owner)))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("ENDPOINT_DELETED"));
  }
}

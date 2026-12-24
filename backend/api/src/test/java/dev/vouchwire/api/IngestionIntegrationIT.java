package dev.vouchwire.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.vouchwire.api.foundation.EndpointUrlPolicy;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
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
 * B0.2 ingestion over the real HTTP surface: API-key authentication, payload bounds, idempotency
 * and duplicate suppression, cross-tenant isolation, transactional delivery fanout and two-thread
 * duplicate concurrency.
 */
@SpringBootTest(
    properties = {
      "vouchwire.rate-limit.ip-max-requests=10000",
      "vouchwire.rate-limit.account-max-requests=10000"
    })
@AutoConfigureMockMvc
@Testcontainers
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class IngestionIntegrationIT {

  @Container
  private static final PostgreSQLContainer<?> POSTGRES =
      new PostgreSQLContainer<>("postgres:17-alpine");

  @DynamicPropertySource
  static void databaseProperties(DynamicPropertyRegistry registry) {
    registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
    registry.add("spring.datasource.username", POSTGRES::getUsername);
    registry.add("spring.datasource.password", POSTGRES::getPassword);
  }

  @TestConfiguration(proxyBeanMethods = false)
  static class Harness {
    @Bean
    @Primary
    EndpointUrlPolicy testEndpointUrlPolicy() {
      return new EndpointUrlPolicy(
          host -> {
            if ("example.com".equalsIgnoreCase(host)) {
              return new InetAddress[] {InetAddress.getByName("93.184.216.34")};
            }
            throw new UnknownHostException(host);
          });
    }
  }

  @Autowired private MockMvc mockMvc;
  @Autowired private ObjectMapper objectMapper;
  @Autowired private JdbcTemplate jdbc;

  private String register(String username) throws Exception {
    MvcResult result =
        mockMvc
            .perform(
                post("/api/v1/auth/register")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        """
                        {"username":"%s","displayName":"Ingest %s","password":"core-platform-passphrase"}
                        """
                            .formatted(username, username)))
            .andExpect(status().isCreated())
            .andReturn();
    String rawCookie = result.getResponse().getHeader(HttpHeaders.SET_COOKIE);
    assertThat(rawCookie).contains("HttpOnly").contains("SameSite=Lax");
    return rawCookie.substring(0, rawCookie.indexOf(';'));
  }

  private JsonNode json(MvcResult result) throws Exception {
    return objectMapper.readTree(result.getResponse().getContentAsString());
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
      String cookie, String workspaceId, String applicationId, String name) throws Exception {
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
                    .content(
                        "{\"name\":\"%s\",\"url\":\"https://example.com/hooks/%s\"}"
                            .formatted(name, name)))
            .andExpect(status().isCreated())
            .andReturn();
    JsonNode body = json(result);
    JsonNode endpoint = body.path("endpoint");
    return endpoint.has("id") ? endpoint.path("id").asText() : body.path("id").asText();
  }

  private String createKey(String cookie, String workspaceId, String applicationId)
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
                    .content("{\"name\":\"Ingestion key\"}"))
            .andExpect(status().isCreated())
            .andReturn();
    return json(result).path("plaintextKey").asText();
  }

  private MvcResult ingest(String key, String idempotencyKey, String body) throws Exception {
    return mockMvc
        .perform(
            post("/api/v1/events")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + key)
                .header("Idempotency-Key", idempotencyKey)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body))
        .andReturn();
  }

  private long eventCount(String applicationId, String eventType) {
    Long count =
        jdbc.queryForObject(
            "SELECT count(*) FROM nexora.event WHERE application_id = ? AND event_type = ?",
            Long.class,
            java.util.UUID.fromString(applicationId),
            eventType);
    return count == null ? 0 : count;
  }

  @Test
  @Order(9)
  void pausedAndDeletedEndpointsReceiveNoNewDeliveries() throws Exception {
    String cookie = register("ig_life");
    String workspaceId = createWorkspace(cookie, "Ingest Lifecycle", "ig-life");
    String applicationId = createApplication(cookie, workspaceId, "ig-life-app");
    String key = createKey(cookie, workspaceId, applicationId);
    String endpointId = createEndpoint(cookie, workspaceId, applicationId, "life");
    String endpointsPath =
        "/api/v1/workspaces/" + workspaceId + "/applications/" + applicationId + "/endpoints";

    mockMvc
        .perform(
            post(endpointsPath + "/" + endpointId + "/status")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"PAUSED\"}"))
        .andExpect(status().isOk());
    assertThat(
            ingest(key, "ig-life-1", "{\"type\":\"life.created\",\"n\":1}")
                .getResponse()
                .getStatus())
        .isEqualTo(202);
    assertThat(deliveryCount(applicationId, "life.created")).isZero();

    mockMvc
        .perform(
            post(endpointsPath + "/" + endpointId + "/status")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"ACTIVE\"}"))
        .andExpect(status().isOk());
    assertThat(
            ingest(key, "ig-life-2", "{\"type\":\"life.created\",\"n\":2}")
                .getResponse()
                .getStatus())
        .isEqualTo(202);
    assertThat(deliveryCount(applicationId, "life.created")).isEqualTo(1);

    mockMvc
        .perform(
            org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(
                    endpointsPath + "/" + endpointId)
                .with(csrf())
                .cookie(parse(cookie)))
        .andExpect(status().is2xxSuccessful());
    assertThat(
            ingest(key, "ig-life-3", "{\"type\":\"life.created\",\"n\":3}")
                .getResponse()
                .getStatus())
        .isEqualTo(202);
    assertThat(deliveryCount(applicationId, "life.created")).isEqualTo(1);
  }

  private long deliveryCount(String applicationId, String eventType) {
    Long count =
        jdbc.queryForObject(
            "SELECT count(*) FROM nexora.delivery d"
                + " JOIN nexora.event e ON e.id = d.event_id"
                + " WHERE e.application_id = ? AND e.event_type = ?",
            Long.class,
            java.util.UUID.fromString(applicationId),
            eventType);
    return count == null ? 0 : count;
  }

  @Test
  @Order(1)
  void missingInvalidAndUnkeyedRequestsAreRejected() throws Exception {
    String cookie = register("ig_auth");
    String workspaceId = createWorkspace(cookie, "Ingest Auth", "ig-auth");
    String applicationId = createApplication(cookie, workspaceId, "ig-auth-app");
    String key = createKey(cookie, workspaceId, applicationId);

    MvcResult missingHeader =
        mockMvc
            .perform(
                post("/api/v1/events")
                    .header("Idempotency-Key", "ig-no-auth")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"type\":\"probe\"}"))
            .andReturn();
    assertThat(missingHeader.getResponse().getStatus()).isEqualTo(401);

    assertThat(
            ingest("vwk_live_invalidkey.value", "ig-bad-key", "{\"type\":\"probe\"}")
                .getResponse()
                .getStatus())
        .isEqualTo(401);

    MvcResult noIdempotency =
        mockMvc
            .perform(
                post("/api/v1/events")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + key)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"type\":\"probe\"}"))
            .andReturn();
    assertThat(noIdempotency.getResponse().getStatus()).isEqualTo(400);
  }

  @Test
  @Order(2)
  void payloadsOverTheConfiguredLimitAreRejectedWith413() throws Exception {
    String cookie = register("ig_big");
    String workspaceId = createWorkspace(cookie, "Ingest Big", "ig-big");
    String applicationId = createApplication(cookie, workspaceId, "ig-big-app");
    String key = createKey(cookie, workspaceId, applicationId);

    String oversized = "{\"type\":\"oversize\",\"pad\":\"" + "x".repeat(300 * 1024) + "\"}";
    MvcResult result = ingest(key, "ig-oversize", oversized);
    assertThat(result.getResponse().getStatus()).isEqualTo(413);
    assertThat(eventCount(applicationId, "oversize")).isZero();
  }

  @Test
  @Order(3)
  void successfulIngestionFansOutToEveryActiveEndpoint() throws Exception {
    String cookie = register("ig_fan");
    String workspaceId = createWorkspace(cookie, "Ingest Fanout", "ig-fan");
    String applicationId = createApplication(cookie, workspaceId, "ig-fan-app");
    String key = createKey(cookie, workspaceId, applicationId);
    createEndpoint(cookie, workspaceId, applicationId, "first");
    createEndpoint(cookie, workspaceId, applicationId, "second");

    MvcResult accepted = ingest(key, "ig-fan-1", "{\"type\":\"fanout.created\",\"n\":1}");
    assertThat(accepted.getResponse().getStatus()).isEqualTo(202);
    JsonNode body = json(accepted);
    assertThat(body.path("duplicate").asBoolean()).isFalse();
    assertThat(body.path("deliveries").asInt()).isEqualTo(2);
    assertThat(eventCount(applicationId, "fanout.created")).isEqualTo(1);
    assertThat(deliveryCount(applicationId, "fanout.created")).isEqualTo(2);
  }

  @Test
  @Order(4)
  void replayingTheSameKeyAndPayloadSuppressesTheDuplicate() throws Exception {
    String cookie = register("ig_dup");
    String workspaceId = createWorkspace(cookie, "Ingest Duplicate", "ig-dup");
    String applicationId = createApplication(cookie, workspaceId, "ig-dup-app");
    String key = createKey(cookie, workspaceId, applicationId);

    String payload = "{\"type\":\"dup.created\",\"n\":2}";
    MvcResult first = ingest(key, "ig-dup-key", payload);
    assertThat(first.getResponse().getStatus()).isEqualTo(202);
    String firstEventId = json(first).path("eventId").asText();

    MvcResult second = ingest(key, "ig-dup-key", payload);
    assertThat(second.getResponse().getStatus()).isEqualTo(200);
    JsonNode secondBody = json(second);
    assertThat(secondBody.path("duplicate").asBoolean()).isTrue();
    assertThat(secondBody.path("eventId").asText()).isEqualTo(firstEventId);
    assertThat(secondBody.path("deliveries").asInt()).isZero();

    assertThat(eventCount(applicationId, "dup.created")).isEqualTo(1);
  }

  @Test
  @Order(5)
  void reusingAKeyWithADifferentPayloadConflicts() throws Exception {
    String cookie = register("ig_conf");
    String workspaceId = createWorkspace(cookie, "Ingest Conflict", "ig-conf");
    String applicationId = createApplication(cookie, workspaceId, "ig-conf-app");
    String key = createKey(cookie, workspaceId, applicationId);

    assertThat(
            ingest(key, "ig-conf-key", "{\"type\":\"conflict.created\",\"n\":1}")
                .getResponse()
                .getStatus())
        .isEqualTo(202);
    assertThat(
            ingest(key, "ig-conf-key", "{\"type\":\"conflict.created\",\"n\":2}")
                .getResponse()
                .getStatus())
        .isEqualTo(409);
    assertThat(eventCount(applicationId, "conflict.created")).isEqualTo(1);
  }

  @Test
  @Order(6)
  void idempotencyKeysAreScopedPerApplicationAcrossTenants() throws Exception {
    String firstCookie = register("ig_ten_a");
    String firstWorkspace = createWorkspace(firstCookie, "Ingest Ten A", "ig-ten-a");
    String firstApp = createApplication(firstCookie, firstWorkspace, "ig-ten-a-app");
    String firstKey = createKey(firstCookie, firstWorkspace, firstApp);

    String secondCookie = register("ig_ten_b");
    String secondWorkspace = createWorkspace(secondCookie, "Ingest Ten B", "ig-ten-b");
    String secondApp = createApplication(secondCookie, secondWorkspace, "ig-ten-b-app");
    String secondKey = createKey(secondCookie, secondWorkspace, secondApp);

    MvcResult first =
        ingest(firstKey, "ig-shared-key", "{\"type\":\"tenant.scoped\",\"tenant\":\"a\"}");
    MvcResult second =
        ingest(secondKey, "ig-shared-key", "{\"type\":\"tenant.scoped\",\"tenant\":\"b\"}");
    assertThat(first.getResponse().getStatus()).isEqualTo(202);
    assertThat(second.getResponse().getStatus()).isEqualTo(202);
    assertThat(json(first).path("eventId").asText())
        .isNotEqualTo(json(second).path("eventId").asText());

    assertThat(eventCount(firstApp, "tenant.scoped")).isEqualTo(1);
    assertThat(eventCount(secondApp, "tenant.scoped")).isEqualTo(1);
  }

  @Test
  @Order(7)
  void concurrentDuplicatesAcceptExactlyOneEvent() throws Exception {
    String cookie = register("ig_race");
    String workspaceId = createWorkspace(cookie, "Ingest Race", "ig-race");
    String applicationId = createApplication(cookie, workspaceId, "ig-race-app");
    String key = createKey(cookie, workspaceId, applicationId);
    createEndpoint(cookie, workspaceId, applicationId, "race");

    String payload = "{\"type\":\"race.created\",\"n\":7}";
    ExecutorService executor = Executors.newFixedThreadPool(2);
    CountDownLatch start = new CountDownLatch(1);
    List<Future<Integer>> futures = new ArrayList<>();
    try {
      for (int i = 0; i < 2; i++) {
        futures.add(
            executor.submit(
                () -> {
                  start.await();
                  return ingest(key, "ig-race-key", payload).getResponse().getStatus();
                }));
      }
      start.countDown();
      List<Integer> statuses = new ArrayList<>();
      for (Future<Integer> future : futures) {
        statuses.add(future.get(30, TimeUnit.SECONDS));
      }
      statuses.sort(Comparator.naturalOrder());
      assertThat(statuses).containsExactly(200, 202);
    } finally {
      executor.shutdownNow();
    }

    assertThat(eventCount(applicationId, "race.created")).isEqualTo(1);
    assertThat(deliveryCount(applicationId, "race.created")).isEqualTo(1);
  }

  @Test
  @Order(20)
  void replayCanAddADeliveryWhileOriginalFanoutStaysUnique() throws Exception {
    String cookie = register("ig_replay");
    String workspaceId = createWorkspace(cookie, "Ingest Replay", "ig-replay");
    String applicationId = createApplication(cookie, workspaceId, "ig-replay-app");
    String key = createKey(cookie, workspaceId, applicationId);
    String endpointId = createEndpoint(cookie, workspaceId, applicationId, "replay");

    MvcResult accepted = ingest(key, "ig-replay-1", "{\"type\":\"replay.created\",\"n\":1}");
    assertThat(accepted.getResponse().getStatus()).isEqualTo(202);
    String eventId = json(accepted).path("eventId").asText();

    UUID event = UUID.fromString(eventId);
    UUID workspace = UUID.fromString(workspaceId);
    UUID application = UUID.fromString(applicationId);
    UUID endpoint = UUID.fromString(endpointId);
    UUID originalId =
        jdbc.queryForObject(
            "SELECT id FROM nexora.delivery WHERE event_id = ? AND endpoint_id = ?",
            UUID.class,
            event,
            endpoint);
    assertThat(originalId).isNotNull();

    assertThat(
            jdbc.update(
                "INSERT INTO nexora.delivery (id, workspace_id, application_id, event_id,"
                    + " endpoint_id, replay_of_delivery_id, next_attempt_at)"
                    + " VALUES (?,?,?,?,?,?, now())",
                UUID.randomUUID(),
                workspace,
                application,
                event,
                endpoint,
                originalId))
        .isEqualTo(1);
    assertThat(deliveryCount(applicationId, "replay.created")).isEqualTo(2);

    org.assertj.core.api.Assertions.assertThatThrownBy(
            () ->
                jdbc.update(
                    "INSERT INTO nexora.delivery (id, workspace_id, application_id, event_id,"
                        + " endpoint_id, next_attempt_at) VALUES (?,?,?,?,?, now())",
                    UUID.randomUUID(),
                    workspace,
                    application,
                    event,
                    endpoint))
        .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);

    org.assertj.core.api.Assertions.assertThatThrownBy(
            () ->
                jdbc.update(
                    "INSERT INTO nexora.delivery (id, workspace_id, application_id, event_id,"
                        + " endpoint_id, replay_of_delivery_id, next_attempt_at)"
                        + " VALUES (?,?,?,?,?,?, now())",
                    UUID.randomUUID(),
                    workspace,
                    application,
                    event,
                    endpoint,
                    originalId))
        .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
  }

  @Test
  @Order(21)
  void concurrentOriginalFanoutWritesExactlyOneDeliveryPerEndpoint() throws Exception {
    String cookie = register("ig_fanout");
    String workspaceId = createWorkspace(cookie, "Ingest Fanout", "ig-fanout");
    String applicationId = createApplication(cookie, workspaceId, "ig-fanout-app");
    String key = createKey(cookie, workspaceId, applicationId);
    createEndpoint(cookie, workspaceId, applicationId, "fanout-one");

    MvcResult accepted = ingest(key, "ig-fanout-1", "{\"type\":\"fanout.original\",\"n\":1}");
    assertThat(accepted.getResponse().getStatus()).isEqualTo(202);
    String eventId = json(accepted).path("eventId").asText();

    String lateEndpoint = createEndpoint(cookie, workspaceId, applicationId, "fanout-two");
    assertThat(deliveryCount(applicationId, "fanout.original")).isEqualTo(1);

    UUID event = UUID.fromString(eventId);
    UUID workspace = UUID.fromString(workspaceId);
    UUID application = UUID.fromString(applicationId);
    UUID endpoint = UUID.fromString(lateEndpoint);

    ExecutorService executor = Executors.newFixedThreadPool(2);
    CountDownLatch start = new CountDownLatch(1);
    List<Future<Integer>> futures = new ArrayList<>();
    try {
      for (int i = 0; i < 2; i++) {
        futures.add(
            executor.submit(
                () -> {
                  start.await();
                  try {
                    jdbc.update(
                        "INSERT INTO nexora.delivery (id, workspace_id, application_id, event_id,"
                            + " endpoint_id, next_attempt_at) VALUES (?,?,?,?,?, now())",
                        UUID.randomUUID(),
                        workspace,
                        application,
                        event,
                        endpoint);
                    return 1;
                  } catch (org.springframework.dao.DataIntegrityViolationException conflict) {
                    return 0;
                  }
                }));
      }
      start.countDown();
      int inserted = 0;
      for (Future<Integer> future : futures) {
        inserted += future.get(30, TimeUnit.SECONDS);
      }
      assertThat(inserted).isEqualTo(1);
    } finally {
      executor.shutdownNow();
    }

    Long deliveries =
        jdbc.queryForObject(
            "SELECT count(*) FROM nexora.delivery WHERE event_id = ? AND endpoint_id = ?",
            Long.class,
            event,
            endpoint);
    assertThat(deliveries).isEqualTo(1L);
  }

  @Test
  @Order(22)
  void idempotencyRowsCannotLinkAnEventFromAnotherApplication() throws Exception {
    String cookieA = register("ig_fk_a");
    String workspaceA = createWorkspace(cookieA, "Ingest Fk A", "ig-fk-a");
    String applicationA = createApplication(cookieA, workspaceA, "ig-fk-a-app");
    String keyA = createKey(cookieA, workspaceA, applicationA);
    MvcResult eventA = ingest(keyA, "ig-fk-a", "{\"type\":\"fk.created\",\"n\":1}");
    assertThat(eventA.getResponse().getStatus()).isEqualTo(202);
    String eventAId = json(eventA).path("eventId").asText();

    String cookieB = register("ig_fk_b");
    String workspaceB = createWorkspace(cookieB, "Ingest Fk B", "ig-fk-b");
    String applicationB = createApplication(cookieB, workspaceB, "ig-fk-b-app");
    String keyB = createKey(cookieB, workspaceB, applicationB);
    MvcResult eventB = ingest(keyB, "ig-fk-b", "{\"type\":\"fk.created\",\"n\":2}");
    assertThat(eventB.getResponse().getStatus()).isEqualTo(202);
    String eventBId = json(eventB).path("eventId").asText();

    String fingerprint = "a".repeat(64);
    UUID applicationBUuid = UUID.fromString(applicationB);
    UUID workspaceBUuid = UUID.fromString(workspaceB);

    org.assertj.core.api.Assertions.assertThatThrownBy(
            () ->
                jdbc.update(
                    "INSERT INTO nexora.event_idempotency (application_id, workspace_id,"
                        + " idempotency_key, request_fingerprint, event_id) VALUES (?,?,?,?,?)",
                    applicationBUuid,
                    workspaceBUuid,
                    "ig-cross-tenant",
                    fingerprint,
                    UUID.fromString(eventAId)))
        .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);

    assertThat(
            jdbc.update(
                "INSERT INTO nexora.event_idempotency (application_id, workspace_id,"
                    + " idempotency_key, request_fingerprint, event_id) VALUES (?,?,?,?,?)",
                applicationBUuid,
                workspaceBUuid,
                "ig-cross-tenant-ok",
                fingerprint,
                UUID.fromString(eventBId)))
        .isEqualTo(1);
  }

  @Test
  @Order(23)
  void payloadSizeAllowsUpTo256KbWhileRejecting256KbPlusOneAndKeepingControlPlaneAt32Kb()
      throws Exception {
    String cookie = register("ig_bounds");
    String workspaceId = createWorkspace(cookie, "Ingest Bounds", "ig-bounds");
    String applicationId = createApplication(cookie, workspaceId, "ig-bounds-app");
    String key = createKey(cookie, workspaceId, applicationId);

    // 32,769 bytes (> RateLimitProperties default 32,768) must reach IngestionController and
    // succeed.
    byte[] payload33K = sizedJsonPayload(32_769);
    mockMvc
        .perform(
            post("/api/v1/events")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + key)
                .header("Idempotency-Key", "ig-33k-len")
                .contentType(MediaType.APPLICATION_JSON)
                .content(payload33K))
        .andExpect(status().isAccepted());

    mockMvc
        .perform(
            post("/api/v1/events")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + key)
                .header("Idempotency-Key", "ig-33k-chunked")
                .contentType(MediaType.APPLICATION_JSON)
                .content(payload33K)
                .with(
                    req -> {
                      req.removeHeader("Content-Length");
                      return req;
                    }))
        .andExpect(status().isAccepted());

    // Exact 262,144 bytes succeeds.
    byte[] payload256K = sizedJsonPayload(262_144);
    mockMvc
        .perform(
            post("/api/v1/events")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + key)
                .header("Idempotency-Key", "ig-256k-exact")
                .contentType(MediaType.APPLICATION_JSON)
                .content(payload256K))
        .andExpect(status().isAccepted());

    // 262,145 bytes fails with 413 on both Content-Length and chunked paths.
    byte[] payload256KPlusOne = sizedJsonPayload(262_145);
    mockMvc
        .perform(
            post("/api/v1/events")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + key)
                .header("Idempotency-Key", "ig-256k-plus-len")
                .contentType(MediaType.APPLICATION_JSON)
                .content(payload256KPlusOne))
        .andExpect(status().isPayloadTooLarge());

    mockMvc
        .perform(
            post("/api/v1/events")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + key)
                .header("Idempotency-Key", "ig-256k-plus-chunk")
                .contentType(MediaType.APPLICATION_JSON)
                .content(payload256KPlusOne)
                .with(
                    req -> {
                      req.removeHeader("Content-Length");
                      return req;
                    }))
        .andExpect(status().isPayloadTooLarge());

    // Unrelated control-plane JSON mutations remain capped at 32,768 bytes.
    mockMvc
        .perform(
            post("/api/v1/workspaces")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"" + "x".repeat(33_000) + "\",\"slug\":\"too-big\"}"))
        .andExpect(status().isPayloadTooLarge());
  }

  @Test
  @Order(24)
  void contentTypeIsValidatedPreservedAndOriginalRemainsAuthoritativeOnDuplicates()
      throws Exception {
    String cookie = register("ig_ct");
    String workspaceId = createWorkspace(cookie, "Ingest CT", "ig-ct");
    String applicationId = createApplication(cookie, workspaceId, "ig-ct-app");
    String key = createKey(cookie, workspaceId, applicationId);

    byte[] rawText = "plain text webhook payload".getBytes(java.nio.charset.StandardCharsets.UTF_8);
    MvcResult accepted =
        mockMvc
            .perform(
                post("/api/v1/events")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + key)
                    .header("Idempotency-Key", "ig-ct-1")
                    .header("X-Vouchwire-Event-Type", "plain.alert")
                    .contentType("text/plain; charset=utf-8")
                    .content(rawText))
            .andExpect(status().isAccepted())
            .andReturn();
    UUID eventId = UUID.fromString(json(accepted).path("eventId").asText());

    assertThat(
            jdbc.queryForObject(
                "SELECT content_type FROM nexora.event WHERE id = ?", String.class, eventId))
        .isEqualTo("text/plain;charset=utf-8");

    // Duplicate with same key+payload and different valid Content-Type preserves original
    // content_type.
    MvcResult dup =
        mockMvc
            .perform(
                post("/api/v1/events")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + key)
                    .header("Idempotency-Key", "ig-ct-1")
                    .header("X-Vouchwire-Event-Type", "plain.alert")
                    .contentType("application/octet-stream")
                    .content(rawText))
            .andExpect(status().isOk())
            .andReturn();
    assertThat(json(dup).path("duplicate").asBoolean()).isTrue();
    assertThat(json(dup).path("eventId").asText()).isEqualTo(eventId.toString());
    assertThat(
            jdbc.queryForObject(
                "SELECT content_type FROM nexora.event WHERE id = ?", String.class, eventId))
        .isEqualTo("text/plain;charset=utf-8");

    // Wildcard, malformed, and overly long Content-Type values are rejected with 400.
    for (String badType :
        List.of("*/*", "not-a-media-type", "text/plain; param=" + "a".repeat(250))) {
      mockMvc
          .perform(
              post("/api/v1/events")
                  .header(HttpHeaders.AUTHORIZATION, "Bearer " + key)
                  .header("Idempotency-Key", "ig-ct-bad-" + badType.length())
                  .header("X-Vouchwire-Event-Type", "plain.alert")
                  .header(HttpHeaders.CONTENT_TYPE, badType)
                  .content(rawText))
          .andExpect(status().isBadRequest());
    }
  }

  @Test
  void wildcardSubscriptionReceivesArbitraryEventsAlongsideExactSubscribers() throws Exception {
    String cookie = register("ig_wild");
    String workspaceId = createWorkspace(cookie, "Wildcard Workspace", "ig-wild-ws");
    String applicationId = createApplication(cookie, workspaceId, "ig-wild-app");
    String key = createKey(cookie, workspaceId, applicationId);
    String epWild = createEndpoint(cookie, workspaceId, applicationId, "wild-sink");
    String epExact = createEndpoint(cookie, workspaceId, applicationId, "exact-sink");

    mockMvc
        .perform(
            post("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + applicationId
                    + "/endpoints/"
                    + epWild
                    + "/subscriptions")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"eventType\":\"*\"}"))
        .andExpect(status().isCreated());
    mockMvc
        .perform(
            post("/api/v1/workspaces/"
                    + workspaceId
                    + "/applications/"
                    + applicationId
                    + "/endpoints/"
                    + epExact
                    + "/subscriptions")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"eventType\":\"invoice.paid\"}"))
        .andExpect(status().isCreated());

    MvcResult r1 = ingest(key, "wild-ev-1", "{\"type\":\"customer.created\"}");
    assertThat(r1.getResponse().getStatus()).isEqualTo(202);
    assertThat(json(r1).path("deliveries").asInt()).isEqualTo(1);
    java.util.UUID ev1 = java.util.UUID.fromString(json(r1).path("eventId").asText());
    assertThat(
            jdbc.queryForObject(
                "SELECT count(*) FROM nexora.delivery WHERE event_id = ? AND endpoint_id = ?",
                Integer.class,
                ev1,
                java.util.UUID.fromString(epWild)))
        .isEqualTo(1);
    assertThat(
            jdbc.queryForObject(
                "SELECT count(*) FROM nexora.delivery WHERE event_id = ? AND endpoint_id = ?",
                Integer.class,
                ev1,
                java.util.UUID.fromString(epExact)))
        .isZero();

    MvcResult r2 = ingest(key, "wild-ev-2", "{\"type\":\"invoice.paid\"}");
    assertThat(r2.getResponse().getStatus()).isEqualTo(202);
    assertThat(json(r2).path("deliveries").asInt()).isEqualTo(2);
    java.util.UUID ev2 = java.util.UUID.fromString(json(r2).path("eventId").asText());
    assertThat(
            jdbc.queryForObject(
                "SELECT count(*) FROM nexora.delivery WHERE event_id = ?", Integer.class, ev2))
        .isEqualTo(2);
  }

  @Test
  void disabledApplicationRejectsIngestionWithoutBurningIdempotencyKeyAndReenableAcceptsRetry()
      throws Exception {
    String cookie = register("ig_dis");
    String workspaceId = createWorkspace(cookie, "Disable Workspace", "ig-dis-ws");
    String applicationId = createApplication(cookie, workspaceId, "ig-dis-app");
    String key = createKey(cookie, workspaceId, applicationId);
    createEndpoint(cookie, workspaceId, applicationId, "dis-hook");

    // Disable application via HTTP API.
    MvcResult disabledApp =
        mockMvc
            .perform(
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch(
                        "/api/v1/workspaces/" + workspaceId + "/applications/" + applicationId)
                    .with(csrf())
                    .cookie(parse(cookie))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        "{\"name\":\"App ig-dis-app\",\"slug\":\"ig-dis-app\",\"enabled\":false}"))
            .andExpect(status().isOk())
            .andReturn();
    assertThat(json(disabledApp).path("enabled").asBoolean()).isFalse();

    MvcResult rejected = ingest(key, "dis-idem-1", "{\"type\":\"invoice.paid\"}");
    assertThat(rejected.getResponse().getStatus()).isEqualTo(409);
    assertThat(json(rejected).path("error").path("code").asText())
        .isEqualTo("APPLICATION_DISABLED");

    assertThat(
            jdbc.queryForObject(
                "SELECT count(*) FROM nexora.event_idempotency WHERE application_id = ?::uuid",
                Integer.class,
                applicationId))
        .isZero();
    assertThat(
            jdbc.queryForObject(
                "SELECT count(*) FROM nexora.event WHERE application_id = ?::uuid",
                Integer.class,
                applicationId))
        .isZero();

    // Re-enable application and retry with exact same Idempotency-Key -> succeeds cleanly.
    MvcResult enabledApp =
        mockMvc
            .perform(
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch(
                        "/api/v1/workspaces/" + workspaceId + "/applications/" + applicationId)
                    .with(csrf())
                    .cookie(parse(cookie))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        "{\"name\":\"App ig-dis-app\",\"slug\":\"ig-dis-app\",\"enabled\":true}"))
            .andExpect(status().isOk())
            .andReturn();
    assertThat(json(enabledApp).path("enabled").asBoolean()).isTrue();

    MvcResult accepted = ingest(key, "dis-idem-1", "{\"type\":\"invoice.paid\"}");
    assertThat(accepted.getResponse().getStatus()).isEqualTo(202);
    assertThat(json(accepted).path("deliveries").asInt()).isEqualTo(1);
    assertThat(json(accepted).path("duplicate").asBoolean()).isFalse();
  }

  @Test
  void concurrentIngestionVsApplicationDisableIsOrderedWithZeroOrphanDeliveries() throws Exception {
    String cookie = register("ig_dis_race");
    String workspaceId = createWorkspace(cookie, "Dis Race Workspace", "ig-dis-race-ws");
    String applicationId = createApplication(cookie, workspaceId, "ig-dis-race-app");
    String key = createKey(cookie, workspaceId, applicationId);
    createEndpoint(cookie, workspaceId, applicationId, "dis-race-hook");

    for (int iter = 0; iter < 5; iter++) {
      jdbc.update("UPDATE nexora.application SET enabled = true WHERE id = ?::uuid", applicationId);
      CountDownLatch start = new CountDownLatch(1);
      ExecutorService pool = Executors.newFixedThreadPool(2);
      final int idx = iter;
      try {
        Future<Integer> ingestRes =
            pool.submit(
                () -> {
                  start.await();
                  return ingest(key, "race-idem-" + idx, "{\"type\":\"race.ping\"}")
                      .getResponse()
                      .getStatus();
                });
        Future<Integer> disableRes =
            pool.submit(
                () -> {
                  start.await();
                  return mockMvc
                      .perform(
                          org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch(
                                  "/api/v1/workspaces/"
                                      + workspaceId
                                      + "/applications/"
                                      + applicationId)
                              .with(csrf())
                              .cookie(parse(cookie))
                              .contentType(MediaType.APPLICATION_JSON)
                              .content(
                                  "{\"name\":\"App ig-dis-race-app\",\"slug\":\"ig-dis-race-app\",\"enabled\":false}"))
                      .andReturn()
                      .getResponse()
                      .getStatus();
                });
        start.countDown();
        int ingStatus = ingestRes.get(15, TimeUnit.SECONDS);
        int disStatus = disableRes.get(15, TimeUnit.SECONDS);
        assertThat(disStatus).isEqualTo(200);
        assertThat(ingStatus).isIn(202, 409);
      } finally {
        pool.shutdownNow();
      }
    }
  }

  private static byte[] sizedJsonPayload(int totalBytes) {
    String prefix = "{\"type\":\"size.check\",\"pad\":\"";
    String suffix = "\"}";
    int padLen = totalBytes - prefix.length() - suffix.length();
    assertThat(padLen).isPositive();
    return (prefix + "a".repeat(padLen) + suffix).getBytes(java.nio.charset.StandardCharsets.UTF_8);
  }

  private jakarta.servlet.http.Cookie parse(String pair) {
    int separator = pair.indexOf('=');
    return new jakarta.servlet.http.Cookie(
        pair.substring(0, separator), pair.substring(separator + 1));
  }
}

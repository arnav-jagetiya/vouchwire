package dev.vouchwire.api.ingestion;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.LockSupport;
import org.junit.jupiter.api.AfterEach;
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
 * Deterministic concurrency verification for Ordering 1 of the ingestion-vs-deletion race:
 * ingestion acquires {@code endpoint FOR SHARE OF e} first, endpoint deletion blocks on {@code
 * endpoint FOR UPDATE}, then deletion resumes after commit and terminalizes the newly inserted
 * delivery as {@code FAILED / ENDPOINT_DELETED}.
 */
@SpringBootTest(
    properties = {
      "vouchwire.rate-limit.ip-max-requests=10000",
      "vouchwire.rate-limit.account-max-requests=10000",
      "vouchwire.auth.bcrypt-strength=10"
    })
@AutoConfigureMockMvc
@Testcontainers
class IngestionDeletionRaceIntegrationIT {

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
  @Autowired private IngestionService ingestionService;

  @AfterEach
  void resetHooks() {
    ingestionService.setIngestRaceHook(null);
  }

  @Test
  void ingestionHoldsEndpointLockFirstAndDeletionTerminalizesNewlyInsertedPendingDelivery()
      throws Exception {
    String cookie = register("ig_del_race_1");
    String workspaceId = createWorkspace(cookie, "Ingest Del Race 1", "ig-del-race-1");
    String applicationId = createApplication(cookie, workspaceId, "ig-del-race-1-app");
    String apiKey = createApiKey(cookie, workspaceId, applicationId);
    String endpointId = createEndpoint(cookie, workspaceId, applicationId, "order1-hook");

    CountDownLatch ingestLockedEndpoint = new CountDownLatch(1);
    CountDownLatch releaseIngestCommit = new CountDownLatch(1);
    ingestionService.setIngestRaceHook(
        () -> {
          ingestLockedEndpoint.countDown();
          try {
            if (!releaseIngestCommit.await(15, TimeUnit.SECONDS)) {
              throw new IllegalStateException("Timed out waiting to release ingestion transaction");
            }
          } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(
                "Interrupted while holding ingestion lock", interrupted);
          }
        });

    ExecutorService pool = Executors.newFixedThreadPool(2);
    try {
      Future<MvcResult> ingestFuture =
          pool.submit(
              () ->
                  mockMvc
                      .perform(
                          post("/api/v1/events")
                              .header(HttpHeaders.AUTHORIZATION, "Bearer " + apiKey)
                              .header("Idempotency-Key", "ig-del-order1-idem")
                              .contentType(MediaType.APPLICATION_JSON)
                              .content("{\"type\":\"invoice.paid\",\"order\":1}"))
                      .andReturn());

      assertThat(ingestLockedEndpoint.await(15, TimeUnit.SECONDS)).isTrue();

      Future<MvcResult> deleteFuture =
          pool.submit(
              () ->
                  mockMvc
                      .perform(
                          delete(
                                  "/api/v1/workspaces/"
                                      + workspaceId
                                      + "/applications/"
                                      + applicationId
                                      + "/endpoints/"
                                      + endpointId)
                              .with(csrf())
                              .cookie(parseCookie(cookie)))
                      .andReturn());

      awaitPostgresLockWait("FOR UPDATE");
      assertThat(
              jdbc.queryForObject(
                  "SELECT count(*) FROM nexora.delivery WHERE endpoint_id = ?::uuid",
                  Integer.class,
                  endpointId))
          .isZero();

      releaseIngestCommit.countDown();

      MvcResult ingestResult = ingestFuture.get(15, TimeUnit.SECONDS);
      MvcResult deleteResult = deleteFuture.get(15, TimeUnit.SECONDS);

      assertThat(ingestResult.getResponse().getStatus()).isEqualTo(202);
      JsonNode ingestBody = json(ingestResult);
      assertThat(ingestBody.path("deliveries").asInt()).isEqualTo(1);
      String eventId = ingestBody.path("eventId").asText();

      assertThat(deleteResult.getResponse().getStatus()).isEqualTo(200);
      assertThat(json(deleteResult).path("status").asText()).isEqualTo("DELETED");

      Map<String, Object> deliveryRow =
          jdbc.queryForMap(
              "SELECT status, terminal_reason, next_attempt_at FROM nexora.delivery"
                  + " WHERE event_id = ?::uuid AND endpoint_id = ?::uuid",
              eventId,
              endpointId);
      assertThat(deliveryRow.get("status")).isEqualTo("FAILED");
      assertThat(deliveryRow.get("terminal_reason")).isEqualTo("ENDPOINT_DELETED");
      assertThat(deliveryRow.get("next_attempt_at")).isNull();

      assertThat(
              jdbc.queryForObject(
                  "SELECT count(*) FROM nexora.delivery WHERE endpoint_id = ?::uuid AND status = 'PENDING'",
                  Integer.class,
                  endpointId))
          .isZero();

      Integer terminatedAudited =
          jdbc.queryForObject(
              "SELECT (metadata->>'terminatedPendingDeliveries')::int FROM nexora.audit_event"
                  + " WHERE workspace_id = ?::uuid AND target_id = ?::uuid AND action = 'endpoint.deleted'",
              Integer.class,
              workspaceId,
              endpointId);
      assertThat(terminatedAudited).isEqualTo(1);
    } finally {
      releaseIngestCommit.countDown();
      pool.shutdownNow();
    }
  }

  private void awaitPostgresLockWait(String sqlFragment) {
    Instant deadline = Instant.now().plusSeconds(15);
    while (Instant.now().isBefore(deadline)) {
      Integer blocked =
          jdbc.queryForObject(
              """
              SELECT count(*)
                FROM pg_stat_activity
               WHERE datname = current_database()
                 AND pid <> pg_backend_pid()
                 AND state = 'active'
                 AND wait_event_type = 'Lock'
                 AND query LIKE '%nexora.endpoint%'
                 AND query LIKE ?
              """,
              Integer.class, "%" + sqlFragment + "%");
      if (blocked != null && blocked >= 1) {
        return;
      }
      LockSupport.parkNanos(10_000_000L);
    }
    throw new AssertionError("Expected PostgreSQL lock wait for query fragment: " + sqlFragment);
  }

  private String register(String username) throws Exception {
    MvcResult result =
        mockMvc
            .perform(
                post("/api/v1/auth/register")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        """
                        {"username":"%s","displayName":"%s","password":"core-platform-passphrase"}
                        """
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
                    .cookie(parseCookie(cookie))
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
                    .cookie(parseCookie(cookie))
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
                    .cookie(parseCookie(cookie))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"name\":\"race-key\"}"))
            .andExpect(status().isCreated())
            .andReturn();
    return json(result).path("plaintextKey").asText();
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
                    .cookie(parseCookie(cookie))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        "{\"name\":\"%s\",\"url\":\"https://93.184.216.34/hooks/%s\"}"
                            .formatted(name, name)))
            .andExpect(status().isCreated())
            .andReturn();
    return json(result).path("endpoint").path("id").asText();
  }

  private JsonNode json(MvcResult result) throws Exception {
    return objectMapper.readTree(result.getResponse().getContentAsString());
  }

  private Cookie parseCookie(String pair) {
    int separator = pair.indexOf('=');
    return new Cookie(pair.substring(0, separator), pair.substring(separator + 1));
  }
}

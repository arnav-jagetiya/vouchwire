package dev.vouchwire.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.vouchwire.api.foundation.EndpointUrlPolicy;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * B0.1 endpoint management over the real HTTP surface: application-scoped routes and authorization,
 * SSRF/URL-policy rejection, encrypted signing-secret rotation, subscriptions and the
 * concurrency-safe 50-endpoint workspace limit.
 */
@SpringBootTest(
    properties = {
      "vouchwire.rate-limit.ip-max-requests=10000",
      "vouchwire.rate-limit.account-max-requests=10000"
    })
@AutoConfigureMockMvc
@Testcontainers
class EndpointIntegrationIT {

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
  @Autowired private org.springframework.jdbc.core.JdbcTemplate jdbc;

  private String register(String username) throws Exception {
    MvcResult result =
        mockMvc
            .perform(
                post("/api/v1/auth/register")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        """
                        {"username":"%s","displayName":"Endpoint %s","password":"core-platform-passphrase"}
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

  private String endpointsPath(String workspaceId, String applicationId) {
    return "/api/v1/workspaces/" + workspaceId + "/applications/" + applicationId + "/endpoints";
  }

  private MvcResult createEndpoint(String cookie, String path, String name, String url)
      throws Exception {
    return mockMvc
        .perform(
            post(path)
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"%s\",\"url\":\"%s\"}".formatted(name, url)))
        .andReturn();
  }

  private MvcResult createEndpointCreated(String cookie, String path, String name, String url)
      throws Exception {
    MvcResult result = createEndpoint(cookie, path, name, url);
    assertThat(result.getResponse().getStatus()).isEqualTo(201);
    return result;
  }

  @Test
  void creationDisclosesTheSigningSecretOnceAndNeverInLists() throws Exception {
    String cookie = register("ep_secret");
    String workspaceId = createWorkspace(cookie, "Endpoint Workspace", "ep-secret-ws");
    String applicationId = createApplication(cookie, workspaceId, "ep-secret-app");
    String path = endpointsPath(workspaceId, applicationId);

    MvcResult created =
        createEndpointCreated(
            cookie, path, "Primary receiver", "https://example.com/webhooks/vouchwire");
    assertThat(created.getResponse().getStatus()).isEqualTo(201);
    JsonNode body = json(created);
    assertThat(body.path("signingSecret").asText()).startsWith("whsec_");
    assertThat(body.path("endpoint").path("id").asText()).isNotBlank();

    mockMvc
        .perform(get(path).cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].id").value(body.path("endpoint").path("id").asText()))
        .andExpect(jsonPath("$[0].signingSecret").doesNotExist());
  }

  @Test
  void urlPolicyRejectsUnsafeDestinations() throws Exception {
    String cookie = register("ep_ssrf");
    String workspaceId = createWorkspace(cookie, "Endpoint SSRF", "ep-ssrf-ws");
    String applicationId = createApplication(cookie, workspaceId, "ep-ssrf-app");
    String path = endpointsPath(workspaceId, applicationId);

    List<String> unsafe =
        List.of(
            "http://example.com/webhooks",
            "https://user:pass@example.com/webhooks",
            "https://127.0.0.1/webhooks",
            "https://10.0.0.8/webhooks");

    for (String url : unsafe) {
      MvcResult rejected = createEndpoint(cookie, path, "Unsafe receiver", url);
      assertThat(rejected.getResponse().getStatus())
          .as("policy must reject %s", url)
          .isEqualTo(400);
      assertThat(json(rejected).path("error").path("code").asText()).startsWith("ENDPOINT_URL_");
    }

    MvcResult accepted =
        createEndpoint(cookie, path, "Safe receiver", "https://example.com/webhooks/safe");
    assertThat(accepted.getResponse().getStatus()).isEqualTo(201);
  }

  @Test
  void rotationIssuesADistinctSecretAndKeepsTheEndpoint() throws Exception {
    String cookie = register("ep_rotate");
    String workspaceId = createWorkspace(cookie, "Endpoint Rotate", "ep-rotate-ws");
    String applicationId = createApplication(cookie, workspaceId, "ep-rotate-app");
    String path = endpointsPath(workspaceId, applicationId);

    JsonNode created =
        json(
            createEndpointCreated(cookie, path, "Rotating receiver", "https://example.com/rotate"));
    String endpointId = created.path("endpoint").path("id").asText();
    String firstSecret = created.path("signingSecret").asText();

    MvcResult rotated =
        mockMvc
            .perform(
                post(path + "/" + endpointId + "/secret/rotate").with(csrf()).cookie(parse(cookie)))
            .andExpect(status().isCreated())
            .andReturn();
    String secondSecret = json(rotated).path("signingSecret").asText();

    assertThat(secondSecret).startsWith("whsec_");
    assertThat(secondSecret).isNotEqualTo(firstSecret);

    mockMvc
        .perform(get(path).cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].id").value(endpointId));
  }

  @Test
  void subscriptionsAreAddedListedAndRemoved() throws Exception {
    String cookie = register("ep_subs");
    String workspaceId = createWorkspace(cookie, "Endpoint Subs", "ep-subs-ws");
    String applicationId = createApplication(cookie, workspaceId, "ep-subs-app");
    String path = endpointsPath(workspaceId, applicationId);
    String endpointId =
        json(createEndpointCreated(cookie, path, "Subscribed receiver", "https://example.com/subs"))
            .path("endpoint")
            .path("id")
            .asText();

    MvcResult created =
        mockMvc
            .perform(
                post(path + "/" + endpointId + "/subscriptions")
                    .with(csrf())
                    .cookie(parse(cookie))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"eventType\":\"order.created\"}"))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.eventType").value("order.created"))
            .andReturn();
    String subscriptionId = json(created).path("id").asText();

    mockMvc
        .perform(get(path + "/" + endpointId + "/subscriptions").cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].eventType").value("order.created"));

    mockMvc
        .perform(
            delete(path + "/" + endpointId + "/subscriptions/" + subscriptionId)
                .with(csrf())
                .cookie(parse(cookie)))
        .andExpect(status().isNoContent());

    mockMvc
        .perform(get(path + "/" + endpointId + "/subscriptions").cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0]").doesNotExist());
  }

  @Test
  void wildcardSubscriptionIsPersistedListedAndGuardsInvalidOrDuplicateEntries() throws Exception {
    String cookie = register("ep_wild");
    String workspaceId = createWorkspace(cookie, "Wildcard Subs", "ep-wild-ws");
    String applicationId = createApplication(cookie, workspaceId, "ep-wild-app");
    String path = endpointsPath(workspaceId, applicationId);
    String endpointId =
        json(createEndpointCreated(cookie, path, "Wildcard receiver", "https://example.com/wild"))
            .path("endpoint")
            .path("id")
            .asText();

    mockMvc
        .perform(
            post(path + "/" + endpointId + "/subscriptions")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"eventType\":\"*\"}"))
        .andExpect(status().isCreated())
        .andExpect(jsonPath("$.eventType").value("*"));

    mockMvc
        .perform(get(path + "/" + endpointId + "/subscriptions").cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].eventType").value("*"));

    mockMvc
        .perform(
            post(path + "/" + endpointId + "/subscriptions")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"eventType\":\"*\"}"))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("SUBSCRIPTION_EXISTS"));

    mockMvc
        .perform(
            post(path + "/" + endpointId + "/subscriptions")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"eventType\":\"invalid event!\"}"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.error.code").value("SUBSCRIPTION_EVENT_TYPE_INVALID"));
  }

  @Test
  void endpointsAreApplicationAndTenantScoped() throws Exception {
    String owner = register("ep_tenant_a");
    String workspaceA = createWorkspace(owner, "Tenant A", "ep-tenant-a");
    String appA = createApplication(owner, workspaceA, "ep-tenant-a-app");
    String pathA = endpointsPath(workspaceA, appA);

    String other = register("ep_tenant_b");
    assertThat(
            createEndpoint(other, pathA, "Foreign receiver", "https://example.com/foreign")
                .getResponse()
                .getStatus())
        .isEqualTo(404);

    mockMvc
        .perform(
            post(pathA + "/" + java.util.UUID.randomUUID() + "/status")
                .with(csrf())
                .cookie(parse(owner))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"PAUSED\",\"reason\":\"maintenance\"}"))
        .andExpect(status().isNotFound());

    String workspaceB = createWorkspace(owner, "Tenant A Other", "ep-tenant-a-two");
    String appB = createApplication(owner, workspaceB, "ep-tenant-a-two-app");
    assertThat(
            createEndpoint(
                    owner,
                    endpointsPath(workspaceA, appB),
                    "Cross app",
                    "https://example.com/cross")
                .getResponse()
                .getStatus())
        .isEqualTo(404);
  }

  @Test
  void theFiftiethEndpointIsTheLimitEvenUnderConcurrency() throws Exception {
    String cookie = register("ep_limit");
    String workspaceId = createWorkspace(cookie, "Endpoint Limit", "ep-limit-ws");
    String applicationId = createApplication(cookie, workspaceId, "ep-limit-app");
    String path = endpointsPath(workspaceId, applicationId);

    for (int index = 1; index <= 50; index++) {
      MvcResult created =
          createEndpoint(cookie, path, "Receiver " + index, "https://example.com/r/" + index);
      assertThat(created.getResponse().getStatus()).as("create #%d", index).isEqualTo(201);
    }

    ExecutorService pool = Executors.newFixedThreadPool(8);
    try {
      List<Callable<Integer>> attempts = new ArrayList<>();
      for (int index = 51; index <= 58; index++) {
        String url = "https://example.com/r/" + index;
        attempts.add(
            () ->
                createEndpoint(cookie, path, "Concurrent " + System.nanoTime(), url)
                    .getResponse()
                    .getStatus());
      }
      List<Future<Integer>> statuses = pool.invokeAll(attempts);
      for (Future<Integer> status : statuses) {
        assertThat(status.get()).as("endpoint 51+ must be rejected").isEqualTo(409);
      }
    } finally {
      pool.shutdownNow();
    }

    MvcResult listed =
        mockMvc.perform(get(path).cookie(parse(cookie))).andExpect(status().isOk()).andReturn();
    JsonNode endpoints = json(listed);
    assertThat(endpoints.isArray()).isTrue();
    assertThat(endpoints.size()).isEqualTo(50);
  }

  @Test
  void statusTransitionsAreValidatedAndApplied() throws Exception {
    String cookie = register("ep_status");
    String workspaceId = createWorkspace(cookie, "Endpoint Status", "ep-status-ws");
    String applicationId = createApplication(cookie, workspaceId, "ep-status-app");
    String path = endpointsPath(workspaceId, applicationId);
    String endpointId =
        json(createEndpointCreated(cookie, path, "Status receiver", "https://example.com/status"))
            .path("endpoint")
            .path("id")
            .asText();

    // ACTIVE -> PAUSED: the free-text reason is accepted but never written to disabled_reason,
    // so the V4 check constraint (PAUSED requires a NULL reason) stays satisfied.
    mockMvc
        .perform(
            post(path + "/" + endpointId + "/status")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"PAUSED\",\"reason\":\"maintenance\"}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("PAUSED"));

    // PAUSED -> ACTIVE clears disable metadata.
    mockMvc
        .perform(
            post(path + "/" + endpointId + "/status")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"ACTIVE\"}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("ACTIVE"));

    // Unknown statuses are rejected.
    mockMvc
        .perform(
            post(path + "/" + endpointId + "/status")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"NOT_A_STATUS\",\"reason\":\"MANUAL\"}"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.error.code").value("ENDPOINT_STATUS_INVALID"));

    // Free-text disable reasons are rejected; only HTTP_410, MANUAL and SECURITY are allowed.
    mockMvc
        .perform(
            post(path + "/" + endpointId + "/status")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"DISABLED\",\"reason\":\"because I said so\"}"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.error.code").value("ENDPOINT_DISABLE_REASON_INVALID"));

    // Disabling without a reason is rejected as a contract violation.
    mockMvc
        .perform(
            post(path + "/" + endpointId + "/status")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"DISABLED\"}"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.error.code").value("ENDPOINT_DISABLE_REASON_REQUIRED"));

    // ACTIVE -> DISABLED with an approved reason.
    mockMvc
        .perform(
            post(path + "/" + endpointId + "/status")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"DISABLED\",\"reason\":\"MANUAL\"}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("DISABLED"))
        .andExpect(jsonPath("$.disabledReason").value("MANUAL"));

    // DISABLED -> ACTIVE is permitted and clears the disable reason.
    mockMvc
        .perform(
            post(path + "/" + endpointId + "/status")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"ACTIVE\"}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("ACTIVE"));

    // HTTP_410 is an approved disable reason (endpoint gone upstream).
    mockMvc
        .perform(
            post(path + "/" + endpointId + "/status")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"DISABLED\",\"reason\":\"HTTP_410\"}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("DISABLED"))
        .andExpect(jsonPath("$.disabledReason").value("HTTP_410"));

    // DISABLED -> PAUSED is not an allowed transition.
    mockMvc
        .perform(
            post(path + "/" + endpointId + "/status")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"PAUSED\"}"))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("ENDPOINT_TRANSITION_INVALID"));

    // Return to ACTIVE so soft deletion starts from a normal lifecycle state.
    mockMvc
        .perform(
            post(path + "/" + endpointId + "/status")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"ACTIVE\"}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("ACTIVE"));

    // Soft deletion succeeds and forbids further lifecycle transitions.
    mockMvc
        .perform(
            org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(
                    path + "/" + endpointId)
                .with(csrf())
                .cookie(parse(cookie)))
        .andExpect(status().is2xxSuccessful());

    mockMvc
        .perform(
            post(path + "/" + endpointId + "/status")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"ACTIVE\"}"))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("ENDPOINT_DELETED"));
  }

  @Test
  void signingSecretsListAndRetireProtectLastActiveSecret() throws Exception {
    String cookie = register("ep_sec_ret");
    String workspaceId = createWorkspace(cookie, "Secret Retire WS", "ep-sec-ret-ws");
    String applicationId = createApplication(cookie, workspaceId, "ep-sec-ret-app");
    String path = endpointsPath(workspaceId, applicationId);

    String endpointId =
        json(createEndpointCreated(cookie, path, "Secret receiver", "https://93.184.216.34/hooks"))
            .path("endpoint")
            .path("id")
            .asText();

    MvcResult initialList =
        mockMvc
            .perform(get(path + "/" + endpointId + "/secrets").cookie(parse(cookie)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.length()").value(1))
            .andExpect(jsonPath("$[0].active").value(true))
            .andExpect(jsonPath("$[0].ciphertext").doesNotExist())
            .andReturn();
    String firstSecretId = json(initialList).get(0).path("id").asText();

    // Sole active secret cannot be retired.
    mockMvc
        .perform(
            post(path + "/" + endpointId + "/secrets/" + firstSecretId + "/retire")
                .with(csrf())
                .cookie(parse(cookie)))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("LAST_ACTIVE_SECRET"));

    // Rotate adds a second active secret; retiring the first then succeeds.
    mockMvc
        .perform(
            post(path + "/" + endpointId + "/secret/rotate").with(csrf()).cookie(parse(cookie)))
        .andExpect(status().isCreated())
        .andExpect(jsonPath("$.signingSecret").isString());

    mockMvc
        .perform(
            post(path + "/" + endpointId + "/secrets/" + firstSecretId + "/retire")
                .with(csrf())
                .cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.id").value(firstSecretId))
        .andExpect(jsonPath("$.active").value(false))
        .andExpect(jsonPath("$.retiredAt").isNotEmpty());

    // Duplicate retire rejects cleanly.
    mockMvc
        .perform(
            post(path + "/" + endpointId + "/secrets/" + firstSecretId + "/retire")
                .with(csrf())
                .cookie(parse(cookie)))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("SECRET_ALREADY_RETIRED"));
  }

  @Test
  void securityDisabledEndpointMustPassSsrfRevalidationBeforeReactivation() throws Exception {
    String cookie = register("ep_sec_act");
    String workspaceId = createWorkspace(cookie, "Security Reval WS", "ep-sec-reval-ws");
    String applicationId = createApplication(cookie, workspaceId, "ep-sec-reval-app");
    String path = endpointsPath(workspaceId, applicationId);

    String endpointId =
        json(createEndpointCreated(cookie, path, "Initially valid", "https://93.184.216.34/hooks"))
            .path("endpoint")
            .path("id")
            .asText();

    // Simulate endpoint pointing to blocked target and disabled by SYSTEM SECURITY policy.
    jdbc.update(
        "UPDATE nexora.endpoint SET url = ?, status = 'DISABLED', disabled_reason = 'SECURITY' WHERE id = ?",
        "https://127.0.0.1/metadata",
        java.util.UUID.fromString(endpointId));

    mockMvc
        .perform(
            post(path + "/" + endpointId + "/status")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"ACTIVE\"}"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.error.code").value("ENDPOINT_URL_BLOCKED"));

    // Verify endpoint stays DISABLED (SECURITY).
    mockMvc
        .perform(get(path + "/" + endpointId).cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("DISABLED"))
        .andExpect(jsonPath("$.disabledReason").value("SECURITY"));

    // Once URL is safe again, reactivation passes policy and clears disabledReason.
    jdbc.update(
        "UPDATE nexora.endpoint SET url = ? WHERE id = ?",
        "https://93.184.216.34/hooks",
        java.util.UUID.fromString(endpointId));
    mockMvc
        .perform(
            post(path + "/" + endpointId + "/status")
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"ACTIVE\"}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("ACTIVE"))
        .andExpect(jsonPath("$.disabledReason").isEmpty());
  }

  @Test
  void patchUpdatesEndpointWithSsrfValidationAndIncludeDeletedFilters() throws Exception {
    String cookie = register("ep_patch_u");
    String workspaceId = createWorkspace(cookie, "Patch WS", "ep-patch-ws");
    String applicationId = createApplication(cookie, workspaceId, "ep-patch-app");
    String path = endpointsPath(workspaceId, applicationId);

    String endpointId =
        json(createEndpointCreated(cookie, path, "Initial Hook", "https://93.184.216.34/v1"))
            .path("endpoint")
            .path("id")
            .asText();

    // Update both name and URL.
    mockMvc
        .perform(
            org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch(
                    path + "/" + endpointId)
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Renamed Hook\",\"url\":\"https://93.184.216.34/v2\"}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.name").value("Renamed Hook"))
        .andExpect(jsonPath("$.url").value("https://93.184.216.34/v2"));

    // Blocked SSRF destination on PATCH is rejected without mutating stored URL.
    mockMvc
        .perform(
            org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch(
                    path + "/" + endpointId)
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"url\":\"https://127.0.0.1/steal\"}"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.error.code").value("ENDPOINT_URL_BLOCKED"));

    // Deleting allows includeDeleted=false filtering and rejects subsequent PATCH with 409.
    mockMvc
        .perform(
            org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(
                    path + "/" + endpointId)
                .with(csrf())
                .cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.deleted").value(true));

    mockMvc
        .perform(post(path + "/" + endpointId + "/ping").with(csrf()).cookie(parse(cookie)))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("ENDPOINT_DELETED"));

    mockMvc
        .perform(get(path + "?includeDeleted=false").cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0]").doesNotExist());

    mockMvc
        .perform(
            org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch(
                    path + "/" + endpointId)
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Too Late\"}"))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("ENDPOINT_DELETED"));
  }

  @Test
  void pingBlocksDisabledApplicationAndDeleteTerminatesOnlyPendingDeliveries() throws Exception {
    String cookie = register("ep_life");
    String workspaceId = createWorkspace(cookie, "Lifecycle WS", "ep-life-ws");
    String applicationId = createApplication(cookie, workspaceId, "ep-life-app");
    String path = endpointsPath(workspaceId, applicationId);
    String endpointId =
        json(createEndpointCreated(cookie, path, "Lifecycle hook", "https://93.184.216.34/life"))
            .path("endpoint")
            .path("id")
            .asText();

    // Disable application via catalog PATCH -> Test Ping rejects with 409 APPLICATION_DISABLED.
    mockMvc
        .perform(
            org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch(
                    "/api/v1/workspaces/" + workspaceId + "/applications/" + applicationId)
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    "{\"name\":\"App ep-life-app\",\"slug\":\"ep-life-app\",\"enabled\":false}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.enabled").value(false));

    mockMvc
        .perform(post(path + "/" + endpointId + "/ping").with(csrf()).cookie(parse(cookie)))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("APPLICATION_DISABLED"));

    // Seed mixed PENDING, IN_FLIGHT, and SUCCEEDED deliveries directly to verify delete cleanup.
    java.util.UUID wsUuid = java.util.UUID.fromString(workspaceId);
    java.util.UUID appUuid = java.util.UUID.fromString(applicationId);
    java.util.UUID epUuid = java.util.UUID.fromString(endpointId);
    java.util.UUID pendingId = seedDeliveryForEndpoint(wsUuid, appUuid, epUuid, "PENDING", null);
    java.util.UUID inFlightId = seedDeliveryForEndpoint(wsUuid, appUuid, epUuid, "IN_FLIGHT", null);
    java.util.UUID succeededId =
        seedDeliveryForEndpoint(wsUuid, appUuid, epUuid, "SUCCEEDED", null);

    // Deleting endpoint is allowed even under disabled app and terminalizes only PENDING rows.
    mockMvc
        .perform(
            org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(
                    path + "/" + endpointId)
                .with(csrf())
                .cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.deleted").value(true));

    assertThat(
            jdbc.queryForObject(
                "SELECT status FROM nexora.delivery WHERE id = ?", String.class, pendingId))
        .isEqualTo("FAILED");
    assertThat(
            jdbc.queryForObject(
                "SELECT terminal_reason FROM nexora.delivery WHERE id = ?",
                String.class,
                pendingId))
        .isEqualTo("ENDPOINT_DELETED");
    assertThat(
            jdbc.queryForObject(
                "SELECT next_attempt_at FROM nexora.delivery WHERE id = ?",
                java.sql.Timestamp.class,
                pendingId))
        .isNull();
    assertThat(
            jdbc.queryForObject(
                "SELECT status FROM nexora.delivery WHERE id = ?", String.class, inFlightId))
        .isEqualTo("IN_FLIGHT");
    assertThat(
            jdbc.queryForObject(
                "SELECT status FROM nexora.delivery WHERE id = ?", String.class, succeededId))
        .isEqualTo("SUCCEEDED");
    String auditMeta =
        jdbc.queryForObject(
            "SELECT metadata::text FROM nexora.audit_event"
                + " WHERE target_id = ? AND action = 'endpoint.deleted'"
                + " ORDER BY created_at DESC LIMIT 1",
            String.class,
            epUuid);
    assertThat(auditMeta).contains("\"terminatedPendingDeliveries\": 1");
  }

  private java.util.UUID seedDeliveryForEndpoint(
      java.util.UUID wsId,
      java.util.UUID appId,
      java.util.UUID epId,
      String status,
      String terminalReason) {
    java.util.UUID eventId = java.util.UUID.randomUUID();
    jdbc.update(
        """
        INSERT INTO nexora.event
          (id, workspace_id, application_id, event_type, received_at, retry_horizon_at,
           payload_size_bytes, payload_sha256, payload)
        VALUES (?, ?, ?, 'life.test', now(), now() + interval '24 hours', 2, ?, ?::bytea)
        """,
        eventId,
        wsId,
        appId,
        "a".repeat(64),
        "{}".getBytes(java.nio.charset.StandardCharsets.UTF_8));
    java.util.UUID deliveryId = java.util.UUID.randomUUID();
    jdbc.update(
        """
        INSERT INTO nexora.delivery
          (id, workspace_id, application_id, event_id, endpoint_id, status,
           attempt_count, max_attempts, next_attempt_at, claimed_at, lease_expires_at, terminal_reason)
        VALUES (?, ?, ?, ?, ?, ?, 0, 8,
                CASE WHEN ? = 'PENDING' THEN now() ELSE NULL END,
                CASE WHEN ? = 'IN_FLIGHT' THEN now() ELSE NULL END,
                CASE WHEN ? = 'IN_FLIGHT' THEN now() + interval '1 minute' ELSE NULL END,
                ?)
        """,
        deliveryId,
        wsId,
        appId,
        eventId,
        epId,
        status,
        status,
        status,
        status,
        terminalReason);
    return deliveryId;
  }

  private jakarta.servlet.http.Cookie parse(String pair) {
    int separator = pair.indexOf('=');
    return new jakarta.servlet.http.Cookie(
        pair.substring(0, separator), pair.substring(separator + 1));
  }
}

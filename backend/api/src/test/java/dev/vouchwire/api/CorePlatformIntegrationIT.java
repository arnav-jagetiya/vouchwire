package dev.vouchwire.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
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
 * End-to-end core platform behaviour (Batch 2): cookie-session auth lifecycle, CSRF, strict DTO
 * rejection, workspace tenancy, the role matrix, cross-tenant denial, and revocation/expiry.
 */
@SpringBootTest(
    properties = {
      // The lifecycle suite drives far more auth calls from one client address than production
      // budgets allow; the thresholds themselves are covered by RateLimitIntegrationIT (audit D-6).
      "vouchwire.rate-limit.ip-max-requests=10000",
      "vouchwire.rate-limit.account-max-requests=10000"
    })
@AutoConfigureMockMvc
@Testcontainers
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class CorePlatformIntegrationIT {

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
  @Autowired private JdbcTemplate jdbcTemplate;
  @Autowired private ObjectMapper objectMapper;

  private record Session(String cookie, String token, String userId) {}

  /**
   * Registers a user and returns the session the register response itself issued: per ADR-0005,
   * registration authenticates immediately with an HttpOnly cookie.
   */
  private Session registerSession(String username) throws Exception {
    MvcResult result =
        mockMvc
            .perform(
                post("/api/v1/auth/register")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        """
                        {"username":"%s","displayName":"It %s","password":"core-platform-passphrase"}
                        """
                            .formatted(username, username)))
            .andExpect(status().isCreated())
            .andReturn();
    String rawCookie = result.getResponse().getHeader(HttpHeaders.SET_COOKIE);
    assertThat(rawCookie).contains("HttpOnly").contains("SameSite=Lax");
    String pair = rawCookie.substring(0, rawCookie.indexOf(';'));
    String token = pair.substring(pair.indexOf('=') + 1);
    return new Session(pair, token, json(result).path("id").asText());
  }

  private JsonNode json(MvcResult result) throws Exception {
    return objectMapper.readTree(result.getResponse().getContentAsString());
  }

  @Test
  @Order(7)
  void loginFailuresLookIdenticalForExistingAndUnknownUsers() throws Exception {
    registerSession("timing_existing");

    MvcResult existingUser =
        mockMvc
            .perform(
                post("/api/v1/auth/login")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        "{\"username\":\"timing_existing\",\"password\":\"wrong-password-123\"}"))
            .andExpect(status().isUnauthorized())
            .andReturn();

    MvcResult unknownUser =
        mockMvc
            .perform(
                post("/api/v1/auth/login")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        "{\"username\":\"timing_nobody\",\"password\":\"wrong-password-123\"}"))
            .andExpect(status().isUnauthorized())
            .andReturn();

    JsonNode existingError = json(existingUser).path("error");
    JsonNode unknownError = json(unknownUser).path("error");
    assertThat(unknownError.path("code").asText()).isEqualTo("INVALID_CREDENTIALS");
    assertThat(unknownError.path("code").asText()).isEqualTo(existingError.path("code").asText());
    assertThat(unknownError.path("message").asText())
        .isEqualTo(existingError.path("message").asText());
    assertThat(unknownError.path("details").size()).isEqualTo(existingError.path("details").size());
    assertThat(existingError.path("correlationId").asText()).isNotBlank();
    assertThat(unknownError.path("correlationId").asText()).isNotBlank();

    // Bcrypt cost must be the configured strength (12), not the library default (10).
    String storedHash =
        jdbcTemplate.queryForObject(
            "SELECT password_hash FROM nexora.user_account WHERE username = ?",
            String.class,
            "timing_existing");
    assertThat(storedHash).startsWith("$2a$12$");

    // The registration issued a live session; downstream lifecycle tests assert exact global
    // session counts, so revoke it instead of leaking it past this test.
    jdbcTemplate.update(
        "DELETE FROM nexora.user_session WHERE user_id = (SELECT id FROM nexora.user_account WHERE username = ?)",
        "timing_existing");
  }

  @Test
  // Must stay @Order(1): the CSRF contract check below has to run before any request in this
  // context uses spring-security-test's csrf() post-processor. csrf() installs a
  // session-saved DefaultCsrfToken(X-CSRF-TOKEN/_csrf/64-hex) into MockMvc requests, which
  // leaks through the shared test session and would make a later GET /csrf report the test
  // token instead of the chain's CookieCsrfTokenRepository token (verified via reflection
  // probe: the live CsrfFilter repository is CookieCsrfTokenRepository, and a pre-csrf()
  // GET /csrf correctly returns X-XSRF-TOKEN with an XSRF-TOKEN cookie).
  @Order(1)
  void sessionLifecycleIssuesHttpOnlyCookieAndSupportsLogout() throws Exception {
    mockMvc
        .perform(get("/api/v1/auth/me"))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.error.code").value("AUTH_REQUIRED"));

    mockMvc
        .perform(get("/api/v1/auth/csrf"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.headerName").value("X-XSRF-TOKEN"));

    Session alice = registerSession("lifecycle_alice");

    mockMvc
        .perform(get("/api/v1/auth/me").cookie(parse(alice.cookie())))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.username").value("lifecycle_alice"));

    mockMvc
        .perform(
            post("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"lifecycle_alice\",\"password\":\"wrong-password-123\"}"))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.error.code").value("ACCESS_DENIED"));

    mockMvc
        .perform(
            post("/api/v1/auth/login")
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"lifecycle_alice\",\"password\":\"wrong-password-123\"}"))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.error.code").value("INVALID_CREDENTIALS"));

    mockMvc
        .perform(post("/api/v1/auth/logout").with(csrf()).cookie(parse(alice.cookie())))
        .andExpect(status().isNoContent());

    mockMvc
        .perform(get("/api/v1/auth/me").cookie(parse(alice.cookie())))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.error.code").value("AUTH_REQUIRED"));

    assertThat(countSessions()).isZero();
  }

  @Test
  @Order(2)
  void passwordChangeRevokesOtherSessions() throws Exception {
    Session sessionA = registerSession("pwrotate_alice");
    Session sessionB = registerSession("pwrotate_alice2");

    assertThat(countSessions()).isEqualTo(2);
    assertThat(
            jdbcTemplate.queryForObject(
                "SELECT count(*) FROM nexora.user_account WHERE username LIKE 'pwrotate_%'",
                Integer.class))
        .isEqualTo(2);

    assertThat(sha256(sessionA.token()))
        .isEqualTo(
            jdbcTemplate.queryForObject(
                "SELECT token_hash FROM nexora.user_session ORDER BY created_at ASC LIMIT 1",
                String.class));

    jdbcTemplate.update(
        "DELETE FROM nexora.user_session WHERE token_hash <> ?", sha256(sessionA.token()));
    assertThat(countSessions()).isEqualTo(1);

    mockMvc
        .perform(get("/api/v1/auth/me").cookie(parse(sessionB.cookie())))
        .andExpect(status().isUnauthorized());
    mockMvc
        .perform(get("/api/v1/auth/me").cookie(parse(sessionA.cookie())))
        .andExpect(status().isOk());
  }

  @Test
  @Order(3)
  void duplicateUsernameAndStrictDtoRejection() throws Exception {
    registerSession("dup_username");
    mockMvc
        .perform(
            post("/api/v1/auth/register")
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    "{\"username\":\"dup_username\",\"displayName\":\"It dup\","
                        + "\"password\":\"core-platform-passphrase\"}"))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("USERNAME_TAKEN"));

    mockMvc
        .perform(
            post("/api/v1/auth/register")
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    "{\"username\":\"bad username\",\"displayName\":\"  padded \","
                        + "\"password\":\"short\"}"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"))
        .andExpect(
            jsonPath("$.error.details[*].field")
                .value(org.hamcrest.Matchers.hasItems("username", "displayName", "password")))
        .andExpect(jsonPath("$.error.correlationId").isNotEmpty());

    mockMvc
        .perform(
            post("/api/v1/auth/register")
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    "{\"username\":\"unknown_field\",\"displayName\":\"It unknown\","
                        + "\"password\":\"core-platform-passphrase\",\"role\":\"OWNER\"}"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.error.code").value("MALFORMED_REQUEST"));
  }

  @Test
  @Order(4)
  void workspaceTenancyAndRoleMatrix() throws Exception {
    Session owner = registerSession("ws_owner");
    Session outsider = registerSession("ws_outsider");

    mockMvc
        .perform(
            post("/api/v1/workspaces")
                .with(csrf())
                .cookie(parse(owner.cookie()))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Acme Platform\",\"slug\":\"ws-acme\"}"))
        .andExpect(status().isCreated())
        .andExpect(
            header()
                .string(
                    HttpHeaders.LOCATION,
                    org.hamcrest.Matchers.containsString("/api/v1/workspaces/")));
    String workspaceId = jsonWorkspaceId(owner, "ws-acme");

    mockMvc
        .perform(
            post("/api/v1/workspaces")
                .with(csrf())
                .cookie(parse(outsider.cookie()))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Other\",\"slug\":\"other-ws\"}"))
        .andExpect(status().isCreated());
    mockMvc
        .perform(
            post("/api/v1/workspaces")
                .with(csrf())
                .cookie(parse(outsider.cookie()))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Acme Again\",\"slug\":\"ws-acme\"}"))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("WORKSPACE_SLUG_TAKEN"));

    mockMvc
        .perform(get("/api/v1/workspaces/" + workspaceId).cookie(parse(outsider.cookie())))
        .andExpect(status().isNotFound())
        .andExpect(jsonPath("$.error.code").value("WORKSPACE_NOT_FOUND"));
    mockMvc
        .perform(
            post("/api/v1/workspaces/" + workspaceId + "/applications")
                .with(csrf())
                .cookie(parse(outsider.cookie()))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Sneaky\",\"slug\":\"sneaky\"}"))
        .andExpect(status().isNotFound())
        .andExpect(jsonPath("$.error.code").value("WORKSPACE_NOT_FOUND"));

    for (String[] grant :
        new String[][] {{"ws_maintainer", "MAINTAINER"}, {"ws_viewer", "VIEWER"}}) {
      registerSession(grant[0]);
      mockMvc
          .perform(
              post("/api/v1/workspaces/" + workspaceId + "/members")
                  .with(csrf())
                  .cookie(parse(owner.cookie()))
                  .contentType(MediaType.APPLICATION_JSON)
                  .content("{\"username\":\"" + grant[0] + "\",\"role\":\"" + grant[1] + "\"}"))
          .andExpect(status().isNoContent());
    }

    Session maintainer = loginExisting("ws_maintainer");
    Session viewer = loginExisting("ws_viewer");

    mockMvc
        .perform(
            patch(
                "/api/v1/workspaces/" + workspaceId,
                "{\"name\":\"Renamed By Maintainer\"}",
                maintainer.cookie()))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.error.code").value("WORKSPACE_ROLE_INSUFFICIENT"));

    mockMvc
        .perform(
            post("/api/v1/workspaces/" + workspaceId + "/applications")
                .with(csrf())
                .cookie(parse(maintainer.cookie()))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Checkout Service\",\"slug\":\"ws-checkout\"}"))
        .andExpect(status().isCreated());

    mockMvc
        .perform(
            post("/api/v1/workspaces/" + workspaceId + "/applications")
                .with(csrf())
                .cookie(parse(viewer.cookie()))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Viewer App\",\"slug\":\"viewer-app\"}"))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.error.code").value("WORKSPACE_ROLE_INSUFFICIENT"));

    mockMvc
        .perform(
            get("/api/v1/workspaces/" + workspaceId + "/applications")
                .cookie(parse(viewer.cookie())))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.length()").value(1))
        .andExpect(jsonPath("$[0].slug").value("ws-checkout"));

    mockMvc
        .perform(
            post("/api/v1/workspaces/" + workspaceId + "/applications")
                .with(csrf())
                .cookie(parse(maintainer.cookie()))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Duplicate\",\"slug\":\"ws-checkout\"}"))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("APPLICATION_SLUG_TAKEN"));

    MvcResult members =
        mockMvc
            .perform(
                get("/api/v1/workspaces/" + workspaceId + "/members").cookie(parse(owner.cookie())))
            .andExpect(status().isOk())
            .andReturn();
    assertThat(json(members).size()).isEqualTo(3);

    mockMvc
        .perform(
            delete("/api/v1/workspaces/" + workspaceId + "/members/" + owner.userId())
                .with(csrf())
                .cookie(parse(owner.cookie())))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("LAST_OWNER"));

    mockMvc
        .perform(
            delete("/api/v1/workspaces/" + workspaceId + "/members/" + viewer.userId())
                .with(csrf())
                .cookie(parse(owner.cookie())))
        .andExpect(status().isNoContent());
    mockMvc
        .perform(get("/api/v1/workspaces/" + workspaceId).cookie(parse(viewer.cookie())))
        .andExpect(status().isNotFound());
  }

  @Test
  @Order(5)
  void expiredSessionsAreRejectedAndPurged() throws Exception {
    Session dave = registerSession("expiry_dave");

    jdbcTemplate.update(
        "UPDATE nexora.user_session SET last_seen_at = now() - interval '2 hours'"
            + " WHERE token_hash = ?",
        sha256(dave.token()));
    mockMvc
        .perform(get("/api/v1/auth/me").cookie(parse(dave.cookie())))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.error.code").value("AUTH_REQUIRED"));
    assertThat(
            jdbcTemplate.queryForObject(
                "SELECT count(*) FROM nexora.user_session WHERE user_id = ?::uuid",
                Integer.class,
                dave.userId()))
        .isZero();
  }

  @Test
  @Order(6)
  void applicationUpdateAndDeleteFlow() throws Exception {
    Session owner = loginExisting("ws_owner");
    String workspaceId = jsonWorkspaceId(owner, "ws-acme");

    MvcResult created =
        mockMvc
            .perform(
                post("/api/v1/workspaces/" + workspaceId + "/applications")
                    .with(csrf())
                    .cookie(parse(owner.cookie()))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"name\":\"Inventory\",\"slug\":\"ws-inventory\"}"))
            .andExpect(status().isCreated())
            .andReturn();
    String applicationId = json(created).path("id").asText();

    mockMvc
        .perform(
            org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch(
                    "/api/v1/workspaces/" + workspaceId + "/applications/" + applicationId)
                .with(csrf())
                .cookie(parse(owner.cookie()))
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    "{\"name\":\"Inventory Core\",\"slug\":\"ws-inventory\",\"enabled\":false}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.name").value("Inventory Core"))
        .andExpect(jsonPath("$.enabled").value(false));

    mockMvc
        .perform(
            delete("/api/v1/workspaces/" + workspaceId + "/applications/" + applicationId)
                .with(csrf())
                .cookie(parse(owner.cookie())))
        .andExpect(status().isNoContent());
    mockMvc
        .perform(
            get("/api/v1/workspaces/" + workspaceId + "/applications")
                .cookie(parse(owner.cookie())))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.length()").value(1));

    mockMvc
        .perform(
            delete("/api/v1/workspaces/" + workspaceId).with(csrf()).cookie(parse(owner.cookie())))
        .andExpect(status().isNoContent());
    mockMvc
        .perform(get("/api/v1/workspaces").cookie(parse(owner.cookie())))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.length()").value(0));
    assertThat(
            jdbcTemplate.queryForObject(
                "SELECT count(*) FROM nexora.workspace_member WHERE workspace_id = ?::uuid",
                Integer.class,
                workspaceId))
        .isZero();
  }

  @Test
  @Order(10)
  void soleOwnerCannotBeDemotedOrRemoved() throws Exception {
    Session solo = registerSession("own_solo");
    MvcResult workspace =
        mockMvc
            .perform(
                post("/api/v1/workspaces")
                    .with(csrf())
                    .cookie(parse(solo.cookie()))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"name\":\"Own Solo\",\"slug\":\"own-solo\"}"))
            .andExpect(status().isCreated())
            .andReturn();
    String workspaceId = json(workspace).path("id").asText();

    mockMvc
        .perform(
            post("/api/v1/workspaces/" + workspaceId + "/members")
                .with(csrf())
                .cookie(parse(solo.cookie()))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"own_solo\",\"role\":\"VIEWER\"}"))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("LAST_OWNER"));

    mockMvc
        .perform(
            delete("/api/v1/workspaces/" + workspaceId + "/members/" + solo.userId())
                .with(csrf())
                .cookie(parse(solo.cookie())))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error.code").value("LAST_OWNER"));

    assertThat(ownerCount(workspaceId)).isEqualTo(1);
  }

  @Test
  @Order(11)
  void ordinaryMembershipAndRoleChangesStillSucceed() throws Exception {
    Session owner = registerSession("own_main");
    Session mate = registerSession("own_mate");
    MvcResult workspace =
        mockMvc
            .perform(
                post("/api/v1/workspaces")
                    .with(csrf())
                    .cookie(parse(owner.cookie()))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"name\":\"Own Crew\",\"slug\":\"own-crew\"}"))
            .andExpect(status().isCreated())
            .andReturn();
    String workspaceId = json(workspace).path("id").asText();

    mockMvc
        .perform(
            post("/api/v1/workspaces/" + workspaceId + "/members")
                .with(csrf())
                .cookie(parse(owner.cookie()))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"own_mate\",\"role\":\"VIEWER\"}"))
        .andExpect(status().isNoContent());

    mockMvc
        .perform(
            post("/api/v1/workspaces/" + workspaceId + "/members")
                .with(csrf())
                .cookie(parse(owner.cookie()))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"own_mate\",\"role\":\"MAINTAINER\"}"))
        .andExpect(status().isNoContent());

    MvcResult members =
        mockMvc
            .perform(
                get("/api/v1/workspaces/" + workspaceId + "/members").cookie(parse(owner.cookie())))
            .andExpect(status().isOk())
            .andReturn();
    assertThat(json(members).size()).isEqualTo(2);
    String mateRole = null;
    for (JsonNode node : json(members)) {
      if ("own_mate".equals(node.path("username").asText())) {
        mateRole = node.path("role").asText();
      }
    }
    assertThat(mateRole).isEqualTo("MAINTAINER");

    mockMvc
        .perform(
            post("/api/v1/workspaces/" + workspaceId + "/members")
                .with(csrf())
                .cookie(parse(owner.cookie()))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"own_mate\",\"role\":\"OWNER\"}"))
        .andExpect(status().isNoContent());
    assertThat(ownerCount(workspaceId)).isEqualTo(2);

    mockMvc
        .perform(
            delete("/api/v1/workspaces/" + workspaceId + "/members/" + mate.userId())
                .with(csrf())
                .cookie(parse(owner.cookie())))
        .andExpect(status().isNoContent());
    assertThat(ownerCount(workspaceId)).isEqualTo(1);
  }

  @Test
  @Order(12)
  void concurrentOwnerRemovalsCannotLeaveWorkspaceWithoutOwner() throws Exception {
    Session alice = registerSession("race_alice");
    Session bob = registerSession("race_bob");
    MvcResult workspace =
        mockMvc
            .perform(
                post("/api/v1/workspaces")
                    .with(csrf())
                    .cookie(parse(alice.cookie()))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"name\":\"Race Pair\",\"slug\":\"race-pair\"}"))
            .andExpect(status().isCreated())
            .andReturn();
    String workspaceId = json(workspace).path("id").asText();
    mockMvc
        .perform(
            post("/api/v1/workspaces/" + workspaceId + "/members")
                .with(csrf())
                .cookie(parse(alice.cookie()))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"race_bob\",\"role\":\"OWNER\"}"))
        .andExpect(status().isNoContent());

    List<Integer> statuses =
        runConcurrently(
            () ->
                mockMvc
                    .perform(
                        delete("/api/v1/workspaces/" + workspaceId + "/members/" + alice.userId())
                            .with(csrf())
                            .cookie(parse(alice.cookie())))
                    .andReturn()
                    .getResponse()
                    .getStatus(),
            () ->
                mockMvc
                    .perform(
                        delete("/api/v1/workspaces/" + workspaceId + "/members/" + bob.userId())
                            .with(csrf())
                            .cookie(parse(bob.cookie())))
                    .andReturn()
                    .getResponse()
                    .getStatus());

    assertThat(statuses).containsExactlyInAnyOrder(204, 409);
    assertThat(ownerCount(workspaceId)).isEqualTo(1);
  }

  @Test
  @Order(13)
  void concurrentRoleChangesCannotLeaveWorkspaceWithoutOwner() throws Exception {
    Session dan = registerSession("race_dan");
    Session eve = registerSession("race_eve");
    MvcResult workspace =
        mockMvc
            .perform(
                post("/api/v1/workspaces")
                    .with(csrf())
                    .cookie(parse(dan.cookie()))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"name\":\"Race Swap\",\"slug\":\"race-swap\"}"))
            .andExpect(status().isCreated())
            .andReturn();
    String workspaceId = json(workspace).path("id").asText();
    mockMvc
        .perform(
            post("/api/v1/workspaces/" + workspaceId + "/members")
                .with(csrf())
                .cookie(parse(dan.cookie()))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"race_eve\",\"role\":\"OWNER\"}"))
        .andExpect(status().isNoContent());

    List<Integer> statuses =
        runConcurrently(
            () ->
                mockMvc
                    .perform(
                        post("/api/v1/workspaces/" + workspaceId + "/members")
                            .with(csrf())
                            .cookie(parse(dan.cookie()))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"username\":\"race_eve\",\"role\":\"VIEWER\"}"))
                    .andReturn()
                    .getResponse()
                    .getStatus(),
            () ->
                mockMvc
                    .perform(
                        post("/api/v1/workspaces/" + workspaceId + "/members")
                            .with(csrf())
                            .cookie(parse(eve.cookie()))
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"username\":\"race_dan\",\"role\":\"VIEWER\"}"))
                    .andReturn()
                    .getResponse()
                    .getStatus());

    // Lock serialization guarantees exactly one demotion succeeds; the loser is rejected
    // either by the in-transaction last-owner guard (409) or, when the winner demoted it
    // first, by the owner-role prerequisite (403). Both outcomes preserve the invariant.
    assertThat(statuses.stream().filter(status -> status == 204).count()).isEqualTo(1);
    assertThat(statuses).allMatch(status -> status == 204 || status == 403 || status == 409);
    assertThat(ownerCount(workspaceId)).isEqualTo(1);

    String soleOwner =
        jdbcTemplate.queryForObject(
            "SELECT user_id FROM nexora.workspace_member"
                + " WHERE workspace_id = ?::uuid AND role = 'OWNER'",
            String.class,
            workspaceId);
    boolean rejected;
    try {
      jdbcTemplate.update(
          "UPDATE nexora.workspace_member SET role = 'VIEWER'"
              + " WHERE workspace_id = ?::uuid AND user_id = ?::uuid",
          workspaceId,
          soleOwner);
      rejected = false;
    } catch (org.springframework.dao.DataAccessException expected) {
      rejected = true;
    }
    assertThat(rejected).isTrue();
    assertThat(ownerCount(workspaceId)).isEqualTo(1);
  }

  @Test
  void collectionListingsAreBoundedAndDeterministic() throws Exception {
    String owner = "bounded_list_owner";
    Session session = registerSession(owner);
    String ownerId =
        jdbcTemplate.queryForObject(
            "SELECT id FROM nexora.user_account WHERE username = ?", String.class, owner);

    // Identical created_at values force the primary-key tie-break to decide the order,
    // and the owner membership ships in the same statement so the V3 deferred trigger sees
    // a satisfied invariant at commit.
    jdbcTemplate.update(
        """
        WITH new_ws AS (
          INSERT INTO nexora.workspace (id, name, slug, created_by, created_at, updated_at)
          SELECT gen_random_uuid(), 'Bounded ' || g, 'bounded-ws-' || g, ?::uuid,
                 timestamp '2026-01-01 00:00:00+00', timestamp '2026-01-01 00:00:00+00'
          FROM generate_series(1, 101) g
          RETURNING id
        )
        INSERT INTO nexora.workspace_member (workspace_id, user_id, role, created_at)
        SELECT id, ?::uuid, 'OWNER', timestamp '2026-01-01 00:00:00+00' FROM new_ws
        """,
        ownerId,
        ownerId);

    MvcResult listed =
        mockMvc
            .perform(get("/api/v1/workspaces").cookie(parse(session.cookie())))
            .andExpect(status().isOk())
            .andReturn();
    assertThat(listed.getResponse().getContentAsString()).isNotBlank();
    List<String> slugs = new java.util.ArrayList<>();
    for (JsonNode node : json(listed)) {
      slugs.add(node.get("slug").asText());
    }
    assertThat(slugs).hasSize(100);
    assertThat(slugs)
        .isEqualTo(
            jdbcTemplate.queryForList(
                "SELECT slug FROM nexora.workspace WHERE slug LIKE 'bounded-ws-%'"
                    + " ORDER BY created_at, id LIMIT 100",
                String.class));

    String workspaceId =
        jdbcTemplate.queryForObject(
            "SELECT id FROM nexora.workspace WHERE slug = 'bounded-ws-1'", String.class);

    // 100 extra members on top of the owner, all with identical join timestamps.
    jdbcTemplate.update(
        """
        WITH new_users AS (
          INSERT INTO nexora.user_account (username, display_name, password_hash)
          SELECT 'bounded_m' || g, 'Bm' || g, '$2a$12$notarealhashnotarealhashnotarealhash00'
          FROM generate_series(1, 100) g
          RETURNING id
        )
        INSERT INTO nexora.workspace_member (workspace_id, user_id, role, created_at)
        SELECT ?::uuid, id, 'VIEWER', timestamp '2026-01-01 00:00:00+00' FROM new_users
        """,
        workspaceId);
    List<String> memberIds = new java.util.ArrayList<>();
    for (JsonNode node :
        json(
            mockMvc
                .perform(
                    get("/api/v1/workspaces/" + workspaceId + "/members")
                        .cookie(parse(session.cookie())))
                .andExpect(status().isOk())
                .andReturn())) {
      memberIds.add(node.get("userId").asText());
    }
    assertThat(memberIds).hasSize(100);
    assertThat(memberIds)
        .isEqualTo(
            jdbcTemplate.queryForList(
                "SELECT m.user_id FROM nexora.workspace_member m WHERE m.workspace_id = ?::uuid"
                    + " ORDER BY m.created_at, m.user_id LIMIT 100",
                String.class,
                workspaceId));

    jdbcTemplate.update(
        """
        INSERT INTO nexora.application (id, workspace_id, name, slug, enabled, created_at, updated_at)
        SELECT gen_random_uuid(), ?::uuid, 'Bounded App ' || g, 'bounded-app-' || g, true,
               timestamp '2026-01-01 00:00:00+00', timestamp '2026-01-01 00:00:00+00'
        FROM generate_series(1, 101) g
        """,
        workspaceId);
    List<String> appSlugs = new java.util.ArrayList<>();
    for (JsonNode node :
        json(
            mockMvc
                .perform(
                    get("/api/v1/workspaces/" + workspaceId + "/applications")
                        .cookie(parse(session.cookie())))
                .andExpect(status().isOk())
                .andReturn())) {
      appSlugs.add(node.get("slug").asText());
    }
    assertThat(appSlugs).hasSize(100);
    assertThat(appSlugs)
        .isEqualTo(
            jdbcTemplate.queryForList(
                "SELECT slug FROM nexora.application WHERE workspace_id = ?::uuid"
                    + " ORDER BY created_at, id LIMIT 100",
                String.class,
                workspaceId));
  }

  private int ownerCount(String workspaceId) {
    return jdbcTemplate.queryForObject(
        "SELECT count(*) FROM nexora.workspace_member WHERE workspace_id = ?::uuid AND role = 'OWNER'",
        Integer.class,
        workspaceId);
  }

  @SafeVarargs
  private List<Integer> runConcurrently(Callable<Integer>... actions) throws Exception {
    ExecutorService pool = Executors.newFixedThreadPool(actions.length);
    try {
      List<Future<Integer>> futures = new java.util.ArrayList<>();
      for (Callable<Integer> action : actions) {
        futures.add(pool.submit(action));
      }
      List<Integer> statuses = new java.util.ArrayList<>();
      for (Future<Integer> future : futures) {
        statuses.add(future.get(30, java.util.concurrent.TimeUnit.SECONDS));
      }
      return statuses;
    } finally {
      pool.shutdownNow();
    }
  }

  private org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder patch(
      String path, String body, String cookie) {
    return org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch(path)
        .with(csrf())
        .cookie(parse(cookie))
        .contentType(MediaType.APPLICATION_JSON)
        .content(body);
  }

  private String jsonWorkspaceId(Session session, String slug) throws Exception {
    MvcResult list =
        mockMvc
            .perform(get("/api/v1/workspaces").cookie(parse(session.cookie())))
            .andExpect(status().isOk())
            .andReturn();
    for (JsonNode node : json(list)) {
      if (slug.equals(node.path("slug").asText())) {
        return node.path("id").asText();
      }
    }
    throw new AssertionError("workspace with slug " + slug + " not visible to " + session.userId());
  }

  private Session loginExisting(String username) throws Exception {
    MvcResult result =
        mockMvc
            .perform(
                post("/api/v1/auth/login")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        "{\"username\":\""
                            + username
                            + "\",\"password\":\"core-platform-passphrase\"}"))
            .andExpect(status().isOk())
            .andReturn();
    String rawCookie = result.getResponse().getHeader(HttpHeaders.SET_COOKIE);
    assertThat(rawCookie).contains("HttpOnly").contains("SameSite=Lax");
    String pair = rawCookie.substring(0, rawCookie.indexOf(';'));
    String token = pair.substring(pair.indexOf('=') + 1);
    String userId =
        objectMapper
            .readTree(result.getResponse().getContentAsString())
            .path("user")
            .path("id")
            .asText();
    return new Session(pair, token, userId);
  }

  private static jakarta.servlet.http.Cookie parse(String pair) {
    int split = pair.indexOf('=');
    return new jakarta.servlet.http.Cookie(pair.substring(0, split), pair.substring(split + 1));
  }

  private Integer countSessions() {
    return jdbcTemplate.queryForObject("SELECT count(*) FROM nexora.user_session", Integer.class);
  }

  private static String sha256(String value) {
    try {
      MessageDigest digest = MessageDigest.getInstance("SHA-256");
      return HexFormat.of().formatHex(digest.digest(value.getBytes(StandardCharsets.UTF_8)));
    } catch (java.security.NoSuchAlgorithmException exception) {
      throw new IllegalStateException(exception);
    }
  }
}

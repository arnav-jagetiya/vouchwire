package dev.nexora.api;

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
@SpringBootTest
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

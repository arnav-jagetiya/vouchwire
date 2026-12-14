package dev.vouchwire.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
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
 * B0.1 API-key lifecycle over the real HTTP surface: one-time secret disclosure, key
 * authentication, rotation, revocation, tenant isolation and the OWNER-only management rule.
 */
@SpringBootTest(
    properties = {
      "vouchwire.rate-limit.ip-max-requests=10000",
      "vouchwire.rate-limit.account-max-requests=10000"
    })
@AutoConfigureMockMvc
@Testcontainers
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class ApiKeyIntegrationIT {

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

  private static String ownerCookie;
  private static String workspaceId;
  private static String applicationId;
  private static String keyId;
  private static String plaintextKey;

  private String register(String username) throws Exception {
    MvcResult result =
        mockMvc
            .perform(
                post("/api/v1/auth/register")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        """
                        {"username":"%s","displayName":"Key %s","password":"core-platform-passphrase"}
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

  private String createApplication(String cookie, String slug) throws Exception {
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

  private String keysPath() {
    return "/api/v1/workspaces/" + workspaceId + "/applications/" + applicationId + "/api-keys";
  }

  private MvcResult createKey(String cookie, String name) throws Exception {
    return mockMvc
        .perform(
            post(keysPath())
                .with(csrf())
                .cookie(parse(cookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"%s\"}".formatted(name)))
        .andReturn();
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

  @Test
  @Order(1)
  void creationDisclosesTheSecretExactlyOnce() throws Exception {
    ownerCookie = register("ak_owner");
    workspaceId = createWorkspace(ownerCookie, "Key Workspace", "ak-workspace");
    applicationId = createApplication(ownerCookie, "ak-app");

    MvcResult created =
        mockMvc
            .perform(
                post(keysPath())
                    .with(csrf())
                    .cookie(parse(ownerCookie))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"name\":\"CI ingestion key\"}"))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.plaintextKey").isNotEmpty())
            .andExpect(jsonPath("$.key.prefix").isNotEmpty())
            .andReturn();
    JsonNode body = json(created);
    plaintextKey = body.path("plaintextKey").asText();
    keyId = body.path("key").path("id").asText();
    assertThat(plaintextKey).startsWith("vwk_live_");
    assertThat(keyId).isNotBlank();

    mockMvc
        .perform(get(keysPath()).cookie(parse(ownerCookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].id").value(keyId))
        .andExpect(jsonPath("$[0].plaintextKey").doesNotExist())
        .andExpect(jsonPath("$[0].key").doesNotExist());
  }

  @Test
  @Order(2)
  void theKeyAuthenticatesIngestionAndLastUseIsTracked() throws Exception {
    MvcResult accepted =
        ingest(plaintextKey, "ak-idem-1", "{\"type\":\"key.probe\",\"data\":{\"n\":1}}");
    assertThat(accepted.getResponse().getStatus()).isEqualTo(202);

    mockMvc
        .perform(get(keysPath()).cookie(parse(ownerCookie)))
        .andExpect(jsonPath("$[0].lastUsedAt").isNotEmpty());

    MvcResult invalid = ingest("vwk_live_invalidkey.value", "ak-idem-invalid", "{}");
    assertThat(invalid.getResponse().getStatus()).isEqualTo(401);
  }

  @Test
  @Order(3)
  void rotationIssuesAReplacementAndRevokesTheOldKeyImmediately() throws Exception {
    MvcResult rotated =
        mockMvc
            .perform(
                post(keysPath() + "/" + keyId + "/rotate").with(csrf()).cookie(parse(ownerCookie)))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.plaintextKey").isNotEmpty())
            .andReturn();
    String replacement = json(rotated).path("plaintextKey").asText();
    assertThat(replacement).isNotEqualTo(plaintextKey);

    assertThat(ingest(plaintextKey, "ak-idem-old", "{}").getResponse().getStatus()).isEqualTo(401);
    assertThat(
            ingest(replacement, "ak-idem-new", "{\"type\":\"key.rotation.probe\",\"data\":{}}")
                .getResponse()
                .getStatus())
        .isEqualTo(202);

    MvcResult listed =
        mockMvc
            .perform(get(keysPath()).cookie(parse(ownerCookie)))
            .andExpect(status().isOk())
            .andReturn();
    JsonNode keys = json(listed);
    boolean oldRevoked = false;
    String newKeyId = null;
    for (JsonNode node : keys) {
      if (node.path("id").asText().equals(keyId)) {
        oldRevoked = !node.path("revokedAt").isNull();
      } else {
        newKeyId = node.path("id").asText();
      }
    }
    assertThat(oldRevoked).isTrue();
    assertThat(newKeyId).isNotBlank();
    keyId = newKeyId;
    plaintextKey = replacement;
  }

  @Test
  @Order(4)
  void revocationIsImmediatelyEffective() throws Exception {
    mockMvc
        .perform(post(keysPath() + "/" + keyId + "/revoke").with(csrf()).cookie(parse(ownerCookie)))
        .andExpect(status().isOk());

    assertThat(ingest(plaintextKey, "ak-idem-revoked", "{}").getResponse().getStatus())
        .isEqualTo(401);
  }

  @Test
  @Order(5)
  void anotherTenantCannotListOrCreateKeys() throws Exception {
    String stranger = register("ak_stranger");

    assertThat(createKey(stranger, "Stolen key").getResponse().getStatus()).isEqualTo(403);
    mockMvc.perform(get(keysPath()).cookie(parse(stranger))).andExpect(status().isForbidden());
  }

  @Test
  @Order(6)
  void onlyTheOwnerMayManageKeys() throws Exception {
    register("ak_maint");
    register("ak_viewer");
    mockMvc
        .perform(
            post("/api/v1/workspaces/" + workspaceId + "/members")
                .with(csrf())
                .cookie(parse(ownerCookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"ak_maint\",\"role\":\"MAINTAINER\"}"))
        .andExpect(status().isNoContent());
    mockMvc
        .perform(
            post("/api/v1/workspaces/" + workspaceId + "/members")
                .with(csrf())
                .cookie(parse(ownerCookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"ak_viewer\",\"role\":\"VIEWER\"}"))
        .andExpect(status().isNoContent());

    String maintainer = register("ak_maint2");
    String viewer = register("ak_viewer2");
    mockMvc
        .perform(
            post("/api/v1/workspaces/" + workspaceId + "/members")
                .with(csrf())
                .cookie(parse(ownerCookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"ak_maint2\",\"role\":\"MAINTAINER\"}"))
        .andExpect(status().isNoContent());
    mockMvc
        .perform(
            post("/api/v1/workspaces/" + workspaceId + "/members")
                .with(csrf())
                .cookie(parse(ownerCookie))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"ak_viewer2\",\"role\":\"VIEWER\"}"))
        .andExpect(status().isNoContent());

    assertThat(createKey(maintainer, "Maintainer key").getResponse().getStatus()).isEqualTo(403);
    assertThat(createKey(viewer, "Viewer key").getResponse().getStatus()).isEqualTo(403);
  }

  private jakarta.servlet.http.Cookie parse(String pair) {
    int separator = pair.indexOf('=');
    return new jakarta.servlet.http.Cookie(
        pair.substring(0, separator), pair.substring(separator + 1));
  }
}

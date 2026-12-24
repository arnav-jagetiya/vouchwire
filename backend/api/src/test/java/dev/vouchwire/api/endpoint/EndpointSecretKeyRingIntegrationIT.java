package dev.vouchwire.api.endpoint;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.vouchwire.api.VouchwireApiApplication;
import dev.vouchwire.api.foundation.EndpointSecretReencryptionProperties;
import dev.vouchwire.api.foundation.EndpointSecretReencryptionProperties.Mode;
import dev.vouchwire.api.foundation.EndpointSecretReencryptionService;
import dev.vouchwire.api.foundation.EndpointUrlPolicy;
import dev.vouchwire.api.foundation.SecretCipher;
import dev.vouchwire.api.foundation.StandardWebhookSigner;
import dev.vouchwire.core.security.EncryptionKeyRing;
import jakarta.servlet.http.Cookie;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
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
 * Verifies multi-version {@link EncryptionKeyRing} persistence (write-v2 / read-v1+v2), startup DB
 * compatibility checks, bounded {@code DRY_RUN}/{@code EXECUTE} re-encryption, and workspace audit
 * attribution.
 */
@SpringBootTest(
    classes = {VouchwireApiApplication.class, EndpointSecretKeyRingIntegrationIT.Harness.class},
    properties = {
      "vouchwire.rate-limit.ip-max-requests=10000",
      "vouchwire.rate-limit.account-max-requests=10000"
    })
@AutoConfigureMockMvc
@Testcontainers
class EndpointSecretKeyRingIntegrationIT {

  private static final String KEY_V1 = encodeKey(11);
  private static final String KEY_V2 = encodeKey(22);

  @Container
  private static final PostgreSQLContainer<?> POSTGRES =
      new PostgreSQLContainer<>("postgres:17-alpine");

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) {
    registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
    registry.add("spring.datasource.username", POSTGRES::getUsername);
    registry.add("spring.datasource.password", POSTGRES::getPassword);
    registry.add("vouchwire.b0.secrets.encryption-key", () -> KEY_V1);
    registry.add("vouchwire.b0.secrets.keys-encoded", () -> "2=" + KEY_V2);
    registry.add("vouchwire.b0.secrets.active-key-version", () -> "2");
  }

  @TestConfiguration(proxyBeanMethods = false)
  static class Harness {
    @Bean
    @Primary
    EndpointUrlPolicy allowTestHostPolicy() {
      return new EndpointUrlPolicy(
          host -> new InetAddress[] {InetAddress.getByName("93.184.216.34")});
    }
  }

  @Autowired private MockMvc mockMvc;
  @Autowired private ObjectMapper objectMapper;
  @Autowired private JdbcTemplate jdbc;
  @Autowired private SecretCipher activeCipher;
  @Autowired private StandardWebhookSigner signer;
  @Autowired private EndpointSecretReencryptionService reencryptionService;

  @Test
  void writesPersistActiveVersion2AndReencryptsLegacyV1AcrossWorkspacesWithTenantAudits()
      throws Exception {
    assertThat(activeCipher.activeKeyVersion()).isEqualTo(2);

    // Tenant A: create endpoint + rotate secret -> both persist encryption_key_version=2.
    String cookieA = register("kr_owner_a");
    String wsA = createWorkspace(cookieA, "KeyRing A", "kr-ws-a");
    String appA = createApplication(cookieA, wsA, "kr-app-a");
    String pathA = "/api/v1/workspaces/" + wsA + "/applications/" + appA + "/endpoints";
    String epA =
        json(mockMvc
                .perform(
                    post(pathA)
                        .with(csrf())
                        .cookie(parse(cookieA))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"V2 Hook\",\"url\":\"https://customer.test/v2\"}"))
                .andExpect(status().isCreated())
                .andReturn())
            .path("endpoint")
            .path("id")
            .asText();

    mockMvc
        .perform(post(pathA + "/" + epA + "/secret/rotate").with(csrf()).cookie(parse(cookieA)))
        .andExpect(status().isCreated());

    List<Integer> encVersionsA =
        jdbc.queryForList(
            "SELECT encryption_key_version FROM nexora.endpoint_secret WHERE endpoint_id = ?::uuid ORDER BY key_version",
            Integer.class,
            epA);
    assertThat(encVersionsA).containsExactly(2, 2);

    SecretCipher v1Only = new SecretCipher(KEY_V1);
    Map<String, Object> newestSecretRow =
        jdbc.queryForMap(
            "SELECT encryption_key_version, nonce, ciphertext FROM nexora.endpoint_secret"
                + " WHERE endpoint_id = ?::uuid ORDER BY key_version DESC LIMIT 1",
            epA);
    assertThat(newestSecretRow.get("encryption_key_version")).isEqualTo(2);
    assertThatThrownBy(
            () ->
                v1Only.open(
                    (byte[]) newestSecretRow.get("nonce"),
                    (byte[]) newestSecretRow.get("ciphertext"),
                    2))
        .isInstanceOf(IllegalStateException.class);

    // Seed a legacy v1 secret on epA (retired=false) and another on Tenant B (one active, one
    // retired) simulating records written before v2 activation.
    String cookieB = register("kr_owner_b");
    String wsB = createWorkspace(cookieB, "KeyRing B", "kr-ws-b");
    String appB = createApplication(cookieB, wsB, "kr-app-b");
    String pathB = "/api/v1/workspaces/" + wsB + "/applications/" + appB + "/endpoints";
    String epB =
        json(mockMvc
                .perform(
                    post(pathB)
                        .with(csrf())
                        .cookie(parse(cookieB))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Legacy Hook\",\"url\":\"https://customer.test/v1\"}"))
                .andExpect(status().isCreated())
                .andReturn())
            .path("endpoint")
            .path("id")
            .asText();

    String legacyPlaintext = signer.generateSecret();
    SecretCipher.Sealed legacySealed =
        v1Only.seal(legacyPlaintext.getBytes(StandardCharsets.UTF_8));
    assertThat(legacySealed.keyVersion()).isEqualTo(1);
    jdbc.update(
        """
        UPDATE nexora.endpoint_secret
           SET encryption_key_version = 1,
               nonce = ?,
               ciphertext = ?
         WHERE endpoint_id = ?::uuid
        """,
        legacySealed.nonce(),
        legacySealed.ciphertext(),
        epB);

    // Retiring v1 while active rows remain on v1 fails startup validation.
    EncryptionKeyRing v2OnlyRing = EncryptionKeyRing.fromConfig(null, Map.of(2, KEY_V2), null, 2);
    List<Integer> activeNow =
        jdbc.queryForList(
            "SELECT DISTINCT encryption_key_version FROM nexora.endpoint_secret WHERE retired_at IS NULL",
            Integer.class);
    assertThatThrownBy(() -> v2OnlyRing.validateStoredVersions(activeNow, List.of(), false))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("1");

    // 1. DRY_RUN scans candidates cleanly without mutating DB or creating audit rows.
    EndpointSecretReencryptionService.Report dryRun =
        reencryptionService.run(new EndpointSecretReencryptionProperties(Mode.DRY_RUN, 1, true, 1));
    assertThat(dryRun.candidateSecrets()).isEqualTo(1);
    assertThat(dryRun.reencryptedSecrets()).isZero();
    assertThat(
            jdbc.queryForObject(
                "SELECT encryption_key_version FROM nexora.endpoint_secret WHERE endpoint_id = ?::uuid",
                Integer.class,
                epB))
        .isEqualTo(1);

    // 2. EXECUTE re-encrypts bounded batches to v2, writes workspace-scoped audit, preserves
    // plaintext & HMAC.
    EndpointSecretReencryptionService.Report execute =
        reencryptionService.run(new EndpointSecretReencryptionProperties(Mode.EXECUTE, 1, true, 1));
    assertThat(execute.reencryptedSecrets()).isEqualTo(1);

    // Running EXECUTE again is idempotent (0 remaining candidates).
    EndpointSecretReencryptionService.Report rerun =
        reencryptionService.run(new EndpointSecretReencryptionProperties(Mode.EXECUTE, 1, true, 1));
    assertThat(rerun.candidateSecrets()).isZero();
    assertThat(rerun.reencryptedSecrets()).isZero();

    Map<String, Object> migratedRow =
        jdbc.queryForMap(
            "SELECT encryption_key_version, nonce, ciphertext FROM nexora.endpoint_secret WHERE endpoint_id = ?::uuid",
            epB);
    assertThat(migratedRow.get("encryption_key_version")).isEqualTo(2);
    assertThat((byte[]) migratedRow.get("nonce")).isNotEqualTo(legacySealed.nonce());
    byte[] decrypted =
        activeCipher.open(
            (byte[]) migratedRow.get("nonce"), (byte[]) migratedRow.get("ciphertext"), 2);
    assertThat(new String(decrypted, StandardCharsets.UTF_8)).isEqualTo(legacyPlaintext);

    // Standard Webhooks HMAC remains identical pre- and post-reencryption.
    byte[] samplePayload = "{\"event\":\"test\"}".getBytes(StandardCharsets.UTF_8);
    String sigBefore =
        signer
            .sign(
                signer.decodeSecret(legacyPlaintext), samplePayload, "msg_reenc_1", 1_700_000_000L)
            .headerValue();
    String sigAfter =
        signer
            .sign(
                signer.decodeSecret(new String(decrypted, StandardCharsets.UTF_8)),
                samplePayload,
                "msg_reenc_1",
                1_700_000_000L)
            .headerValue();
    assertThat(sigAfter).isEqualTo(sigBefore);

    // Tenant-scoped audit event exists in wsB only, not wsA.
    Integer auditsB =
        jdbc.queryForObject(
            "SELECT count(*) FROM nexora.audit_event"
                + " WHERE workspace_id = ?::uuid AND actor_kind = 'SYSTEM'"
                + "   AND action = 'endpoint_secret.reencrypted' AND target_id = ?::uuid",
            Integer.class,
            wsB,
            epB);
    Integer auditsA =
        jdbc.queryForObject(
            "SELECT count(*) FROM nexora.audit_event"
                + " WHERE workspace_id = ?::uuid AND action = 'endpoint_secret.reencrypted'",
            Integer.class,
            wsA);
    assertThat(auditsB).isEqualTo(1);
    assertThat(auditsA).isZero();

    // Now removing v1 succeeds validation cleanly.
    List<Integer> remainingActive =
        jdbc.queryForList(
            "SELECT DISTINCT encryption_key_version FROM nexora.endpoint_secret WHERE retired_at IS NULL",
            Integer.class);
    List<Integer> remainingRetired =
        jdbc.queryForList(
            "SELECT DISTINCT encryption_key_version FROM nexora.endpoint_secret WHERE retired_at IS NOT NULL",
            Integer.class);
    assertThat(v2OnlyRing.validateStoredVersions(remainingActive, remainingRetired, true))
        .isEmpty();
  }

  @Test
  void respectsIncludeRetiredFromVersionAndDisabledMode() throws Exception {
    String cookie = register("kr_owner_flags");
    String ws = createWorkspace(cookie, "KeyRing Flags", "kr-ws-flags");
    String app = createApplication(cookie, ws, "kr-app-flags");
    String path = "/api/v1/workspaces/" + ws + "/applications/" + app + "/endpoints";
    String ep =
        json(mockMvc
                .perform(
                    post(path)
                        .with(csrf())
                        .cookie(parse(cookie))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                            "{\"name\":\"Flags Hook\",\"url\":\"https://customer.test/flags\"}"))
                .andExpect(status().isCreated())
                .andReturn())
            .path("endpoint")
            .path("id")
            .asText();

    // Rotate once so key_version=1 can be retired while key_version=2 remains active.
    mockMvc
        .perform(post(path + "/" + ep + "/secret/rotate").with(csrf()).cookie(parse(cookie)))
        .andExpect(status().isCreated());
    String secretId1 =
        jdbc.queryForObject(
            "SELECT id::text FROM nexora.endpoint_secret WHERE endpoint_id = ?::uuid AND key_version = 1",
            String.class,
            ep);
    mockMvc
        .perform(
            post(path + "/" + ep + "/secrets/" + secretId1 + "/retire")
                .with(csrf())
                .cookie(parse(cookie)))
        .andExpect(status().isOk());

    // Seal key_version=1 (retired) with v1 key so it becomes a retired v1 candidate.
    SecretCipher v1Only = new SecretCipher(KEY_V1);
    String retiredPlaintext = signer.generateSecret();
    SecretCipher.Sealed retiredSealed =
        v1Only.seal(retiredPlaintext.getBytes(StandardCharsets.UTF_8));
    jdbc.update(
        """
        UPDATE nexora.endpoint_secret
           SET encryption_key_version = 1,
               nonce = ?,
               ciphertext = ?
         WHERE endpoint_id = ?::uuid AND key_version = 1
        """,
        retiredSealed.nonce(),
        retiredSealed.ciphertext(),
        ep);

    // 1. Mode.DISABLED is a strict no-op.
    EndpointSecretReencryptionService.Report disabled =
        reencryptionService.run(
            new EndpointSecretReencryptionProperties(Mode.DISABLED, 10, true, 1));
    assertThat(disabled.scannedEndpoints()).isZero();
    assertThat(disabled.candidateSecrets()).isZero();
    assertThat(disabled.reencryptedSecrets()).isZero();

    // 2. Non-matching fromVersion excludes the v1 secret.
    EndpointSecretReencryptionService.Report wrongFromVersion =
        reencryptionService.run(
            new EndpointSecretReencryptionProperties(Mode.DRY_RUN, 10, true, 99));
    assertThat(wrongFromVersion.candidateSecrets()).isZero();

    // 3. includeRetired=false skips retired secrets during both DRY_RUN and EXECUTE.
    EndpointSecretReencryptionService.Report skipRetiredDry =
        reencryptionService.run(
            new EndpointSecretReencryptionProperties(Mode.DRY_RUN, 10, false, 1));
    assertThat(skipRetiredDry.candidateSecrets()).isZero();

    EndpointSecretReencryptionService.Report skipRetiredExec =
        reencryptionService.run(
            new EndpointSecretReencryptionProperties(Mode.EXECUTE, 10, false, 1));
    assertThat(skipRetiredExec.reencryptedSecrets()).isZero();
    assertThat(
            jdbc.queryForObject(
                "SELECT encryption_key_version FROM nexora.endpoint_secret WHERE endpoint_id = ?::uuid AND key_version = 1",
                Integer.class,
                ep))
        .isEqualTo(1);

    // 4. includeRetired=true with fromVersion=null re-encrypts the retired v1 secret to v2.
    EndpointSecretReencryptionService.Report includeRetiredExec =
        reencryptionService.run(
            new EndpointSecretReencryptionProperties(Mode.EXECUTE, 10, true, null));
    assertThat(includeRetiredExec.reencryptedSecrets()).isEqualTo(1);

    Map<String, Object> updated =
        jdbc.queryForMap(
            "SELECT encryption_key_version, retired_at, nonce, ciphertext FROM nexora.endpoint_secret WHERE endpoint_id = ?::uuid AND key_version = 1",
            ep);
    assertThat(updated.get("encryption_key_version")).isEqualTo(2);
    assertThat(updated.get("retired_at")).isNotNull();
    byte[] decrypted =
        activeCipher.open((byte[]) updated.get("nonce"), (byte[]) updated.get("ciphertext"), 2);
    assertThat(new String(decrypted, StandardCharsets.UTF_8)).isEqualTo(retiredPlaintext);
  }

  private static String encodeKey(int filler) {
    byte[] bytes = new byte[32];
    Arrays.fill(bytes, (byte) filler);
    return Base64.getEncoder().encodeToString(bytes);
  }

  private String register(String username) throws Exception {
    MvcResult res =
        mockMvc
            .perform(
                post("/api/v1/auth/register")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        "{\"username\":\"%s\",\"displayName\":\"User %s\",\"password\":\"core-platform-passphrase\"}"
                            .formatted(username, username)))
            .andExpect(status().isCreated())
            .andReturn();
    String raw = res.getResponse().getHeader(HttpHeaders.SET_COOKIE);
    return raw.substring(0, raw.indexOf(';'));
  }

  private String createWorkspace(String cookie, String name, String slug) throws Exception {
    MvcResult res =
        mockMvc
            .perform(
                post("/api/v1/workspaces")
                    .with(csrf())
                    .cookie(parse(cookie))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"name\":\"%s\",\"slug\":\"%s\"}".formatted(name, slug)))
            .andExpect(status().isCreated())
            .andReturn();
    return json(res).path("id").asText();
  }

  private String createApplication(String cookie, String workspaceId, String slug)
      throws Exception {
    MvcResult res =
        mockMvc
            .perform(
                post("/api/v1/workspaces/" + workspaceId + "/applications")
                    .with(csrf())
                    .cookie(parse(cookie))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"name\":\"App %s\",\"slug\":\"%s\"}".formatted(slug, slug)))
            .andExpect(status().isCreated())
            .andReturn();
    return json(res).path("id").asText();
  }

  private JsonNode json(MvcResult res) throws Exception {
    return objectMapper.readTree(res.getResponse().getContentAsString());
  }

  private static Cookie parse(String pair) {
    int sep = pair.indexOf('=');
    return new Cookie(pair.substring(0, sep), pair.substring(sep + 1));
  }
}

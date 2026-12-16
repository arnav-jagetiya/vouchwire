package dev.vouchwire.api.endpoint;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpsConfigurator;
import com.sun.net.httpserver.HttpsServer;
import dev.vouchwire.api.VouchwireApiApplication;
import dev.vouchwire.api.foundation.EndpointUrlPolicy;
import dev.vouchwire.api.foundation.SecretCipher;
import dev.vouchwire.api.foundation.StandardWebhookSigner;
import jakarta.servlet.http.Cookie;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;
import org.apache.hc.client5.http.DnsResolver;
import org.apache.hc.client5.http.SchemePortResolver;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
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
 * Full API-driven endpoint signing-secret rotation lifecycle test over real V12 schema,
 * SecretCipher encryption, EndpointService sequence management, and signed HTTPS Test Ping probes.
 */
@SpringBootTest(
    classes = {
      VouchwireApiApplication.class,
      EndpointSecretRotationLifecycleIT.RotationPingHarness.class
    },
    properties = {
      "vouchwire.rate-limit.ip-max-requests=10000",
      "vouchwire.rate-limit.account-max-requests=10000"
    })
@AutoConfigureMockMvc
@Testcontainers
class EndpointSecretRotationLifecycleIT {

  private static final String TEST_ENCRYPTION_KEY =
      Base64.getEncoder()
          .encodeToString("0123456789abcdef0123456789abcdef".getBytes(StandardCharsets.UTF_8));

  @Container
  private static final PostgreSQLContainer<?> POSTGRES =
      new PostgreSQLContainer<>("postgres:17-alpine");

  @TempDir static Path tempDir;

  private static HttpsServer server;
  private static SSLContext tlsContext;
  private static int serverPort;
  private static final AtomicReference<CapturedPing> LAST_PING = new AtomicReference<>();

  record CapturedPing(String webhookId, String timestamp, String signatureHeader, byte[] body) {}

  @BeforeAll
  static void startTlsReceiver() throws Exception {
    tlsContext = buildSelfSignedContext("customer.test", tempDir.resolve("rot-ping.p12"));
    server = HttpsServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
    server.setHttpsConfigurator(new HttpsConfigurator(tlsContext));
    server.createContext(
        "/webhooks",
        exchange -> {
          byte[] body = exchange.getRequestBody().readAllBytes();
          LAST_PING.set(
              new CapturedPing(
                  exchange.getRequestHeaders().getFirst("webhook-id"),
                  exchange.getRequestHeaders().getFirst("webhook-timestamp"),
                  exchange.getRequestHeaders().getFirst("webhook-signature"),
                  body));
          byte[] reply = "{\"ok\":true}".getBytes(StandardCharsets.UTF_8);
          exchange.sendResponseHeaders(200, reply.length);
          exchange.getResponseBody().write(reply);
          exchange.close();
        });
    server.start();
    serverPort = server.getAddress().getPort();
  }

  @AfterAll
  static void stopTlsReceiver() {
    if (server != null) {
      server.stop(0);
    }
  }

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) {
    registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
    registry.add("spring.datasource.username", POSTGRES::getUsername);
    registry.add("spring.datasource.password", POSTGRES::getPassword);
    registry.add("vouchwire.b0.secrets.encryption-key", () -> TEST_ENCRYPTION_KEY);
  }

  @TestConfiguration(proxyBeanMethods = false)
  static class RotationPingHarness {

    @Bean
    @Primary
    EndpointUrlPolicy testEndpointUrlPolicy() {
      return new EndpointUrlPolicy(
          host -> {
            if ("customer.test".equals(host)) {
              return new InetAddress[] {InetAddress.getByName("93.184.216.34")};
            }
            return InetAddress.getAllByName(host);
          });
    }

    @Bean(destroyMethod = "close")
    @Primary
    EndpointPingService testEndpointPingService(
        JdbcTemplate jdbc,
        SecretCipher cipher,
        StandardWebhookSigner signer,
        EndpointUrlPolicy urlPolicy) {
      DnsResolver loopbackDns =
          new DnsResolver() {
            @Override
            public InetAddress[] resolve(String host) {
              return new InetAddress[] {InetAddress.getLoopbackAddress()};
            }

            @Override
            public String resolveCanonicalHostname(String host) {
              return host;
            }
          };
      SchemePortResolver testPorts = host -> serverPort;
      return new EndpointPingService(
          jdbc, cipher, signer, urlPolicy, loopbackDns, tlsContext, testPorts);
    }
  }

  @Autowired private MockMvc mockMvc;
  @Autowired private ObjectMapper objectMapper;
  @Autowired private JdbcTemplate jdbc;
  @Autowired private SecretCipher cipher;

  private final StandardWebhookSigner signer = new StandardWebhookSigner();

  @Test
  void createRotatePingRetireRepeatAndReadHistoricalSecretsEndToEnd() throws Exception {
    // 1. Register user, create workspace & app, create endpoint via real API
    String cookie = register("rot_life_u");
    String workspaceId = createWorkspace(cookie, "Rotation WS", "rot-life-ws");
    String applicationId = createApplication(cookie, workspaceId, "rot-life-app");
    String epPath =
        "/api/v1/workspaces/%s/applications/%s/endpoints".formatted(workspaceId, applicationId);

    JsonNode created =
        json(
            mockMvc
                .perform(
                    post(epPath)
                        .with(csrf())
                        .cookie(parse(cookie))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                            "{\"name\":\"Rot Hook\",\"url\":\"https://customer.test/webhooks\"}"))
                .andExpect(status().isCreated())
                .andReturn());
    String endpointId = created.path("endpoint").path("id").asText();
    String secret1 = created.path("signingSecret").asText();
    assertThat(secret1).startsWith("whsec_");

    List<Map<String, Object>> v1Rows = secretDbRows(endpointId);
    assertThat(v1Rows).hasSize(1);
    assertThat(((Number) v1Rows.get(0).get("key_version")).intValue()).isEqualTo(1);
    assertThat(((Number) v1Rows.get(0).get("encryption_key_version")).intValue()).isEqualTo(1);

    // 2. Ping endpoint using initial v1 secret and verify cryptographic signature
    mockMvc
        .perform(post(epPath + "/" + endpointId + "/ping").with(csrf()).cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.reachable").value(true))
        .andExpect(jsonPath("$.statusCode").value(200));

    CapturedPing ping1 = LAST_PING.get();
    assertThat(ping1).isNotNull();
    assertThat(signatureTokens(ping1.signatureHeader())).hasSize(1);
    assertThat(matchesSecret(secret1, ping1)).isTrue();

    // 3. Rotate secret -> v2 inserted with key_version=2 and encryption_key_version=1
    String secret2 = rotateViaApi(cookie, epPath, endpointId);
    assertThat(secret2).isNotEqualTo(secret1);

    mockMvc
        .perform(get(epPath + "/" + endpointId + "/secrets").cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.length()").value(2))
        .andExpect(jsonPath("$[0].keyVersion").value(2))
        .andExpect(jsonPath("$[0].active").value(true))
        .andExpect(jsonPath("$[1].keyVersion").value(1))
        .andExpect(jsonPath("$[1].active").value(true));

    List<Map<String, Object>> v2Rows = secretDbRows(endpointId);
    assertThat(v2Rows)
        .extracting(r -> ((Number) r.get("key_version")).intValue())
        .containsExactly(1, 2);
    assertThat(v2Rows)
        .extracting(r -> ((Number) r.get("encryption_key_version")).intValue())
        .containsOnly(1);

    // 4. Ping endpoint after rotation -> both active overlapping secrets verify cleanly
    // oldest-first
    mockMvc
        .perform(post(epPath + "/" + endpointId + "/ping").with(csrf()).cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.reachable").value(true))
        .andExpect(jsonPath("$.statusCode").value(200));

    CapturedPing pingOverlap = LAST_PING.get();
    List<String> overlapTokens = signatureTokens(pingOverlap.signatureHeader());
    assertThat(overlapTokens).hasSize(2);
    assertThat(overlapTokens.get(0)).isEqualTo(expectedToken(secret1, pingOverlap));
    assertThat(overlapTokens.get(1)).isEqualTo(expectedToken(secret2, pingOverlap));
    assertThat(matchesSecret(secret1, pingOverlap)).isTrue();
    assertThat(matchesSecret(secret2, pingOverlap)).isTrue();

    // 5. Retire secret v1 -> retired secret is no longer accepted on ping
    String secret1Id =
        json(mockMvc
                .perform(get(epPath + "/" + endpointId + "/secrets").cookie(parse(cookie)))
                .andReturn())
            .get(1)
            .path("id")
            .asText();

    mockMvc
        .perform(
            post(epPath + "/" + endpointId + "/secrets/" + secret1Id + "/retire")
                .with(csrf())
                .cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.active").value(false));

    mockMvc
        .perform(post(epPath + "/" + endpointId + "/ping").with(csrf()).cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.reachable").value(true));

    CapturedPing pingAfterRetire = LAST_PING.get();
    assertThat(signatureTokens(pingAfterRetire.signatureHeader())).hasSize(1);
    assertThat(matchesSecret(secret2, pingAfterRetire)).isTrue();
    assertThat(matchesSecret(secret1, pingAfterRetire)).isFalse();

    // 6. Rotate repeatedly (v3, v4) -> verify sequence semantics & multi-key co-signing
    String secret3 = rotateViaApi(cookie, epPath, endpointId);
    String secret4 = rotateViaApi(cookie, epPath, endpointId);

    mockMvc
        .perform(get(epPath + "/" + endpointId + "/secrets").cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.length()").value(4))
        .andExpect(jsonPath("$[0].keyVersion").value(4))
        .andExpect(jsonPath("$[1].keyVersion").value(3))
        .andExpect(jsonPath("$[2].keyVersion").value(2))
        .andExpect(jsonPath("$[3].keyVersion").value(1));

    mockMvc
        .perform(post(epPath + "/" + endpointId + "/ping").with(csrf()).cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.reachable").value(true));

    CapturedPing pingQuad = LAST_PING.get();
    assertThat(signatureTokens(pingQuad.signatureHeader())).hasSize(3);
    assertThat(matchesSecret(secret1, pingQuad)).isFalse();
    assertThat(matchesSecret(secret2, pingQuad)).isTrue();
    assertThat(matchesSecret(secret3, pingQuad)).isTrue();
    assertThat(matchesSecret(secret4, pingQuad)).isTrue();

    // 7. Historical encrypted secret row (simulating pre-V12 rotated key_version=9 relying on
    // DEFAULT 1)
    String historicalSecret = signer.generateSecret();
    SecretCipher.Sealed sealedHistorical =
        cipher.seal(historicalSecret.getBytes(StandardCharsets.UTF_8));
    UUID actorId =
        jdbc.queryForObject(
            "SELECT created_by FROM nexora.endpoint WHERE id = ?",
            UUID.class,
            UUID.fromString(endpointId));
    jdbc.update(
        "INSERT INTO nexora.endpoint_secret"
            + " (workspace_id, application_id, endpoint_id, key_version, nonce, ciphertext, created_by)"
            + " VALUES (?, ?, ?, ?, ?, ?, ?)",
        UUID.fromString(workspaceId),
        UUID.fromString(applicationId),
        UUID.fromString(endpointId),
        9,
        sealedHistorical.nonce(),
        sealedHistorical.ciphertext(),
        actorId);

    mockMvc
        .perform(post(epPath + "/" + endpointId + "/ping").with(csrf()).cookie(parse(cookie)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.reachable").value(true));

    CapturedPing pingWithHistorical = LAST_PING.get();
    assertThat(signatureTokens(pingWithHistorical.signatureHeader())).hasSize(4);
    assertThat(matchesSecret(historicalSecret, pingWithHistorical)).isTrue();
  }

  private String rotateViaApi(String cookie, String epPath, String endpointId) throws Exception {
    return json(mockMvc
            .perform(
                post(epPath + "/" + endpointId + "/secret/rotate")
                    .with(csrf())
                    .cookie(parse(cookie)))
            .andExpect(status().isCreated())
            .andReturn())
        .path("signingSecret")
        .asText();
  }

  private List<Map<String, Object>> secretDbRows(String endpointId) {
    return jdbc.queryForList(
        "SELECT key_version, encryption_key_version FROM nexora.endpoint_secret"
            + " WHERE endpoint_id = ? ORDER BY key_version ASC",
        UUID.fromString(endpointId));
  }

  private String expectedToken(String rawSecret, CapturedPing ping) {
    return signer
        .sign(
            signer.decodeSecret(rawSecret),
            ping.body(),
            ping.webhookId(),
            Long.parseLong(ping.timestamp()))
        .headerValue();
  }

  private boolean matchesSecret(String rawSecret, CapturedPing ping) {
    String expected = expectedToken(rawSecret, ping);
    byte[] expectedBytes = expected.getBytes(StandardCharsets.UTF_8);
    return signatureTokens(ping.signatureHeader()).stream()
        .anyMatch(
            token -> MessageDigest.isEqual(expectedBytes, token.getBytes(StandardCharsets.UTF_8)));
  }

  private static List<String> signatureTokens(String header) {
    if (header == null || header.isBlank()) {
      return List.of();
    }
    return Arrays.asList(header.trim().split("\\s+"));
  }

  private String register(String username) throws Exception {
    MvcResult result =
        mockMvc
            .perform(
                post("/api/v1/auth/register")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        "{\"username\":\"%s\",\"displayName\":\"User %s\",\"password\":\"rotation-lifecycle-pass\"}"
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
                    .content("{\"name\":\"Rotation App\",\"slug\":\"%s\"}".formatted(slug)))
            .andExpect(status().isCreated())
            .andReturn();
    return json(result).path("id").asText();
  }

  private JsonNode json(MvcResult result) throws Exception {
    return objectMapper.readTree(result.getResponse().getContentAsString());
  }

  private static Cookie parse(String pair) {
    int separator = pair.indexOf('=');
    return new Cookie(pair.substring(0, separator), pair.substring(separator + 1));
  }

  private static SSLContext buildSelfSignedContext(String sanDns, Path keystorePath)
      throws Exception {
    Path keytool = Path.of(System.getProperty("java.home"), "bin", "keytool");
    String keytoolExe = Files.exists(keytool) ? keytool.toString() : "keytool";
    char[] pass = "testpass".toCharArray();
    Process process =
        new ProcessBuilder(
                keytoolExe,
                "-genkeypair",
                "-alias",
                "server",
                "-keyalg",
                "RSA",
                "-keysize",
                "2048",
                "-validity",
                "1",
                "-storetype",
                "PKCS12",
                "-keystore",
                keystorePath.toString(),
                "-storepass",
                new String(pass),
                "-dname",
                "CN=" + sanDns,
                "-ext",
                "SAN=dns:" + sanDns)
            .redirectErrorStream(true)
            .start();
    byte[] output = process.getInputStream().readAllBytes();
    if (process.waitFor() != 0) {
      throw new IllegalStateException(
          "keytool failed: " + new String(output, StandardCharsets.UTF_8));
    }
    KeyStore ks = KeyStore.getInstance("PKCS12");
    try (InputStream in = Files.newInputStream(keystorePath)) {
      ks.load(in, pass);
    }
    KeyManagerFactory kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
    kmf.init(ks, pass);
    TrustManagerFactory tmf =
        TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
    tmf.init(ks);
    SSLContext ctx = SSLContext.getInstance("TLS");
    ctx.init(kmf.getKeyManagers(), tmf.getTrustManagers(), new SecureRandom());
    return ctx;
  }
}

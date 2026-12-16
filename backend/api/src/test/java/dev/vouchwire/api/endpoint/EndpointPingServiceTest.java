package dev.vouchwire.api.endpoint;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.sun.net.httpserver.HttpsConfigurator;
import com.sun.net.httpserver.HttpsServer;
import dev.vouchwire.api.foundation.EndpointUrlPolicy;
import dev.vouchwire.api.foundation.SecretCipher;
import dev.vouchwire.api.foundation.StandardWebhookSigner;
import dev.vouchwire.core.network.BoundedNettyDnsResolver;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

/** Verifies EndpointPingService sends signed pinned HTTPS probes and blocks SSRF/redirects. */
class EndpointPingServiceTest {

  private static String testKey() {
    byte[] bytes = new byte[32];
    new SecureRandom().nextBytes(bytes);
    return Base64.getEncoder().encodeToString(bytes);
  }

  @Test
  @SuppressWarnings("unchecked")
  void signedHttpsProbeSucceedsRejectsRedirectsAndBlocksSsrf(@TempDir Path tempDir)
      throws Exception {
    SSLContext sslContext = buildSelfSignedContext("customer.test", tempDir.resolve("ping.p12"));
    AtomicReference<String> capturedType = new AtomicReference<>();
    AtomicReference<String> capturedSig = new AtomicReference<>();
    AtomicReference<String> capturedBody = new AtomicReference<>();
    AtomicReference<Integer> replyCode = new AtomicReference<>(200);

    HttpsServer server =
        HttpsServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
    server.setHttpsConfigurator(new HttpsConfigurator(sslContext));
    server.createContext(
        "/hook",
        exchange -> {
          capturedType.set(exchange.getRequestHeaders().getFirst("X-Vouchwire-Event-Type"));
          capturedSig.set(exchange.getRequestHeaders().getFirst("webhook-signature"));
          byte[] reqBody = exchange.getRequestBody().readAllBytes();
          capturedBody.set(new String(reqBody, StandardCharsets.UTF_8));
          byte[] reply = "{\"ok\":true}".getBytes(StandardCharsets.UTF_8);
          if (replyCode.get() >= 300 && replyCode.get() < 400) {
            exchange.getResponseHeaders().set("Location", "https://127.0.0.1/internal");
          }
          exchange.sendResponseHeaders(replyCode.get(), reply.length);
          exchange.getResponseBody().write(reply);
          exchange.close();
        });
    server.start();
    try {
      SecretCipher cipher = new SecretCipher(testKey());
      StandardWebhookSigner signer = new StandardWebhookSigner();
      String rawSecret = signer.generateSecret();
      SecretCipher.Sealed sealed = cipher.seal(rawSecret.getBytes(StandardCharsets.UTF_8));

      JdbcTemplate jdbc = mock(JdbcTemplate.class);
      when(jdbc.query(anyString(), any(RowMapper.class), any(), any(), any()))
          .thenAnswer(
              inv -> {
                RowMapper<Object> mapper = inv.getArgument(1);
                java.sql.ResultSet rs = mock(java.sql.ResultSet.class);
                when(rs.getInt("encryption_key_version")).thenReturn(sealed.keyVersion());
                when(rs.getBytes("nonce")).thenReturn(sealed.nonce());
                when(rs.getBytes("ciphertext")).thenReturn(sealed.ciphertext());
                return List.of(mapper.mapRow(rs, 0));
              });

      EndpointUrlPolicy urlPolicy =
          new EndpointUrlPolicy(host -> new InetAddress[] {InetAddress.getByName("93.184.216.34")});
      int port = server.getAddress().getPort();
      try (EndpointPingService ping =
          new EndpointPingService(
              jdbc,
              cipher,
              signer,
              urlPolicy,
              new org.apache.hc.client5.http.DnsResolver() {
                @Override
                public InetAddress[] resolve(String host) {
                  return new InetAddress[] {InetAddress.getLoopbackAddress()};
                }

                @Override
                public String resolveCanonicalHostname(String host) {
                  return host;
                }
              },
              sslContext,
              host -> port)) {

        UUID ws = UUID.randomUUID();
        UUID app = UUID.randomUUID();
        UUID ep = UUID.randomUUID();

        EndpointPingService.PingResult ok = ping.ping(ws, app, ep, "https://customer.test/hook");
        assertThat(ok.errorCategory()).isNull();
        assertThat(ok.reachable()).isTrue();
        assertThat(ok.statusCode()).isEqualTo(200);
        assertThat(capturedType.get()).isEqualTo("vouchwire.endpoint.ping");
        assertThat(capturedSig.get()).startsWith("v1,");
        assertThat(capturedBody.get()).contains("\"type\":\"vouchwire.endpoint.ping\"");

        replyCode.set(302);
        EndpointPingService.PingResult redirect =
            ping.ping(ws, app, ep, "https://customer.test/hook");
        assertThat(redirect.reachable()).isFalse();
        assertThat(redirect.statusCode()).isEqualTo(302);
        assertThat(redirect.errorCategory()).isEqualTo("REDIRECT_REJECTED");
      }

      try (EndpointPingService ssrfPing =
          new EndpointPingService(
              jdbc,
              cipher,
              signer,
              urlPolicy,
              new org.apache.hc.client5.http.DnsResolver() {
                @Override
                public InetAddress[] resolve(String host)
                    throws BoundedNettyDnsResolver.DestinationBlockedException {
                  throw new BoundedNettyDnsResolver.DestinationBlockedException("Blocked");
                }

                @Override
                public String resolveCanonicalHostname(String host) {
                  return host;
                }
              },
              sslContext,
              host -> port)) {
        EndpointPingService.PingResult blocked =
            ssrfPing.ping(
                UUID.randomUUID(),
                UUID.randomUUID(),
                UUID.randomUUID(),
                "https://evil.example/hook");
        assertThat(blocked.reachable()).isFalse();
        assertThat(blocked.statusCode()).isNull();
        assertThat(blocked.errorCategory()).isEqualTo("SSRF_BLOCKED");
      }
    } finally {
      server.stop(0);
    }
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

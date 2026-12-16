package dev.vouchwire.worker.delivery;

import static org.assertj.core.api.Assertions.assertThat;

import dev.vouchwire.core.network.DestinationUrlPolicy;
import dev.vouchwire.core.security.SecretCipher;
import dev.vouchwire.core.security.StandardWebhookSigner;
import dev.vouchwire.worker.DeliveryWorkerApplication;
import dev.vouchwire.worker.delivery.NettyBoundedDnsResolver.DestinationBlockedException;
import dev.vouchwire.worker.delivery.NettyBoundedDnsResolver.DnsTimeoutException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;
import javax.net.ssl.ExtendedSSLSession;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SNIServerName;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLServerSocket;
import javax.net.ssl.SSLServerSocketFactory;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManagerFactory;
import org.apache.hc.client5.http.DnsResolver;
import org.apache.hc.client5.http.SchemePortResolver;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Real end-to-end outbound transport, TLS SNI, IP pinning, non-reuse, bounded stream closing,
 * rotation signing, V8 Content-Type preservation, SSRF SECURITY disable, and fenced HTTP 410
 * concurrency integration tests.
 */
@SpringBootTest(
    classes = {
      DeliveryWorkerApplication.class,
      OutboundHttpDeliveryTransportIT.TransportTestHarness.class
    },
    properties = {
      "vouchwire.delivery.worker.enabled=false",
      "vouchwire.delivery.retry.base-delay=5s",
      "vouchwire.delivery.retry.cap=1m",
      "vouchwire.delivery.lease.duration=20s",
      "vouchwire.delivery.http.dns-timeout=1s",
      "vouchwire.delivery.http.connect-timeout=1500ms",
      "vouchwire.delivery.http.response-timeout=2s",
      "vouchwire.delivery.http.attempt-timeout=2500ms",
      "vouchwire.delivery.worker.concurrency=2",
      "vouchwire.delivery.worker.poll-interval=30ms",
      "vouchwire.delivery.worker.reap-interval=100ms",
      "vouchwire.delivery.worker.shutdown-timeout=600ms"
    })
@Testcontainers
class OutboundHttpDeliveryTransportIT {

  private static final String TEST_ENCRYPTION_KEY =
      Base64.getEncoder()
          .encodeToString("0123456789abcdef0123456789abcdef".getBytes(StandardCharsets.UTF_8));
  private static final char[] STORE_PASS = "test-store-pass".toCharArray();

  @Container
  private static final PostgreSQLContainer<?> POSTGRES =
      new PostgreSQLContainer<>("postgres:17-alpine");

  @TempDir static Path tempDir;

  private static SSLContext customerSslContext;
  private static SSLContext wrongSanSslContext;
  private static TlsReceiver primaryReceiver;
  private static TlsReceiver wrongSanReceiver;
  private static TlsReceiver canaryReceiver;

  @FunctionalInterface
  interface DnsFn {
    InetAddress[] resolve(String host) throws UnknownHostException;
  }

  private static final AtomicReference<DnsFn> DNS_BEHAVIOR = new AtomicReference<>();
  private static final AtomicInteger ACTIVE_PORT = new AtomicInteger();

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) {
    registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
    registry.add("spring.datasource.username", POSTGRES::getUsername);
    registry.add("spring.datasource.password", POSTGRES::getPassword);
    registry.add("vouchwire.b0.secrets.encryption-key", () -> TEST_ENCRYPTION_KEY);
  }

  @BeforeAll
  static void startTlsServers() throws Exception {
    customerSslContext = buildSelfSignedContext("customer.test", tempDir.resolve("customer.p12"));
    wrongSanSslContext = buildSelfSignedContext("wrong-host.test", tempDir.resolve("wrong.p12"));
    primaryReceiver = TlsReceiver.start(customerSslContext);
    wrongSanReceiver = TlsReceiver.start(wrongSanSslContext);
    canaryReceiver = TlsReceiver.start(customerSslContext);
    ACTIVE_PORT.set(primaryReceiver.port());
  }

  @AfterAll
  static void stopTlsServers() {
    if (primaryReceiver != null) {
      primaryReceiver.close();
    }
    if (wrongSanReceiver != null) {
      wrongSanReceiver.close();
    }
    if (canaryReceiver != null) {
      canaryReceiver.close();
    }
  }

  @TestConfiguration(proxyBeanMethods = false)
  static class TransportTestHarness {

    @Bean
    @Primary
    DnsResolver testPinnedDnsResolver() {
      return new DnsResolver() {
        @Override
        public InetAddress[] resolve(String host) throws UnknownHostException {
          return DNS_BEHAVIOR.get().resolve(host);
        }

        @Override
        public String resolveCanonicalHostname(String host) {
          return host;
        }
      };
    }

    @Bean(destroyMethod = "close")
    @Primary
    OutboundHttpDeliveryExecutor testOutboundExecutor(
        JdbcTemplate jdbc,
        SecretCipher cipher,
        StandardWebhookSigner signer,
        DestinationUrlPolicy urlPolicy,
        DeliveryHttpProperties httpProperties,
        DnsResolver dnsResolver,
        DeliveryWorkerProperties workerProperties) {
      SchemePortResolver testPorts = host -> ACTIVE_PORT.get();
      return new OutboundHttpDeliveryExecutor(
          jdbc,
          cipher,
          signer,
          urlPolicy,
          httpProperties,
          dnsResolver,
          customerSslContext,
          testPorts,
          workerProperties.concurrency());
    }
  }

  @Autowired private JdbcTemplate jdbc;
  @Autowired private PlatformTransactionManager txManager;
  @Autowired private DeliveryClaimService claimService;
  @Autowired private DeliveryFinaliser finaliser;
  @Autowired private DeliveryReaper reaper;
  @Autowired private OutboundHttpDeliveryExecutor executor;
  @Autowired private SecretCipher secretCipher;
  @Autowired private StandardWebhookSigner signer;

  private final AtomicInteger seq = new AtomicInteger(0);

  @BeforeEach
  void reset() {
    ACTIVE_PORT.set(primaryReceiver.port());
    DNS_BEHAVIOR.set(host -> new InetAddress[] {InetAddress.getLoopbackAddress()});
    primaryReceiver.reset();
    wrongSanReceiver.reset();
    canaryReceiver.reset();
    jdbc.execute(
        """
        TRUNCATE nexora.delivery_attempt, nexora.delivery, nexora.event_idempotency,
                 nexora.event, nexora.endpoint, nexora.subscription, nexora.endpoint_secret,
                 nexora.api_key, nexora.audit_event, nexora.workspace_member,
                 nexora.user_session, nexora.application, nexora.workspace,
                 nexora.user_account CASCADE
        """);
  }

  @Test
  void deliversSignedPayloadWithRotationSecretsContentTypeSniAndPinnedIp() throws Exception {
    String active1 = signer.generateSecret();
    String active2 = signer.generateSecret();
    String retired = signer.generateSecret();
    byte[] payload = "custom-plain-payload".getBytes(StandardCharsets.UTF_8);

    SeededDelivery seeded =
        seed(
            "https://customer.test/webhook",
            "text/plain;charset=utf-8",
            "plain.event",
            payload,
            List.of(
                new SecretSpec(active1, false),
                new SecretSpec(active2, false),
                new SecretSpec(retired, true)));

    primaryReceiver.setHandler(req -> HttpReply.simple(200, "ignored-body"));

    ClaimedDelivery claim = claimService.claim(seeded.deliveryId()).orElseThrow();
    DeliveryResult result = executor.execute(claim);
    assertThat(result.success()).isTrue();
    assertThat(result.statusCode()).isEqualTo(200);
    assertThat(finaliser.finalise(claim, result)).isEqualTo(DeliveryFinaliser.Result.APPLIED);

    CapturedRequest captured = primaryReceiver.capturedRequests().get(0);
    assertThat(captured.connectedLocalIp()).isEqualTo("127.0.0.1");
    assertThat(captured.sniHost()).isEqualTo("customer.test");
    assertThat(captured.headers().get("host")).startsWith("customer.test");
    assertThat(captured.headers().get("content-type")).isEqualTo("text/plain; charset=utf-8");
    assertThat(captured.headers().get("x-vouchwire-event-type")).isEqualTo("plain.event");
    assertThat(captured.body()).isEqualTo(payload);

    String webhookId = captured.headers().get("webhook-id");
    long timestamp = Long.parseLong(captured.headers().get("webhook-timestamp"));
    String sigHeader = captured.headers().get("webhook-signature");
    assertThat(webhookId).isEqualTo("msg_" + seeded.deliveryId());

    String sig1 =
        signer.sign(signer.decodeSecret(active1), payload, webhookId, timestamp).headerValue();
    String sig2 =
        signer.sign(signer.decodeSecret(active2), payload, webhookId, timestamp).headerValue();
    String sigRetired =
        signer.sign(signer.decodeSecret(retired), payload, webhookId, timestamp).headerValue();
    assertThat(sigHeader).isEqualTo(sig1 + " " + sig2);
    assertThat(sigHeader).doesNotContain(sigRetired);
    assertThat(statusOf(seeded.deliveryId())).isEqualTo("SUCCEEDED");
  }

  @Test
  void doesNotFollowRedirectsAndDoesNotReuseKeepAliveConnectionsAcrossAttempts() throws Exception {
    primaryReceiver.setHandler(
        req -> {
          if (req.path().equals("/redirect")) {
            return new HttpReply(
                302,
                Map.of(
                    "Location",
                    "https://canary.test:" + canaryReceiver.port() + "/steal",
                    "Connection",
                    "keep-alive"),
                "redirect",
                false,
                0);
          }
          return new HttpReply(200, Map.of("Connection", "keep-alive"), "ok", false, 0);
        });

    String secret = signer.generateSecret();
    SeededDelivery redirectSeed =
        seed(
            "https://customer.test/redirect",
            "application/json",
            "evt.redir",
            "{\"r\":1}".getBytes(StandardCharsets.UTF_8),
            List.of(new SecretSpec(secret, false)));
    ClaimedDelivery c1 = claimService.claim(redirectSeed.deliveryId()).orElseThrow();
    DeliveryResult r1 = executor.execute(c1);
    assertThat(r1.success()).isFalse();
    assertThat(r1.retryable()).isTrue();
    assertThat(r1.statusCode()).isEqualTo(302);
    assertThat(r1.errorCategory()).isEqualTo("HTTP_3XX_REDIRECT");
    assertThat(canaryReceiver.acceptCount()).isZero();
    finaliser.finalise(c1, r1);
    assertThat(statusOf(redirectSeed.deliveryId())).isEqualTo("PENDING");

    // Second request to customer.test must open a fresh TCP socket (acceptCount becomes 2).
    SeededDelivery okSeed =
        seed(
            "https://customer.test/ok",
            "application/json",
            "evt.ok",
            "{\"r\":2}".getBytes(StandardCharsets.UTF_8),
            List.of(new SecretSpec(secret, false)));
    ClaimedDelivery c2 = claimService.claim(okSeed.deliveryId()).orElseThrow();
    DeliveryResult r2 = executor.execute(c2);
    assertThat(r2.success()).isTrue();
    assertThat(primaryReceiver.acceptCount()).isEqualTo(2);
  }

  @Test
  void closesOversizedStreamingResponseWithoutBufferingAndRejectsUntrustedTlsCert()
      throws Exception {
    String secret = signer.generateSecret();
    primaryReceiver.setHandler(req -> new HttpReply(200, Map.of(), null, true, 0));

    SeededDelivery largeBodySeed =
        seed(
            "https://customer.test/huge",
            "application/json",
            "evt.huge",
            "{\"big\":true}".getBytes(StandardCharsets.UTF_8),
            List.of(new SecretSpec(secret, false)));
    ClaimedDelivery c1 = claimService.claim(largeBodySeed.deliveryId()).orElseThrow();
    DeliveryResult r1 = executor.execute(c1);
    assertThat(r1.success()).isTrue();
    assertThat(r1.statusCode()).isEqualTo(200);
    // Server streaming 10 MiB observed early client close before finishing stream.
    assertThat(primaryReceiver.awaitStreamClosed(2, TimeUnit.SECONDS)).isTrue();
    assertThat(primaryReceiver.lastBytesWritten()).isLessThan(10 * 1024 * 1024L);

    // Wrong SAN certificate triggers TLS_ERROR retryable failure.
    ACTIVE_PORT.set(wrongSanReceiver.port());
    SeededDelivery tlsSeed =
        seed(
            "https://customer.test/tls",
            "application/json",
            "evt.tls",
            "{\"tls\":1}".getBytes(StandardCharsets.UTF_8),
            List.of(new SecretSpec(secret, false)));
    ClaimedDelivery c2 = claimService.claim(tlsSeed.deliveryId()).orElseThrow();
    DeliveryResult r2 = executor.execute(c2);
    assertThat(r2.success()).isFalse();
    assertThat(r2.retryable()).isTrue();
    assertThat(r2.errorCategory()).isEqualTo("TLS_ERROR");
  }

  @Test
  void attemptTimeoutAndShutdownCancellationImmediatelyCloseActiveSocket() throws Exception {
    CountDownLatch serverSawClose = new CountDownLatch(1);
    primaryReceiver.setHandler(req -> HttpReply.slowTrickleHeaders(serverSawClose));

    String secret = signer.generateSecret();
    SeededDelivery timeoutSeed =
        seed(
            "https://customer.test/hang",
            "application/json",
            "evt.hang",
            "{\"h\":1}".getBytes(StandardCharsets.UTF_8),
            List.of(new SecretSpec(secret, false)));
    ClaimedDelivery c1 = claimService.claim(timeoutSeed.deliveryId()).orElseThrow();
    DeliveryResult r1 = executor.execute(c1);
    assertThat(r1.success()).isFalse();
    assertThat(r1.retryable()).isTrue();
    assertThat(r1.errorCategory()).isEqualTo("ATTEMPT_TIMEOUT");
    assertThat(serverSawClose.await(2, TimeUnit.SECONDS)).isTrue();

    // Shutdown cancellation via DeliveryWorkerCoordinator.stop() aborts blocked HTTPS I/O promptly.
    CountDownLatch coordinatorReading = new CountDownLatch(1);
    CountDownLatch shutdownEof = new CountDownLatch(1);
    primaryReceiver.setHandler(
        req -> {
          coordinatorReading.countDown();
          return new HttpReply(200, Map.of(), null, false, 15_000, shutdownEof);
        });
    SeededDelivery stopSeed =
        seed(
            "https://customer.test/stop",
            "application/json",
            "evt.stop",
            "{\"s\":1}".getBytes(StandardCharsets.UTF_8),
            List.of(new SecretSpec(secret, false)));

    DeliveryWorkerProperties props =
        new DeliveryWorkerProperties(
            true, 1, Duration.ofMillis(30), Duration.ofMillis(100), 10, Duration.ofMillis(400));
    DeliveryWorkerCoordinator coord =
        new DeliveryWorkerCoordinator(claimService, executor, finaliser, reaper, props);
    coord.start();
    try {
      assertThat(coordinatorReading.await(3, TimeUnit.SECONDS)).isTrue();
      long stopStart = System.nanoTime();
      coord.stop();
      assertThat(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - stopStart)).isLessThan(2_000L);
      assertThat(shutdownEof.await(2, TimeUnit.SECONDS)).isTrue();
      assertThat(statusOf(stopSeed.deliveryId())).isEqualTo("IN_FLIGHT");
    } finally {
      coord.stop();
    }
  }

  @Test
  void ssrfViolationDisablesEndpointSecurityWhileDnsTimeoutRetriesNormally() throws Exception {
    String secret = signer.generateSecret();
    DNS_BEHAVIOR.set(
        host -> {
          throw new DestinationBlockedException("Blocked test IP");
        });
    SeededDelivery ssrfSeed =
        seed(
            "https://customer.test/rebind",
            "application/json",
            "evt.ssrf",
            "{\"ssrf\":1}".getBytes(StandardCharsets.UTF_8),
            List.of(new SecretSpec(secret, false)));
    ClaimedDelivery c1 = claimService.claim(ssrfSeed.deliveryId()).orElseThrow();
    DeliveryResult r1 = executor.execute(c1);
    assertThat(primaryReceiver.acceptCount()).isZero();
    assertThat(r1.retryable()).isFalse();
    assertThat(r1.endpointDisableReason()).isEqualTo("SECURITY");
    assertThat(finaliser.finalise(c1, r1)).isEqualTo(DeliveryFinaliser.Result.APPLIED);

    assertThat(statusOf(ssrfSeed.deliveryId())).isEqualTo("FAILED");
    assertThat(terminalReasonOf(ssrfSeed.deliveryId())).isEqualTo("SSRF_BLOCKED");
    Map<String, Object> ep = endpointRow(ssrfSeed.endpointId());
    assertThat(ep.get("status")).isEqualTo("DISABLED");
    assertThat(ep.get("disabled_reason")).isEqualTo("SECURITY");
    assertThat(systemAuditCount(ssrfSeed.endpointId())).isEqualTo(1);

    // Ordinary DNS timeout does NOT disable endpoint and remains PENDING retry.
    DNS_BEHAVIOR.set(
        host -> {
          throw new DnsTimeoutException("Simulated timeout");
        });
    SeededDelivery dnsTimeoutSeed =
        seed(
            "https://customer.test/dnstimeout",
            "application/json",
            "evt.dnsto",
            "{\"to\":1}".getBytes(StandardCharsets.UTF_8),
            List.of(new SecretSpec(secret, false)));
    ClaimedDelivery c2 = claimService.claim(dnsTimeoutSeed.deliveryId()).orElseThrow();
    DeliveryResult r2 = executor.execute(c2);
    assertThat(r2.retryable()).isTrue();
    assertThat(r2.endpointDisableReason()).isNull();
    assertThat(finaliser.finalise(c2, r2)).isEqualTo(DeliveryFinaliser.Result.APPLIED);
    assertThat(statusOf(dnsTimeoutSeed.deliveryId())).isEqualTo("PENDING");
    assertThat(endpointRow(dnsTimeoutSeed.endpointId()).get("status")).isEqualTo("ACTIVE");
  }

  @Test
  void fencedHttp410RaceIsDeadlockFreeAndStale410NeverDisablesReactivatedEndpoint()
      throws Exception {
    primaryReceiver.setHandler(req -> HttpReply.simple(410, "gone"));
    String secret = signer.generateSecret();
    SeededDelivery first =
        seed(
            "https://customer.test/gone",
            "application/json",
            "evt.gone1",
            "{\"g\":1}".getBytes(StandardCharsets.UTF_8),
            List.of(new SecretSpec(secret, false)));
    // Add second event + delivery targeting the exact same endpoint.
    UUID event2 = seedEvent(first.workspaceId(), first.applicationId(), "evt.gone2", false);
    UUID delivery2 =
        seedDeliveryRow(first.workspaceId(), first.applicationId(), event2, first.endpointId(), 8);

    ClaimedDelivery c1 = claimService.claim(first.deliveryId()).orElseThrow();
    ClaimedDelivery c2 = claimService.claim(delivery2).orElseThrow();

    ExecutorService pool = Executors.newFixedThreadPool(2);
    CountDownLatch start = new CountDownLatch(1);
    try {
      Future<DeliveryFinaliser.Result> f1 =
          pool.submit(
              () -> {
                start.await();
                return finaliser.finalise(c1, executor.execute(c1));
              });
      Future<DeliveryFinaliser.Result> f2 =
          pool.submit(
              () -> {
                start.await();
                return finaliser.finalise(c2, executor.execute(c2));
              });
      start.countDown();
      assertThat(f1.get(10, TimeUnit.SECONDS)).isEqualTo(DeliveryFinaliser.Result.APPLIED);
      assertThat(f2.get(10, TimeUnit.SECONDS)).isEqualTo(DeliveryFinaliser.Result.APPLIED);
    } finally {
      pool.shutdownNow();
    }

    assertThat(endpointRow(first.endpointId()).get("status")).isEqualTo("DISABLED");
    assertThat(endpointRow(first.endpointId()).get("disabled_reason")).isEqualTo("HTTP_410");
    assertThat(systemAuditCount(first.endpointId())).isEqualTo(1);
    assertThat(statusOf(first.deliveryId())).isEqualTo("FAILED");
    assertThat(statusOf(delivery2)).isEqualTo("FAILED");
    assertThat(List.of(terminalReasonOf(first.deliveryId()), terminalReasonOf(delivery2)))
        .containsExactlyInAnyOrder("ENDPOINT_DISABLED_HTTP_410", "ENDPOINT_INACTIVE");

    // Stale 410 arriving after lease expiration & reactivation must record LATE_SEND and NOT
    // disable.
    SeededDelivery staleSeed =
        seed(
            "https://customer.test/stale410",
            "application/json",
            "evt.stale",
            "{\"s\":1}".getBytes(StandardCharsets.UTF_8),
            List.of(new SecretSpec(secret, false)));
    ClaimedDelivery staleClaim = claimService.claim(staleSeed.deliveryId()).orElseThrow();
    DeliveryResult http410 = executor.execute(staleClaim);
    jdbc.update(
        "UPDATE nexora.delivery SET lease_expires_at = now() - interval '5 seconds' WHERE id = ?",
        staleSeed.deliveryId());
    assertThat(reaper.reapExpiredLeases(10)).isEqualTo(1);

    // Finalise stale 410 result -> must return LATE_SEND and keep endpoint ACTIVE.
    assertThat(finaliser.finalise(staleClaim, http410))
        .isEqualTo(DeliveryFinaliser.Result.LATE_SEND);
    assertThat(endpointRow(staleSeed.endpointId()).get("status")).isEqualTo("ACTIVE");
    assertThat(systemAuditCount(staleSeed.endpointId())).isZero();

    // Purged payload short-circuits cleanly without network call.
    UUID purgedEvent =
        seedEvent(staleSeed.workspaceId(), staleSeed.applicationId(), "evt.purged", true);
    UUID purgedDelivery =
        seedDeliveryRow(
            staleSeed.workspaceId(),
            staleSeed.applicationId(),
            purgedEvent,
            staleSeed.endpointId(),
            8);
    ClaimedDelivery purgedClaim = claimService.claim(purgedDelivery).orElseThrow();
    int beforeAccepts = primaryReceiver.acceptCount();
    DeliveryResult purgedResult = executor.execute(purgedClaim);
    assertThat(primaryReceiver.acceptCount()).isEqualTo(beforeAccepts);
    assertThat(purgedResult.retryable()).isFalse();
    assertThat(finaliser.finalise(purgedClaim, purgedResult))
        .isEqualTo(DeliveryFinaliser.Result.APPLIED);
    assertThat(terminalReasonOf(purgedDelivery)).isEqualTo("PAYLOAD_PURGED");
  }

  @Test
  void retriesHttp429And503WhileKeepingEndpointActive() throws Exception {
    String secret = signer.generateSecret();
    AtomicInteger nextStatus = new AtomicInteger(429);
    primaryReceiver.setHandler(req -> HttpReply.simple(nextStatus.get(), "retryable"));

    SeededDelivery d429 =
        seed(
            "https://customer.test/rate-limited",
            "application/json",
            "evt.429",
            "{\"retry\":429}".getBytes(StandardCharsets.UTF_8),
            List.of(new SecretSpec(secret, false)));
    ClaimedDelivery c429 = claimService.claim(d429.deliveryId()).orElseThrow();
    DeliveryResult r429 = executor.execute(c429);
    assertThat(r429.success()).isFalse();
    assertThat(r429.retryable()).isTrue();
    assertThat(r429.statusCode()).isEqualTo(429);
    assertThat(r429.errorCategory()).isEqualTo("HTTP_429");
    assertThat(r429.endpointDisableReason()).isNull();
    assertThat(finaliser.finalise(c429, r429)).isEqualTo(DeliveryFinaliser.Result.APPLIED);

    Map<String, Object> row429 =
        jdbc.queryForMap(
            "SELECT status, attempt_count, last_status_code, last_error_category, terminal_reason,"
                + " next_attempt_at FROM nexora.delivery WHERE id = ?",
            d429.deliveryId());
    assertThat(row429.get("status")).isEqualTo("PENDING");
    assertThat(row429.get("attempt_count")).isEqualTo(1);
    assertThat(row429.get("last_status_code")).isEqualTo(429);
    assertThat(row429.get("last_error_category")).isEqualTo("HTTP_429");
    assertThat(row429.get("terminal_reason")).isNull();
    assertThat(row429.get("next_attempt_at")).isNotNull();
    assertThat(endpointRow(d429.endpointId()).get("status")).isEqualTo("ACTIVE");
    assertThat(endpointRow(d429.endpointId()).get("disabled_reason")).isNull();
    assertThat(systemAuditCount(d429.endpointId())).isZero();

    nextStatus.set(503);
    UUID event503 = seedEvent(d429.workspaceId(), d429.applicationId(), "evt.503", false);
    UUID d503 =
        seedDeliveryRow(d429.workspaceId(), d429.applicationId(), event503, d429.endpointId(), 8);
    ClaimedDelivery c503 = claimService.claim(d503).orElseThrow();
    DeliveryResult r503 = executor.execute(c503);
    assertThat(r503.success()).isFalse();
    assertThat(r503.retryable()).isTrue();
    assertThat(r503.statusCode()).isEqualTo(503);
    assertThat(r503.errorCategory()).isEqualTo("HTTP_503");
    assertThat(r503.endpointDisableReason()).isNull();
    assertThat(finaliser.finalise(c503, r503)).isEqualTo(DeliveryFinaliser.Result.APPLIED);

    Map<String, Object> row503 =
        jdbc.queryForMap(
            "SELECT status, attempt_count, last_status_code, last_error_category, terminal_reason,"
                + " next_attempt_at FROM nexora.delivery WHERE id = ?",
            d503);
    assertThat(row503.get("status")).isEqualTo("PENDING");
    assertThat(row503.get("attempt_count")).isEqualTo(1);
    assertThat(row503.get("last_status_code")).isEqualTo(503);
    assertThat(row503.get("last_error_category")).isEqualTo("HTTP_503");
    assertThat(row503.get("terminal_reason")).isNull();
    assertThat(row503.get("next_attempt_at")).isNotNull();
    assertThat(endpointRow(d429.endpointId()).get("status")).isEqualTo("ACTIVE");
    assertThat(endpointRow(d429.endpointId()).get("disabled_reason")).isNull();
    assertThat(systemAuditCount(d429.endpointId())).isZero();
  }

  @Test
  void rotatesAndRetiresSecretsWithDistinctKeyVersionsAndLegacyRows() throws Exception {
    primaryReceiver.setHandler(req -> HttpReply.simple(200, "ok"));

    String s1 = signer.generateSecret();
    String s2 = signer.generateSecret();
    String s3 = signer.generateSecret();
    String s4 = signer.generateSecret();
    String legacySecret = signer.generateSecret();
    byte[] payload = "{\"event\":\"secret.lifecycle\"}".getBytes(StandardCharsets.UTF_8);

    // Stage 1: Initial secret (key_version=1, encryption_key_version=1).
    SeededDelivery initial =
        seed(
            "https://customer.test/webhook",
            "application/json",
            "secret.stage1",
            payload,
            List.of(new SecretSpec(s1, false)));
    UUID ownerId =
        jdbc.queryForObject(
            "SELECT created_by FROM nexora.endpoint WHERE id = ?",
            UUID.class,
            initial.endpointId());
    UUID s1Id =
        jdbc.queryForObject(
            "SELECT id FROM nexora.endpoint_secret WHERE endpoint_id = ? AND key_version = 1",
            UUID.class,
            initial.endpointId());

    ClaimedDelivery c1 = claimService.claim(initial.deliveryId()).orElseThrow();
    DeliveryResult r1 = executor.execute(c1);
    assertThat(r1.success()).isTrue();
    assertThat(finaliser.finalise(c1, r1)).isEqualTo(DeliveryFinaliser.Result.APPLIED);

    CapturedRequest req1 = primaryReceiver.capturedRequests().get(0);
    String sig1a =
        signer
            .sign(
                signer.decodeSecret(s1),
                payload,
                req1.headers().get("webhook-id"),
                Long.parseLong(req1.headers().get("webhook-timestamp")))
            .headerValue();
    assertThat(req1.headers().get("webhook-signature")).isEqualTo(sig1a);

    // Stage 2: Rotate to key_version=2 (still encrypted with SecretCipher key version 1).
    Instant t2 = Instant.now().minusSeconds(30);
    SecretCipher.Sealed sealed2 = secretCipher.seal(s2.getBytes(StandardCharsets.UTF_8));
    jdbc.update(
        "INSERT INTO nexora.endpoint_secret"
            + " (workspace_id, application_id, endpoint_id, key_version, encryption_key_version, nonce, ciphertext, created_by, created_at)"
            + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        initial.workspaceId(),
        initial.applicationId(),
        initial.endpointId(),
        2,
        sealed2.keyVersion(),
        sealed2.nonce(),
        sealed2.ciphertext(),
        ownerId,
        Timestamp.from(t2));

    UUID ev2 = seedEvent(initial.workspaceId(), initial.applicationId(), "secret.stage2", false);
    UUID del2 =
        seedDeliveryRow(
            initial.workspaceId(), initial.applicationId(), ev2, initial.endpointId(), 8);
    ClaimedDelivery c2 = claimService.claim(del2).orElseThrow();
    DeliveryResult r2 = executor.execute(c2);
    assertThat(r2.success()).isTrue();
    assertThat(finaliser.finalise(c2, r2)).isEqualTo(DeliveryFinaliser.Result.APPLIED);

    CapturedRequest req2 = primaryReceiver.capturedRequests().get(1);
    long ts2 = Long.parseLong(req2.headers().get("webhook-timestamp"));
    String msg2 = req2.headers().get("webhook-id");
    String sig1b = signer.sign(signer.decodeSecret(s1), req2.body(), msg2, ts2).headerValue();
    String sig2a = signer.sign(signer.decodeSecret(s2), req2.body(), msg2, ts2).headerValue();
    assertThat(req2.headers().get("webhook-signature")).isEqualTo(sig1b + " " + sig2a);

    // Stage 3: Retire s1 -> only s2 signs.
    jdbc.update(
        "UPDATE nexora.endpoint_secret SET retired_at = ? WHERE id = ?",
        Timestamp.from(Instant.now().minusSeconds(20)),
        s1Id);

    UUID ev3 = seedEvent(initial.workspaceId(), initial.applicationId(), "secret.stage3", false);
    UUID del3 =
        seedDeliveryRow(
            initial.workspaceId(), initial.applicationId(), ev3, initial.endpointId(), 8);
    ClaimedDelivery c3 = claimService.claim(del3).orElseThrow();
    DeliveryResult r3 = executor.execute(c3);
    assertThat(r3.success()).isTrue();
    assertThat(finaliser.finalise(c3, r3)).isEqualTo(DeliveryFinaliser.Result.APPLIED);

    CapturedRequest req3 = primaryReceiver.capturedRequests().get(2);
    long ts3 = Long.parseLong(req3.headers().get("webhook-timestamp"));
    String msg3 = req3.headers().get("webhook-id");
    String sig2b = signer.sign(signer.decodeSecret(s2), req3.body(), msg3, ts3).headerValue();
    String sig1Retired = signer.sign(signer.decodeSecret(s1), req3.body(), msg3, ts3).headerValue();
    assertThat(req3.headers().get("webhook-signature")).isEqualTo(sig2b);
    assertThat(req3.headers().get("webhook-signature")).doesNotContain(sig1Retired);

    // Stage 4: Rotate repeatedly to key_version=3 and key_version=4 (retiring s2), both
    // encryption_key_version=1.
    UUID s2Id =
        jdbc.queryForObject(
            "SELECT id FROM nexora.endpoint_secret WHERE endpoint_id = ? AND key_version = 2",
            UUID.class,
            initial.endpointId());
    jdbc.update(
        "UPDATE nexora.endpoint_secret SET retired_at = ? WHERE id = ?",
        Timestamp.from(Instant.now().minusSeconds(15)),
        s2Id);

    SecretCipher.Sealed sealed3 = secretCipher.seal(s3.getBytes(StandardCharsets.UTF_8));
    jdbc.update(
        "INSERT INTO nexora.endpoint_secret"
            + " (workspace_id, application_id, endpoint_id, key_version, encryption_key_version, nonce, ciphertext, created_by, created_at)"
            + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        initial.workspaceId(),
        initial.applicationId(),
        initial.endpointId(),
        3,
        sealed3.keyVersion(),
        sealed3.nonce(),
        sealed3.ciphertext(),
        ownerId,
        Timestamp.from(Instant.now().minusSeconds(10)));

    SecretCipher.Sealed sealed4 = secretCipher.seal(s4.getBytes(StandardCharsets.UTF_8));
    jdbc.update(
        "INSERT INTO nexora.endpoint_secret"
            + " (workspace_id, application_id, endpoint_id, key_version, encryption_key_version, nonce, ciphertext, created_by, created_at)"
            + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        initial.workspaceId(),
        initial.applicationId(),
        initial.endpointId(),
        4,
        sealed4.keyVersion(),
        sealed4.nonce(),
        sealed4.ciphertext(),
        ownerId,
        Timestamp.from(Instant.now().minusSeconds(5)));

    UUID ev4 = seedEvent(initial.workspaceId(), initial.applicationId(), "secret.stage4", false);
    UUID del4 =
        seedDeliveryRow(
            initial.workspaceId(), initial.applicationId(), ev4, initial.endpointId(), 8);
    ClaimedDelivery c4 = claimService.claim(del4).orElseThrow();
    DeliveryResult r4 = executor.execute(c4);
    assertThat(r4.success()).isTrue();
    assertThat(finaliser.finalise(c4, r4)).isEqualTo(DeliveryFinaliser.Result.APPLIED);

    CapturedRequest req4 = primaryReceiver.capturedRequests().get(3);
    long ts4 = Long.parseLong(req4.headers().get("webhook-timestamp"));
    String msg4 = req4.headers().get("webhook-id");
    String sig3 = signer.sign(signer.decodeSecret(s3), req4.body(), msg4, ts4).headerValue();
    String sig4 = signer.sign(signer.decodeSecret(s4), req4.body(), msg4, ts4).headerValue();
    assertThat(req4.headers().get("webhook-signature")).isEqualTo(sig3 + " " + sig4);

    // Stage 5: Historical pre-V12 row (key_version=8, encryption_key_version omitted -> DEFAULT 1)
    // remains readable.
    jdbc.update(
        "UPDATE nexora.endpoint_secret SET retired_at = ? WHERE endpoint_id = ? AND retired_at IS NULL",
        Timestamp.from(Instant.now().minusSeconds(2)),
        initial.endpointId());
    SecretCipher.Sealed sealedLegacy =
        secretCipher.seal(legacySecret.getBytes(StandardCharsets.UTF_8));
    jdbc.update(
        "INSERT INTO nexora.endpoint_secret"
            + " (workspace_id, application_id, endpoint_id, key_version, nonce, ciphertext, created_by, created_at)"
            + " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        initial.workspaceId(),
        initial.applicationId(),
        initial.endpointId(),
        8,
        sealedLegacy.nonce(),
        sealedLegacy.ciphertext(),
        ownerId,
        Timestamp.from(Instant.now().minusSeconds(1)));

    UUID ev5 = seedEvent(initial.workspaceId(), initial.applicationId(), "secret.legacy", false);
    UUID del5 =
        seedDeliveryRow(
            initial.workspaceId(), initial.applicationId(), ev5, initial.endpointId(), 8);
    ClaimedDelivery c5 = claimService.claim(del5).orElseThrow();
    DeliveryResult r5 = executor.execute(c5);
    assertThat(r5.success()).isTrue();
    assertThat(finaliser.finalise(c5, r5)).isEqualTo(DeliveryFinaliser.Result.APPLIED);

    CapturedRequest req5 = primaryReceiver.capturedRequests().get(4);
    String sigLegacy =
        signer
            .sign(
                signer.decodeSecret(legacySecret),
                req5.body(),
                req5.headers().get("webhook-id"),
                Long.parseLong(req5.headers().get("webhook-timestamp")))
            .headerValue();
    assertThat(req5.headers().get("webhook-signature")).isEqualTo(sigLegacy);
  }

  private record SecretSpec(String plaintext, boolean retired) {}

  private record SeededDelivery(
      UUID workspaceId, UUID applicationId, UUID endpointId, UUID deliveryId) {}

  private SeededDelivery seed(
      String url, String contentType, String eventType, byte[] payload, List<SecretSpec> secrets) {
    int n = seq.incrementAndGet();
    UUID userId = UUID.randomUUID();
    jdbc.update(
        "INSERT INTO nexora.user_account (id, username, display_name, password_hash) VALUES (?, ?, ?, ?)",
        userId,
        "trworker" + n,
        "Transport " + n,
        "hash");
    UUID workspaceId = UUID.randomUUID();
    jdbc.update(
        "INSERT INTO nexora.workspace (id, name, slug, created_by) VALUES (?, ?, ?, ?)",
        workspaceId,
        "TR WS " + n,
        "tr-ws-" + n,
        userId);
    jdbc.update(
        "INSERT INTO nexora.workspace_member (workspace_id, user_id, role) VALUES (?, ?, 'OWNER')",
        workspaceId,
        userId);
    UUID appId = UUID.randomUUID();
    jdbc.update(
        "INSERT INTO nexora.application (id, workspace_id, name, slug) VALUES (?, ?, ?, ?)",
        appId,
        workspaceId,
        "TR App " + n,
        "tr-app-" + n);
    UUID endpointId = UUID.randomUUID();
    jdbc.update(
        "INSERT INTO nexora.endpoint (id, workspace_id, application_id, name, url, status, created_by)"
            + " VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?)",
        endpointId,
        workspaceId,
        appId,
        "TR EP " + n,
        url,
        userId);
    for (int i = 0; i < secrets.size(); i++) {
      SecretSpec spec = secrets.get(i);
      SecretCipher.Sealed sealed =
          secretCipher.seal(spec.plaintext().getBytes(StandardCharsets.UTF_8));
      jdbc.update(
          "INSERT INTO nexora.endpoint_secret"
              + " (workspace_id, application_id, endpoint_id, key_version, nonce, ciphertext, created_by, created_at, retired_at)"
              + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
          workspaceId,
          appId,
          endpointId,
          sealed.keyVersion(),
          sealed.nonce(),
          sealed.ciphertext(),
          userId,
          Timestamp.from(Instant.now().minusSeconds(60)),
          spec.retired() ? Timestamp.from(Instant.now()) : null);
    }
    UUID eventId = UUID.randomUUID();
    Instant receivedAt = Instant.now().minus(Duration.ofMinutes(1));
    jdbc.update(
        "INSERT INTO nexora.event"
            + " (id, workspace_id, application_id, event_type, content_type, received_at,"
            + " retry_horizon_at, payload_size_bytes, payload_sha256, payload)"
            + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        eventId,
        workspaceId,
        appId,
        eventType,
        contentType,
        Timestamp.from(receivedAt),
        Timestamp.from(receivedAt.plus(Duration.ofHours(24))),
        payload.length,
        "0".repeat(64),
        payload);
    UUID deliveryId = seedDeliveryRow(workspaceId, appId, eventId, endpointId, 8);
    return new SeededDelivery(workspaceId, appId, endpointId, deliveryId);
  }

  private UUID seedEvent(UUID workspaceId, UUID appId, String eventType, boolean purged) {
    UUID eventId = UUID.randomUUID();
    Instant receivedAt = Instant.now().minus(Duration.ofMinutes(1));
    jdbc.update(
        "INSERT INTO nexora.event"
            + " (id, workspace_id, application_id, event_type, received_at, retry_horizon_at,"
            + " payload_size_bytes, payload_sha256, payload, payload_purged_at)"
            + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        eventId,
        workspaceId,
        appId,
        eventType,
        Timestamp.from(receivedAt),
        Timestamp.from(receivedAt.plus(Duration.ofHours(24))),
        5,
        "0".repeat(64),
        purged ? null : new byte[] {1, 2, 3, 4, 5},
        purged ? Timestamp.from(Instant.now()) : null);
    return eventId;
  }

  private UUID seedDeliveryRow(
      UUID workspaceId, UUID appId, UUID eventId, UUID endpointId, int maxAttempts) {
    UUID deliveryId = UUID.randomUUID();
    jdbc.update(
        "INSERT INTO nexora.delivery"
            + " (id, workspace_id, application_id, event_id, endpoint_id, status,"
            + " attempt_count, max_attempts, next_attempt_at)"
            + " VALUES (?, ?, ?, ?, ?, 'PENDING', 0, ?, now() - interval '1 second')",
        deliveryId,
        workspaceId,
        appId,
        eventId,
        endpointId,
        maxAttempts);
    return deliveryId;
  }

  private String statusOf(UUID deliveryId) {
    return jdbc.queryForObject(
        "SELECT status FROM nexora.delivery WHERE id = ?", String.class, deliveryId);
  }

  private String terminalReasonOf(UUID deliveryId) {
    return jdbc.queryForObject(
        "SELECT terminal_reason FROM nexora.delivery WHERE id = ?", String.class, deliveryId);
  }

  private Map<String, Object> endpointRow(UUID endpointId) {
    return jdbc.queryForMap("SELECT * FROM nexora.endpoint WHERE id = ?", endpointId);
  }

  private int systemAuditCount(UUID endpointId) {
    Integer count =
        jdbc.queryForObject(
            "SELECT count(*) FROM nexora.audit_event"
                + " WHERE target_type = 'endpoint' AND target_id = ? AND actor_kind = 'SYSTEM'",
            Integer.class,
            endpointId);
    return count == null ? 0 : count;
  }

  private static SSLContext buildSelfSignedContext(String sanDns, Path keystorePath)
      throws Exception {
    Path keytool = Path.of(System.getProperty("java.home"), "bin", "keytool");
    String keytoolExe = Files.exists(keytool) ? keytool.toString() : "keytool";
    Process process =
        new ProcessBuilder(
                keytoolExe,
                "-genkeypair",
                "-alias",
                "tls",
                "-keyalg",
                "RSA",
                "-keysize",
                "2048",
                "-validity",
                "2",
                "-storetype",
                "PKCS12",
                "-keystore",
                keystorePath.toString(),
                "-storepass",
                new String(STORE_PASS),
                "-keypass",
                new String(STORE_PASS),
                "-dname",
                "CN=" + sanDns,
                "-ext",
                "SAN=dns:" + sanDns)
            .redirectErrorStream(true)
            .start();
    byte[] output = process.getInputStream().readAllBytes();
    if (!process.waitFor(15, TimeUnit.SECONDS) || process.exitValue() != 0) {
      throw new IllegalStateException(
          "keytool failed: " + new String(output, StandardCharsets.UTF_8));
    }
    KeyStore ks = KeyStore.getInstance("PKCS12");
    try (InputStream in = Files.newInputStream(keystorePath)) {
      ks.load(in, STORE_PASS);
    }
    KeyManagerFactory kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
    kmf.init(ks, STORE_PASS);
    TrustManagerFactory tmf =
        TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
    tmf.init(ks);
    SSLContext ctx = SSLContext.getInstance("TLS");
    ctx.init(kmf.getKeyManagers(), tmf.getTrustManagers(), null);
    return ctx;
  }

  private record CapturedRequest(
      String connectedLocalIp,
      String sniHost,
      String path,
      Map<String, String> headers,
      byte[] body) {}

  private record HttpReply(
      int status,
      Map<String, String> headers,
      String body,
      boolean streamHugeBody,
      int hangHeadersMs,
      boolean slowTrickle,
      CountDownLatch eofLatch) {

    HttpReply(
        int status,
        Map<String, String> headers,
        String body,
        boolean streamHugeBody,
        int hangHeadersMs) {
      this(status, headers, body, streamHugeBody, hangHeadersMs, false, null);
    }

    HttpReply(
        int status,
        Map<String, String> headers,
        String body,
        boolean streamHugeBody,
        int hangHeadersMs,
        CountDownLatch eofLatch) {
      this(status, headers, body, streamHugeBody, hangHeadersMs, false, eofLatch);
    }

    static HttpReply simple(int status, String body) {
      return new HttpReply(status, Map.of(), body, false, 0, false, null);
    }

    static HttpReply slowTrickleHeaders(CountDownLatch closeLatch) {
      return new HttpReply(200, Map.of(), null, false, 0, true, closeLatch);
    }
  }

  private static final class TlsReceiver implements AutoCloseable {
    private final SSLServerSocket serverSocket;
    private final ExecutorService workers = Executors.newCachedThreadPool();
    private final AtomicInteger accepts = new AtomicInteger(0);
    private final AtomicReference<Function<CapturedRequest, HttpReply>> handler =
        new AtomicReference<>(req -> HttpReply.simple(200, "ok"));
    private final List<CapturedRequest> requests = Collections.synchronizedList(new ArrayList<>());
    private volatile long lastWrittenBytes;
    private volatile CountDownLatch streamClosed = new CountDownLatch(1);
    private volatile boolean closed;

    private TlsReceiver(SSLServerSocket serverSocket) {
      this.serverSocket = serverSocket;
    }

    static TlsReceiver start(SSLContext ctx) throws IOException {
      SSLServerSocketFactory factory = ctx.getServerSocketFactory();
      SSLServerSocket socket =
          (SSLServerSocket) factory.createServerSocket(0, 50, InetAddress.getLoopbackAddress());
      socket.setEnabledProtocols(new String[] {"TLSv1.3", "TLSv1.2"});
      TlsReceiver receiver = new TlsReceiver(socket);
      receiver.acceptLoop();
      return receiver;
    }

    int port() {
      return serverSocket.getLocalPort();
    }

    int acceptCount() {
      return accepts.get();
    }

    long lastBytesWritten() {
      return lastWrittenBytes;
    }

    boolean awaitStreamClosed(long timeout, TimeUnit unit) throws InterruptedException {
      return streamClosed.await(timeout, unit);
    }

    List<CapturedRequest> capturedRequests() {
      return requests;
    }

    void setHandler(Function<CapturedRequest, HttpReply> fn) {
      handler.set(fn);
    }

    void reset() {
      accepts.set(0);
      requests.clear();
      lastWrittenBytes = 0;
      streamClosed = new CountDownLatch(1);
      handler.set(req -> HttpReply.simple(200, "ok"));
    }

    private void acceptLoop() {
      workers.submit(
          () -> {
            while (!closed) {
              try {
                SSLSocket client = (SSLSocket) serverSocket.accept();
                accepts.incrementAndGet();
                workers.submit(() -> serve(client));
              } catch (IOException ignored) {
                if (closed) {
                  break;
                }
              }
            }
          });
    }

    private void serve(SSLSocket socket) {
      try (SSLSocket s = socket) {
        s.startHandshake();
        String sni = null;
        if (s.getSession() instanceof ExtendedSSLSession extended) {
          for (SNIServerName name : extended.getRequestedServerNames()) {
            if (name instanceof SNIHostName hostName) {
              sni = hostName.getAsciiName();
            }
          }
        }
        InputStream in = s.getInputStream();
        StringBuilder head = new StringBuilder();
        int prev = -1;
        int cur;
        int crlf = 0;
        while ((cur = in.read()) != -1) {
          head.append((char) cur);
          if (cur == '\n' && prev == '\r') {
            crlf++;
            if (head.toString().endsWith("\r\n\r\n")) {
              break;
            }
          }
          prev = cur;
        }
        String[] lines = head.toString().split("\r\n");
        if (lines.length == 0) {
          return;
        }
        String[] reqLine = lines[0].split(" ");
        String path = reqLine.length > 1 ? reqLine[1] : "/";
        Map<String, String> headers = new LinkedHashMap<>();
        for (int i = 1; i < lines.length; i++) {
          int colon = lines[i].indexOf(':');
          if (colon > 0) {
            headers.put(
                lines[i].substring(0, colon).trim().toLowerCase(Locale.ROOT),
                lines[i].substring(colon + 1).trim());
          }
        }
        int contentLength = Integer.parseInt(headers.getOrDefault("content-length", "0"));
        byte[] body = in.readNBytes(contentLength);
        CapturedRequest captured =
            new CapturedRequest(s.getLocalAddress().getHostAddress(), sni, path, headers, body);
        requests.add(captured);

        HttpReply reply = handler.get().apply(captured);
        if (reply.hangHeadersMs() > 0) {
          try {
            byte[] probe = new byte[1];
            s.setSoTimeout(reply.hangHeadersMs());
            int r = in.read(probe);
            if (r == -1 && reply.eofLatch() != null) {
              reply.eofLatch().countDown();
            }
          } catch (IOException ex) {
            if (reply.eofLatch() != null) {
              reply.eofLatch().countDown();
            }
          }
          return;
        }

        OutputStream out = s.getOutputStream();
        if (reply.slowTrickle()) {
          try {
            out.write("HTTP/1.1 200 OK\r\n".getBytes(StandardCharsets.US_ASCII));
            out.flush();
            while (!closed) {
              out.write("X-Slow: 1\r\n".getBytes(StandardCharsets.US_ASCII));
              out.flush();
              Thread.sleep(200);
            }
          } catch (IOException | InterruptedException clientAborted) {
            if (reply.eofLatch() != null) {
              reply.eofLatch().countDown();
            }
          }
          return;
        }
        StringBuilder respHead = new StringBuilder();
        respHead.append("HTTP/1.1 ").append(reply.status()).append(" Test\r\n");
        for (Map.Entry<String, String> e : reply.headers().entrySet()) {
          respHead.append(e.getKey()).append(": ").append(e.getValue()).append("\r\n");
        }
        if (reply.streamHugeBody()) {
          int total = 10 * 1024 * 1024;
          respHead.append("Content-Length: ").append(total).append("\r\n\r\n");
          out.write(respHead.toString().getBytes(StandardCharsets.US_ASCII));
          out.flush();
          byte[] chunk = new byte[65536];
          long written = 0;
          try {
            while (written < total) {
              out.write(chunk);
              out.flush();
              written += chunk.length;
              Thread.sleep(5);
            }
          } catch (IOException | InterruptedException clientClosed) {
            // Expected when worker closes response stream immediately.
          } finally {
            lastWrittenBytes = written;
            streamClosed.countDown();
          }
          return;
        }
        byte[] respBody =
            reply.body() == null ? new byte[0] : reply.body().getBytes(StandardCharsets.UTF_8);
        respHead.append("Content-Length: ").append(respBody.length).append("\r\n\r\n");
        out.write(respHead.toString().getBytes(StandardCharsets.US_ASCII));
        out.write(respBody);
        out.flush();
      } catch (IOException ignored) {
        // Expected on wrong-SAN TLS rejection or early socket abort.
      }
    }

    @Override
    public void close() {
      closed = true;
      try {
        serverSocket.close();
      } catch (IOException ignored) {
        // Ignore on shutdown.
      }
      workers.shutdownNow();
    }
  }
}

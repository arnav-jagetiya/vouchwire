package dev.vouchwire.api.endpoint;

import dev.vouchwire.api.foundation.EndpointUrlPolicy;
import dev.vouchwire.api.foundation.SecretCipher;
import dev.vouchwire.api.foundation.StandardWebhookSigner;
import dev.vouchwire.api.shared.api.ApiException;
import dev.vouchwire.core.network.BoundedNettyDnsResolver;
import dev.vouchwire.core.network.DestinationUrlPolicy;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLException;
import org.apache.hc.client5.http.ConnectTimeoutException;
import org.apache.hc.client5.http.DnsResolver;
import org.apache.hc.client5.http.SchemePortResolver;
import org.apache.hc.client5.http.classic.methods.HttpPost;
import org.apache.hc.client5.http.config.ConnectionConfig;
import org.apache.hc.client5.http.impl.classic.CloseableHttpClient;
import org.apache.hc.client5.http.impl.classic.HttpClients;
import org.apache.hc.client5.http.impl.io.PoolingHttpClientConnectionManager;
import org.apache.hc.client5.http.impl.io.PoolingHttpClientConnectionManagerBuilder;
import org.apache.hc.client5.http.ssl.DefaultClientTlsStrategy;
import org.apache.hc.core5.http.ContentType;
import org.apache.hc.core5.http.io.entity.ByteArrayEntity;
import org.apache.hc.core5.ssl.SSLContexts;
import org.apache.hc.core5.util.TimeValue;
import org.apache.hc.core5.util.Timeout;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Synchronous, SSRF-pinned HTTPS connectivity probe for {@code POST .../endpoints/{id}/ping}.
 * Reuses the shared {@link EndpointUrlPolicy} resolver, signs with active secrets via {@link
 * StandardWebhookSigner}, blocks redirects/connection-reuse, closes responses without reading the
 * body, and never writes worker {@code delivery} or {@code delivery_attempt} rows.
 */
@Service
public class EndpointPingService implements AutoCloseable {

  private static final String USER_AGENT = "Vouchwire-Webhook-Probe/1.0";
  private static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(3);
  private static final Duration SOCKET_TIMEOUT = Duration.ofSeconds(3);
  private static final Duration PROBE_DEADLINE = Duration.ofSeconds(4);

  private static final String ACTIVE_SECRETS_SQL =
      """
      SELECT encryption_key_version, nonce, ciphertext
        FROM nexora.endpoint_secret
       WHERE endpoint_id = ?
         AND workspace_id = ?
         AND application_id = ?
         AND retired_at IS NULL
       ORDER BY created_at ASC, id ASC
       LIMIT 100
      """;

  public record PingResult(
      boolean reachable, Integer statusCode, int latencyMs, String errorCategory) {}

  private record SecretRow(int keyVersion, byte[] nonce, byte[] ciphertext) {}

  private final JdbcTemplate jdbc;
  private final SecretCipher cipher;
  private final StandardWebhookSigner signer;
  private final EndpointUrlPolicy urlPolicy;
  private final PoolingHttpClientConnectionManager connectionManager;
  private final CloseableHttpClient httpClient;
  private final ScheduledExecutorService deadlineScheduler;

  @Autowired
  public EndpointPingService(
      JdbcTemplate jdbc,
      SecretCipher cipher,
      StandardWebhookSigner signer,
      EndpointUrlPolicy urlPolicy) {
    this(
        jdbc,
        cipher,
        signer,
        urlPolicy,
        new DnsResolver() {
          @Override
          public java.net.InetAddress[] resolve(String host) throws UnknownHostException {
            return urlPolicy.resolvePinned(host);
          }

          @Override
          public String resolveCanonicalHostname(String host) {
            return host;
          }
        },
        SSLContexts.createDefault(),
        null);
  }

  EndpointPingService(
      JdbcTemplate jdbc,
      SecretCipher cipher,
      StandardWebhookSigner signer,
      EndpointUrlPolicy urlPolicy,
      DnsResolver dnsResolver,
      SSLContext sslContext,
      SchemePortResolver schemePortResolver) {
    this.jdbc = Objects.requireNonNull(jdbc, "jdbc");
    this.cipher = Objects.requireNonNull(cipher, "cipher");
    this.signer = Objects.requireNonNull(signer, "signer");
    this.urlPolicy = Objects.requireNonNull(urlPolicy, "urlPolicy");

    ConnectionConfig connectionConfig =
        ConnectionConfig.custom()
            .setConnectTimeout(Timeout.ofMilliseconds(CONNECT_TIMEOUT.toMillis()))
            .setSocketTimeout(Timeout.ofMilliseconds(SOCKET_TIMEOUT.toMillis()))
            .setTimeToLive(TimeValue.ZERO_MILLISECONDS)
            .build();

    DefaultClientTlsStrategy tlsStrategy =
        new DefaultClientTlsStrategy(
            sslContext, new String[] {"TLSv1.3", "TLSv1.2"}, null, null, null);

    PoolingHttpClientConnectionManagerBuilder cmBuilder =
        PoolingHttpClientConnectionManagerBuilder.create()
            .setDnsResolver(dnsResolver)
            .setTlsSocketStrategy(tlsStrategy)
            .setDefaultConnectionConfig(connectionConfig)
            .setMaxConnTotal(16)
            .setMaxConnPerRoute(4);
    if (schemePortResolver != null) {
      cmBuilder.setSchemePortResolver(schemePortResolver);
    }
    this.connectionManager = cmBuilder.build();

    this.httpClient =
        HttpClients.custom()
            .setConnectionManager(connectionManager)
            .disableRedirectHandling()
            .setConnectionReuseStrategy((request, response, context) -> false)
            .disableCookieManagement()
            .disableAuthCaching()
            .disableAutomaticRetries()
            .build();

    this.deadlineScheduler =
        Executors.newSingleThreadScheduledExecutor(
            task -> {
              Thread thread = new Thread(task, "vouchwire-endpoint-ping-deadline");
              thread.setDaemon(true);
              return thread;
            });
  }

  public PingResult ping(
      UUID workspaceId, UUID applicationId, UUID endpointId, String endpointUrl) {
    DestinationUrlPolicy.ParsedDestination parsed = urlPolicy.validateSyntax(endpointUrl);

    List<SecretRow> sealedSecrets =
        jdbc.query(
            ACTIVE_SECRETS_SQL,
            (rs, row) ->
                new SecretRow(
                    rs.getInt("encryption_key_version"),
                    rs.getBytes("nonce"),
                    rs.getBytes("ciphertext")),
            endpointId,
            workspaceId,
            applicationId);
    if (sealedSecrets.isEmpty()) {
      throw ApiException.conflict(
          "MISSING_SIGNING_SECRET", "Endpoint has no active signing secret.");
    }

    Instant now = Instant.now();
    UUID pingId = UUID.randomUUID();
    byte[] payloadBytes =
        ("{\"type\":\"vouchwire.endpoint.ping\",\"pingId\":\""
                + pingId
                + "\",\"timestamp\":\""
                + now
                + "\"}")
            .getBytes(StandardCharsets.UTF_8);

    StandardWebhookSigner.Signature signature =
        signWithActiveSecrets(
            sealedSecrets, payloadBytes, "msg_ping_" + pingId, now.getEpochSecond());

    HttpPost post = new HttpPost(parsed.normalizedUrl());
    post.setHeader("User-Agent", USER_AGENT);
    post.setHeader("webhook-id", signature.webhookId());
    post.setHeader("webhook-timestamp", Long.toString(signature.timestampSeconds()));
    post.setHeader("webhook-signature", signature.headerValue());
    post.setHeader("X-Vouchwire-Event-Type", "vouchwire.endpoint.ping");
    post.setEntity(new ByteArrayEntity(payloadBytes, ContentType.APPLICATION_JSON));

    long startedNanos = System.nanoTime();
    AtomicBoolean timedOut = new AtomicBoolean(false);
    java.util.concurrent.atomic.AtomicInteger capturedStatus =
        new java.util.concurrent.atomic.AtomicInteger(-1);
    ScheduledFuture<?> cancelHandle =
        deadlineScheduler.schedule(
            () -> {
              timedOut.set(true);
              post.cancel();
            },
            PROBE_DEADLINE.toMillis(),
            TimeUnit.MILLISECONDS);
    try {
      int code =
          httpClient.execute(
              post,
              response -> {
                int status = response.getCode();
                capturedStatus.set(status);
                post.cancel();
                response.close();
                return status;
              });
      return toResult(code, startedNanos);
    } catch (Exception ex) {
      int status = capturedStatus.get();
      if (status > 0 && !timedOut.get()) {
        return toResult(status, startedNanos);
      }
      int latencyMs = elapsedMillis(startedNanos);
      return new PingResult(false, null, latencyMs, classifyFailure(ex, timedOut.get()));
    } finally {
      cancelHandle.cancel(false);
    }
  }

  private static PingResult toResult(int code, long startedNanos) {
    int latencyMs = elapsedMillis(startedNanos);
    boolean ok = code >= 200 && code < 300;
    String category =
        ok ? null : (code >= 300 && code < 400 ? "REDIRECT_REJECTED" : "HTTP_" + code);
    return new PingResult(ok, code, latencyMs, category);
  }

  private StandardWebhookSigner.Signature signWithActiveSecrets(
      List<SecretRow> sealedSecrets, byte[] payload, String webhookId, long timestampSeconds) {
    List<byte[]> decodedSecrets = new ArrayList<>(sealedSecrets.size());
    try {
      for (SecretRow sealed : sealedSecrets) {
        byte[] plainUtf8 = null;
        try {
          plainUtf8 = cipher.open(sealed.nonce(), sealed.ciphertext(), sealed.keyVersion());
          decodedSecrets.add(signer.decodeSecret(new String(plainUtf8, StandardCharsets.UTF_8)));
        } finally {
          if (plainUtf8 != null) {
            Arrays.fill(plainUtf8, (byte) 0);
          }
        }
      }
      return signer.signAll(decodedSecrets, payload, webhookId, timestampSeconds);
    } finally {
      for (byte[] key : decodedSecrets) {
        Arrays.fill(key, (byte) 0);
      }
    }
  }

  private static String classifyFailure(Throwable ex, boolean timedOut) {
    if (timedOut) {
      return "PROBE_TIMEOUT";
    }
    for (Throwable cursor = ex; cursor != null; cursor = cursor.getCause()) {
      if (cursor instanceof BoundedNettyDnsResolver.DestinationBlockedException
          || (cursor instanceof DestinationUrlPolicy.ViolationException ve
              && ve.code() == DestinationUrlPolicy.ViolationCode.DESTINATION_BLOCKED)) {
        return "SSRF_BLOCKED";
      }
      if (cursor instanceof BoundedNettyDnsResolver.DnsTimeoutException
          || cursor instanceof BoundedNettyDnsResolver.DnsCapacityExceededException) {
        return "DNS_TIMEOUT";
      }
      if (cursor instanceof UnknownHostException) {
        return "DNS_ERROR";
      }
      if (cursor instanceof ConnectTimeoutException || cursor instanceof SocketTimeoutException) {
        return "NETWORK_TIMEOUT";
      }
      if (cursor instanceof SSLException) {
        return "TLS_ERROR";
      }
    }
    if (ex instanceof IOException) {
      return "NETWORK_ERROR";
    }
    return "PROBE_ERROR";
  }

  private static int elapsedMillis(long startedNanos) {
    long millis = (System.nanoTime() - startedNanos) / 1_000_000L;
    return (int) Math.max(0, Math.min(Integer.MAX_VALUE, millis));
  }

  @Override
  @PreDestroy
  public void close() {
    deadlineScheduler.shutdownNow();
    try {
      httpClient.close();
    } catch (IOException ignored) {
    }
    connectionManager.close();
  }
}

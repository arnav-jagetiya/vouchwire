package dev.vouchwire.worker.delivery;

import dev.vouchwire.core.network.DestinationUrlPolicy;
import dev.vouchwire.core.security.SecretCipher;
import dev.vouchwire.core.security.StandardWebhookSigner;
import dev.vouchwire.worker.delivery.NettyBoundedDnsResolver.DestinationBlockedException;
import dev.vouchwire.worker.delivery.NettyBoundedDnsResolver.DnsCapacityExceededException;
import dev.vouchwire.worker.delivery.NettyBoundedDnsResolver.DnsInterruptedException;
import dev.vouchwire.worker.delivery.NettyBoundedDnsResolver.DnsTimeoutException;
import java.io.IOException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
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
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Outbound HTTPS {@link DeliveryExecutor} enforcing URL/IP eligibility, connection-time DNS
 * pinning, Standard Webhooks multi-secret signing, TLS verification, redirect refusal, non-reused
 * sockets, zero-body response closing, and strict attempt timeouts.
 */
public final class OutboundHttpDeliveryExecutor implements DeliveryExecutor, AutoCloseable {

  private static final String USER_AGENT = "Vouchwire-Webhook-Worker/1.0";
  private static final String DISABLE_REASON_HTTP_410 = DeliveryResult.DISABLE_REASON_HTTP_410;
  private static final String DISABLE_REASON_SECURITY = DeliveryResult.DISABLE_REASON_SECURITY;

  private static final String ENDPOINT_QUERY =
      """
      SELECT url, status, deleted_at
        FROM nexora.endpoint
       WHERE id = ? AND workspace_id = ? AND application_id = ?
      """;

  private static final String EVENT_QUERY =
      """
      SELECT event_type, content_type, payload, payload_purged_at
        FROM nexora.event
       WHERE id = ? AND workspace_id = ? AND application_id = ?
      """;

  private static final String ACTIVE_SECRETS_QUERY =
      """
      SELECT encryption_key_version, nonce, ciphertext
        FROM nexora.endpoint_secret
       WHERE endpoint_id = ?
         AND workspace_id = ?
         AND application_id = ?
         AND retired_at IS NULL
       ORDER BY created_at ASC, id ASC
      """;

  private final JdbcTemplate jdbc;
  private final SecretCipher secretCipher;
  private final StandardWebhookSigner signer;
  private final DestinationUrlPolicy urlPolicy;
  private final DeliveryHttpProperties httpProperties;
  private final PoolingHttpClientConnectionManager connectionManager;
  private final CloseableHttpClient httpClient;
  private final ScheduledExecutorService deadlineScheduler;
  private final java.util.Set<HttpPost> inFlightPosts = ConcurrentHashMap.newKeySet();

  public OutboundHttpDeliveryExecutor(
      JdbcTemplate jdbc,
      SecretCipher secretCipher,
      StandardWebhookSigner signer,
      DestinationUrlPolicy urlPolicy,
      DeliveryHttpProperties httpProperties,
      DnsResolver dnsResolver,
      int concurrency) {
    this(
        jdbc,
        secretCipher,
        signer,
        urlPolicy,
        httpProperties,
        dnsResolver,
        SSLContexts.createDefault(),
        concurrency);
  }

  OutboundHttpDeliveryExecutor(
      JdbcTemplate jdbc,
      SecretCipher secretCipher,
      StandardWebhookSigner signer,
      DestinationUrlPolicy urlPolicy,
      DeliveryHttpProperties httpProperties,
      DnsResolver dnsResolver,
      SSLContext sslContext,
      int concurrency) {
    this(
        jdbc,
        secretCipher,
        signer,
        urlPolicy,
        httpProperties,
        dnsResolver,
        sslContext,
        null,
        concurrency);
  }

  OutboundHttpDeliveryExecutor(
      JdbcTemplate jdbc,
      SecretCipher secretCipher,
      StandardWebhookSigner signer,
      DestinationUrlPolicy urlPolicy,
      DeliveryHttpProperties httpProperties,
      DnsResolver dnsResolver,
      SSLContext sslContext,
      SchemePortResolver schemePortResolver,
      int concurrency) {
    this.jdbc = Objects.requireNonNull(jdbc, "jdbc");
    this.secretCipher = Objects.requireNonNull(secretCipher, "secretCipher");
    this.signer = Objects.requireNonNull(signer, "signer");
    this.urlPolicy = Objects.requireNonNull(urlPolicy, "urlPolicy");
    this.httpProperties = Objects.requireNonNull(httpProperties, "httpProperties");
    Objects.requireNonNull(dnsResolver, "dnsResolver");
    Objects.requireNonNull(sslContext, "sslContext");

    ConnectionConfig connectionConfig =
        ConnectionConfig.custom()
            .setConnectTimeout(Timeout.ofMilliseconds(httpProperties.connectTimeout().toMillis()))
            .setSocketTimeout(Timeout.ofMilliseconds(httpProperties.responseTimeout().toMillis()))
            .setTimeToLive(TimeValue.ZERO_MILLISECONDS)
            .build();

    DefaultClientTlsStrategy tlsStrategy =
        new DefaultClientTlsStrategy(
            sslContext, new String[] {"TLSv1.3", "TLSv1.2"}, null, null, null);

    int maxConnections = Math.max(2, concurrency * 2);
    PoolingHttpClientConnectionManagerBuilder cmBuilder =
        PoolingHttpClientConnectionManagerBuilder.create()
            .setDnsResolver(dnsResolver)
            .setTlsSocketStrategy(tlsStrategy)
            .setDefaultConnectionConfig(connectionConfig)
            .setMaxConnTotal(maxConnections)
            .setMaxConnPerRoute(maxConnections);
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
              Thread thread = new Thread(task, "vouchwire-delivery-attempt-deadline");
              thread.setDaemon(true);
              return thread;
            });
  }

  @Override
  public DeliveryResult execute(ClaimedDelivery delivery) {
    Objects.requireNonNull(delivery, "delivery");
    long startedNanos = System.nanoTime();

    List<EndpointRow> endpoints =
        jdbc.query(
            ENDPOINT_QUERY,
            (rs, row) ->
                new EndpointRow(
                    rs.getString("url"),
                    rs.getString("status"),
                    rs.getTimestamp("deleted_at") != null),
            delivery.endpointId(),
            delivery.workspaceId(),
            delivery.applicationId());
    if (endpoints.isEmpty() || endpoints.get(0).deleted()) {
      return DeliveryResult.terminalFailure(
          null,
          elapsedMillis(startedNanos),
          DeliveryTransitions.ENDPOINT_DELETED,
          DeliveryTransitions.ENDPOINT_DELETED);
    }
    if (!"ACTIVE".equals(endpoints.get(0).status())) {
      return DeliveryResult.terminalFailure(
          null,
          elapsedMillis(startedNanos),
          DeliveryTransitions.ENDPOINT_INACTIVE,
          DeliveryTransitions.ENDPOINT_INACTIVE);
    }
    EndpointRow endpoint = endpoints.get(0);

    DestinationUrlPolicy.ParsedDestination parsedDestination;
    try {
      parsedDestination = urlPolicy.validateDestinationSyntax(endpoint.url());
    } catch (DestinationUrlPolicy.ViolationException blocked) {
      return DeliveryResult.disableEndpointFailure(
          null,
          elapsedMillis(startedNanos),
          "SSRF_BLOCKED",
          "SSRF_BLOCKED",
          DISABLE_REASON_SECURITY);
    }

    List<EventRow> events =
        jdbc.query(
            EVENT_QUERY,
            (rs, row) ->
                new EventRow(
                    rs.getString("event_type"),
                    rs.getString("content_type"),
                    rs.getBytes("payload"),
                    rs.getTimestamp("payload_purged_at") != null),
            delivery.eventId(),
            delivery.workspaceId(),
            delivery.applicationId());
    if (events.isEmpty() || events.get(0).purged() || events.get(0).payload() == null) {
      return DeliveryResult.terminalFailure(
          null, elapsedMillis(startedNanos), "PAYLOAD_PURGED", "PAYLOAD_PURGED");
    }
    EventRow event = events.get(0);

    List<SecretRow> sealedSecrets =
        jdbc.query(
            ACTIVE_SECRETS_QUERY,
            (rs, row) ->
                new SecretRow(
                    rs.getInt("encryption_key_version"),
                    rs.getBytes("nonce"),
                    rs.getBytes("ciphertext")),
            delivery.endpointId(),
            delivery.workspaceId(),
            delivery.applicationId());
    if (sealedSecrets.isEmpty()) {
      return DeliveryResult.terminalFailure(
          null, elapsedMillis(startedNanos), "MISSING_SIGNING_SECRET", "MISSING_SIGNING_SECRET");
    }

    ContentType contentType = parseSafeContentType(event.contentType());
    String webhookId = "msg_" + delivery.deliveryId();
    StandardWebhookSigner.Signature signature =
        signWithActiveSecrets(sealedSecrets, event.payload(), webhookId);

    return dispatchHttp(
        parsedDestination.normalizedUrl(), event, contentType, signature, startedNanos);
  }

  private StandardWebhookSigner.Signature signWithActiveSecrets(
      List<SecretRow> sealedSecrets, byte[] payload, String webhookId) {
    List<byte[]> decodedSecrets = new ArrayList<>(sealedSecrets.size());
    try {
      for (SecretRow sealed : sealedSecrets) {
        byte[] plainUtf8 = null;
        try {
          plainUtf8 = secretCipher.open(sealed.nonce(), sealed.ciphertext(), sealed.keyVersion());
          String secretText = new String(plainUtf8, StandardCharsets.UTF_8);
          decodedSecrets.add(signer.decodeSecret(secretText));
        } finally {
          if (plainUtf8 != null) {
            Arrays.fill(plainUtf8, (byte) 0);
          }
        }
      }
      return signer.signAll(decodedSecrets, payload, webhookId, Instant.now().getEpochSecond());
    } finally {
      for (byte[] keyBytes : decodedSecrets) {
        Arrays.fill(keyBytes, (byte) 0);
      }
    }
  }

  private DeliveryResult dispatchHttp(
      String url,
      EventRow event,
      ContentType contentType,
      StandardWebhookSigner.Signature signature,
      long startedNanos) {
    HttpPost post = new HttpPost(url);
    post.setHeader("User-Agent", USER_AGENT);
    post.setHeader("webhook-id", signature.webhookId());
    post.setHeader("webhook-timestamp", Long.toString(signature.timestampSeconds()));
    post.setHeader("webhook-signature", signature.headerValue());
    post.setHeader("X-Vouchwire-Event-Type", event.eventType());
    post.setEntity(new ByteArrayEntity(event.payload(), contentType));

    AtomicBoolean attemptTimedOut = new AtomicBoolean(false);
    java.util.concurrent.atomic.AtomicInteger capturedStatus =
        new java.util.concurrent.atomic.AtomicInteger(-1);
    Thread workerThread = Thread.currentThread();
    ScheduledFuture<?> cancelHandle =
        deadlineScheduler.schedule(
            () -> {
              attemptTimedOut.set(true);
              post.cancel();
            },
            httpProperties.attemptTimeout().toMillis(),
            TimeUnit.MILLISECONDS);

    inFlightPosts.add(post);
    try {
      if (workerThread.isInterrupted()) {
        throw new IllegalStateException(new InterruptedException("Worker thread interrupted"));
      }
      int statusCode =
          httpClient.execute(
              post,
              response -> {
                int code = response.getCode();
                capturedStatus.set(code);
                // Abort connection immediately so CloseableHttpClient never drains response body.
                post.cancel();
                response.close();
                return code;
              });
      int latencyMs = elapsedMillis(startedNanos);
      return classifyHttpStatus(statusCode, latencyMs);
    } catch (Exception ex) {
      int status = capturedStatus.get();
      if (status > 0 && !workerThread.isInterrupted()) {
        return classifyHttpStatus(status, elapsedMillis(startedNanos));
      }
      int latencyMs = elapsedMillis(startedNanos);
      if (workerThread.isInterrupted() || hasCause(ex, DnsInterruptedException.class)) {
        workerThread.interrupt();
        throw propagateInterrupt(ex);
      }
      if (attemptTimedOut.get()) {
        return DeliveryResult.failure(null, latencyMs, "ATTEMPT_TIMEOUT");
      }
      return classifyTransportException(ex, latencyMs);
    } finally {
      inFlightPosts.remove(post);
      cancelHandle.cancel(false);
    }
  }

  private static DeliveryResult classifyHttpStatus(int statusCode, int latencyMs) {
    if (statusCode >= 200 && statusCode <= 299) {
      return DeliveryResult.success(statusCode, latencyMs);
    }
    if (statusCode == 410) {
      return DeliveryResult.disableEndpointFailure(
          statusCode, latencyMs, "HTTP_410", "ENDPOINT_DISABLED_HTTP_410", DISABLE_REASON_HTTP_410);
    }
    if (statusCode >= 300 && statusCode <= 399) {
      return DeliveryResult.failure(statusCode, latencyMs, "HTTP_3XX_REDIRECT");
    }
    return DeliveryResult.failure(statusCode, latencyMs, "HTTP_" + statusCode);
  }

  private static DeliveryResult classifyTransportException(Exception ex, int latencyMs) {
    if (hasCause(ex, DestinationBlockedException.class)) {
      return DeliveryResult.disableEndpointFailure(
          null, latencyMs, "SSRF_BLOCKED", "SSRF_BLOCKED", DISABLE_REASON_SECURITY);
    }
    if (hasCause(ex, DnsTimeoutException.class)) {
      return DeliveryResult.failure(null, latencyMs, "DNS_TIMEOUT");
    }
    if (hasCause(ex, DnsCapacityExceededException.class)) {
      return DeliveryResult.failure(null, latencyMs, "DNS_CAPACITY");
    }
    if (hasCause(ex, UnknownHostException.class)) {
      return DeliveryResult.failure(null, latencyMs, "DNS_ERROR");
    }
    if (hasCause(ex, SSLException.class)) {
      return DeliveryResult.failure(null, latencyMs, "TLS_ERROR");
    }
    if (hasCause(ex, ConnectTimeoutException.class)) {
      return DeliveryResult.failure(null, latencyMs, "CONNECT_TIMEOUT");
    }
    if (hasCause(ex, SocketTimeoutException.class)) {
      return DeliveryResult.failure(null, latencyMs, "RESPONSE_TIMEOUT");
    }
    return DeliveryResult.failure(null, latencyMs, "TRANSPORT_ERROR");
  }

  private static ContentType parseSafeContentType(String stored) {
    if (stored == null || stored.isBlank() || stored.length() > 255) {
      return ContentType.APPLICATION_JSON;
    }
    for (int i = 0; i < stored.length(); i++) {
      char c = stored.charAt(i);
      if (c <= 0x1F || c == 0x7F) {
        return ContentType.APPLICATION_JSON;
      }
    }
    try {
      return ContentType.parse(stored);
    } catch (Exception ex) {
      return ContentType.APPLICATION_JSON;
    }
  }

  private static RuntimeException propagateInterrupt(Exception ex) {
    for (Throwable cur = ex; cur != null; cur = cur.getCause()) {
      if (cur instanceof InterruptedException) {
        return ex instanceof RuntimeException re ? re : new IllegalStateException(cur);
      }
    }
    return new IllegalStateException(new InterruptedException("Delivery execution interrupted"));
  }

  private static boolean hasCause(Throwable error, Class<? extends Throwable> type) {
    for (Throwable current = error; current != null; current = current.getCause()) {
      if (type.isInstance(current)) {
        return true;
      }
    }
    return false;
  }

  private static int elapsedMillis(long startNanos) {
    long elapsed = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startNanos);
    return (int) Math.min(Integer.MAX_VALUE, Math.max(0L, elapsed));
  }

  void cancelInFlightRequests() {
    for (HttpPost post : inFlightPosts) {
      post.cancel();
    }
  }

  @Override
  public void close() {
    cancelInFlightRequests();
    deadlineScheduler.shutdownNow();
    try {
      httpClient.close();
    } catch (IOException ignored) {
      // Closing during shutdown.
    }
    connectionManager.close();
  }

  private record EndpointRow(String url, String status, boolean deleted) {}

  private record EventRow(String eventType, String contentType, byte[] payload, boolean purged) {}

  private record SecretRow(int keyVersion, byte[] nonce, byte[] ciphertext) {}
}

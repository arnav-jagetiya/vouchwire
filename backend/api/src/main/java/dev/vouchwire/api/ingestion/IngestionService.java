package dev.vouchwire.api.ingestion;

import dev.vouchwire.api.foundation.ApiKeyService;
import dev.vouchwire.api.foundation.FoundationSettings;
import dev.vouchwire.api.shared.api.ApiException;
import dev.vouchwire.api.shared.db.TransactionRetryExecutor;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.http.InvalidMediaTypeException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Idempotent event ingestion and transactional delivery fanout (B0.2).
 *
 * <p>The idempotency record is claimed first with ON CONFLICT DO NOTHING, so concurrent duplicate
 * requests for the same (application, Idempotency-Key) either win the insert or observe the
 * committed winner. The event row, idempotency link and one PENDING delivery per subscribed active
 * endpoint are written in the same transaction.
 */
@Service
public class IngestionService {

  private static final int MAX_IDEMPOTENCY_KEY_LENGTH = 120;
  private static final int MAX_EVENT_TYPE_LENGTH = 120;
  private static final int MAX_CONTENT_TYPE_LENGTH = 255;
  private static final int RATE_WINDOW_PURGE_THRESHOLD = 10_000;
  private static final String DEFAULT_CONTENT_TYPE = MediaType.APPLICATION_JSON_VALUE;

  @FunctionalInterface
  interface IngestRaceHook {
    IngestRaceHook NOOP = () -> {};

    void afterEndpointFanoutLock();
  }

  private final JdbcTemplate jdbc;
  private final ApiKeyService apiKeys;
  private final FoundationSettings settings;
  private final TransactionRetryExecutor retryExecutor;
  private final ConcurrentHashMap<UUID, long[]> applicationWindows = new ConcurrentHashMap<>();
  private final ConcurrentHashMap<UUID, long[]> workspaceWindows = new ConcurrentHashMap<>();
  private volatile IngestRaceHook ingestRaceHook = IngestRaceHook.NOOP;

  public record Result(UUID eventId, int deliveries, boolean duplicate) {}

  public IngestionService(
      JdbcTemplate jdbc,
      ApiKeyService apiKeys,
      FoundationSettings settings,
      TransactionRetryExecutor retryExecutor) {
    this.jdbc = jdbc;
    this.apiKeys = apiKeys;
    this.settings = settings;
    this.retryExecutor = retryExecutor;
  }

  void setIngestRaceHook(IngestRaceHook hook) {
    this.ingestRaceHook = hook == null ? IngestRaceHook.NOOP : hook;
  }

  public Result ingest(
      String presentedKey, String idempotencyKey, String eventType, byte[] payload) {
    return ingest(presentedKey, idempotencyKey, eventType, DEFAULT_CONTENT_TYPE, payload);
  }

  public Result ingest(
      String presentedKey,
      String idempotencyKey,
      String eventType,
      String rawContentType,
      byte[] payload) {
    ApiKeyService.Principal principal = apiKeys.resolve(presentedKey);
    String key = requireIdempotencyKey(idempotencyKey);
    String type = requireEventType(eventType);
    String contentType = normalizeContentType(rawContentType);
    enforceRateLimits(principal);

    return retryExecutor.execute(
        () -> ingestInTransaction(principal, key, type, contentType, payload));
  }

  private Result ingestInTransaction(
      ApiKeyService.Principal principal,
      String key,
      String type,
      String contentType,
      byte[] payload) {
    List<Boolean> appStates =
        jdbc.queryForList(
            "SELECT enabled FROM nexora.application WHERE id = ? AND workspace_id = ? FOR SHARE",
            Boolean.class,
            principal.applicationId(),
            principal.workspaceId());
    if (appStates.isEmpty()) {
      throw ApiException.notFound("APPLICATION_NOT_FOUND", "No such application was found.");
    }
    if (!Boolean.TRUE.equals(appStates.get(0))) {
      throw ApiException.conflict(
          "APPLICATION_DISABLED", "This application is disabled and cannot accept new events.");
    }
    apiKeys.touchLastUsed(principal.apiKeyId());

    String fingerprint = fingerprint(type, payload);
    int claimed =
        jdbc.update(
            """
            INSERT INTO nexora.event_idempotency
              (application_id, workspace_id, idempotency_key, request_fingerprint)
            VALUES (?, ?, ?, ?)
            ON CONFLICT (application_id, idempotency_key) DO NOTHING
            """,
            principal.applicationId(),
            principal.workspaceId(),
            key,
            fingerprint);

    if (claimed == 0) {
      Map<String, Object> existing =
          jdbc.queryForMap(
              """
              SELECT request_fingerprint, event_id
                FROM nexora.event_idempotency
               WHERE application_id = ? AND idempotency_key = ?
              """,
              principal.applicationId(),
              key);
      if (!fingerprint.equals(existing.get("request_fingerprint"))) {
        throw ApiException.conflict(
            "IDEMPOTENCY_KEY_REUSED",
            "This idempotency key was already used with different request content.");
      }
      Object eventId = existing.get("event_id");
      if (eventId == null) {
        throw ApiException.conflict(
            "IDEMPOTENCY_IN_PROGRESS",
            "A request with this idempotency key is still being processed.");
      }
      return new Result((UUID) eventId, 0, true);
    }

    UUID eventId = UUID.randomUUID();
    jdbc.update(
        """
        INSERT INTO nexora.event
          (id, workspace_id, application_id, event_type, content_type, received_at,
           retry_horizon_at, payload_size_bytes, payload_sha256, payload)
        VALUES (?, ?, ?, ?, ?, now(), now() + make_interval(secs => ?), ?, ?, ?)
        """,
        eventId,
        principal.workspaceId(),
        principal.applicationId(),
        type,
        contentType,
        settings.retryHorizonSeconds(),
        payload.length,
        sha256(payload),
        payload);

    jdbc.update(
        """
        UPDATE nexora.event_idempotency
           SET event_id = ?
         WHERE application_id = ? AND idempotency_key = ?
        """,
        eventId,
        principal.applicationId(),
        key);

    List<UUID> endpointIds =
        jdbc.queryForList(
            """
            SELECT e.id
              FROM nexora.endpoint e
             WHERE e.workspace_id = ?
               AND e.application_id = ?
               AND e.status = 'ACTIVE'
               AND e.deleted_at IS NULL
               AND (
                     NOT EXISTS (
                       SELECT 1 FROM nexora.subscription s WHERE s.endpoint_id = e.id)
                  OR EXISTS (
                       SELECT 1 FROM nexora.subscription s
                        WHERE s.endpoint_id = e.id
                          AND (s.event_type = '*' OR s.event_type = ?))
                   )
             ORDER BY e.id
             FOR SHARE OF e
            """,
            UUID.class,
            principal.workspaceId(),
            principal.applicationId(),
            type);
    ingestRaceHook.afterEndpointFanoutLock();

    for (UUID endpointId : endpointIds) {
      jdbc.update(
          """
          INSERT INTO nexora.delivery
            (id, workspace_id, application_id, event_id, endpoint_id, status,
             attempt_count, max_attempts, next_attempt_at)
          VALUES (?, ?, ?, ?, ?, 'PENDING', 0, ?, now())
          """,
          UUID.randomUUID(),
          principal.workspaceId(),
          principal.applicationId(),
          eventId,
          endpointId,
          8);
    }

    return new Result(eventId, endpointIds.size(), false);
  }

  private String requireIdempotencyKey(String idempotencyKey) {
    String key = idempotencyKey == null ? "" : idempotencyKey.trim();
    if (key.isEmpty()) {
      throw ApiException.badRequest(
          "IDEMPOTENCY_KEY_REQUIRED",
          "An Idempotency-Key header is required for event ingestion.",
          List.of());
    }
    if (key.length() > MAX_IDEMPOTENCY_KEY_LENGTH) {
      throw ApiException.badRequest(
          "IDEMPOTENCY_KEY_INVALID",
          "The Idempotency-Key header must be at most "
              + MAX_IDEMPOTENCY_KEY_LENGTH
              + " characters.",
          List.of());
    }
    return key;
  }

  private String requireEventType(String eventType) {
    String type = eventType == null ? "" : eventType.trim();
    if (type.isEmpty()) {
      throw ApiException.badRequest(
          "EVENT_TYPE_REQUIRED",
          "An event type is required, either as X-Vouchwire-Event-Type or a JSON \"type\" field.",
          List.of());
    }
    if (type.length() > MAX_EVENT_TYPE_LENGTH) {
      throw ApiException.badRequest(
          "EVENT_TYPE_INVALID",
          "The event type must be at most " + MAX_EVENT_TYPE_LENGTH + " characters.",
          List.of());
    }
    return type;
  }

  private String normalizeContentType(String rawContentType) {
    if (rawContentType == null || rawContentType.isBlank()) {
      return DEFAULT_CONTENT_TYPE;
    }
    String trimmed = rawContentType.trim();
    if (trimmed.length() > MAX_CONTENT_TYPE_LENGTH || containsControlChars(trimmed)) {
      throw ApiException.badRequest(
          "INVALID_CONTENT_TYPE",
          "Content-Type must be a valid concrete media type up to 255 characters.",
          List.of());
    }
    MediaType parsed;
    try {
      parsed = MediaType.parseMediaType(trimmed);
    } catch (InvalidMediaTypeException ex) {
      throw ApiException.badRequest(
          "INVALID_CONTENT_TYPE", "Content-Type must be a valid concrete media type.", List.of());
    }
    if (parsed.isWildcardType() || parsed.isWildcardSubtype()) {
      throw ApiException.badRequest(
          "INVALID_CONTENT_TYPE",
          "Content-Type must not contain wildcard media ranges.",
          List.of());
    }
    String normalized = parsed.toString();
    if (normalized.length() > MAX_CONTENT_TYPE_LENGTH || containsControlChars(normalized)) {
      throw ApiException.badRequest(
          "INVALID_CONTENT_TYPE",
          "Content-Type must be a valid concrete media type up to 255 characters.",
          List.of());
    }
    return normalized;
  }

  private static boolean containsControlChars(String value) {
    for (int i = 0; i < value.length(); i++) {
      char c = value.charAt(i);
      if (c <= 0x1F || c == 0x7F) {
        return true;
      }
    }
    return false;
  }

  private void enforceRateLimits(ApiKeyService.Principal principal) {
    long second = System.currentTimeMillis() / 1000L;
    checkWindow(
        applicationWindows,
        principal.applicationId(),
        settings.applicationRatePerSecond(),
        second,
        "APPLICATION_RATE_LIMITED");
    checkWindow(
        workspaceWindows,
        principal.workspaceId(),
        settings.workspaceRatePerSecond(),
        second,
        "WORKSPACE_RATE_LIMITED");
  }

  private void checkWindow(
      ConcurrentHashMap<UUID, long[]> windows,
      UUID scope,
      int limitPerSecond,
      long second,
      String code) {
    if (windows.size() > RATE_WINDOW_PURGE_THRESHOLD) {
      windows.entrySet().removeIf(entry -> entry.getValue()[0] < second);
      if (windows.size() > RATE_WINDOW_PURGE_THRESHOLD * 2) {
        int toRemove = windows.size() - RATE_WINDOW_PURGE_THRESHOLD;
        var it = windows.keySet().iterator();
        while (it.hasNext() && toRemove-- > 0) {
          it.next();
          it.remove();
        }
      }
    }
    long[] observed = new long[1];
    windows.compute(
        scope,
        (ignored, current) -> {
          long[] next =
              current == null || current[0] != second ? new long[] {second, 1} : inc(current);
          observed[0] = next[1];
          return next;
        });
    if (observed[0] > limitPerSecond) {
      throw ApiException.tooManyRequests(
          code, "The configured ingestion rate limit for this scope was exceeded.", 1);
    }
  }

  private static long[] inc(long[] window) {
    window[1] = window[1] + 1;
    return window;
  }

  private String fingerprint(String eventType, byte[] payload) {
    return sha256((eventType + "\n").getBytes(StandardCharsets.UTF_8), payload);
  }

  private String sha256(byte[] payload) {
    return sha256(new byte[0], payload);
  }

  private String sha256(byte[] prefix, byte[] payload) {
    try {
      MessageDigest digest = MessageDigest.getInstance("SHA-256");
      digest.update(prefix);
      digest.update(payload);
      return HexFormat.of().formatHex(digest.digest());
    } catch (NoSuchAlgorithmException exception) {
      throw new IllegalStateException("SHA-256 is required by the JVM", exception);
    }
  }
}

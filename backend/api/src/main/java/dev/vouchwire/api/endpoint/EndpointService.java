package dev.vouchwire.api.endpoint;

import dev.vouchwire.api.foundation.AuditService;
import dev.vouchwire.api.foundation.EndpointUrlPolicy;
import dev.vouchwire.api.foundation.FoundationSettings;
import dev.vouchwire.api.foundation.SecretCipher;
import dev.vouchwire.api.foundation.StandardWebhookSigner;
import dev.vouchwire.api.shared.api.ApiException;
import dev.vouchwire.api.shared.db.TransactionRetryExecutor;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Application-scoped webhook endpoints, their encrypted signing secrets and subscriptions. */
@Service
public class EndpointService {
  private static final Pattern EVENT_TYPE = Pattern.compile("^[a-z0-9_.:-]{1,120}$");
  private static final String ALL_EVENTS = "*";

  @FunctionalInterface
  interface DeleteRaceHook {
    DeleteRaceHook NOOP = () -> {};

    void afterEndpointSoftDeleted();
  }

  private final JdbcTemplate jdbc;
  private final SecretCipher cipher;
  private final StandardWebhookSigner signer;
  private final EndpointUrlPolicy urlPolicy;
  private final FoundationSettings settings;
  private final AuditService audit;
  private final EndpointPingService pingService;
  private final TransactionRetryExecutor retryExecutor;
  private volatile DeleteRaceHook deleteRaceHook = DeleteRaceHook.NOOP;

  public EndpointService(
      JdbcTemplate jdbc,
      SecretCipher cipher,
      StandardWebhookSigner signer,
      EndpointUrlPolicy urlPolicy,
      FoundationSettings settings,
      AuditService audit,
      EndpointPingService pingService,
      TransactionRetryExecutor retryExecutor) {
    this.jdbc = jdbc;
    this.cipher = cipher;
    this.signer = signer;
    this.urlPolicy = urlPolicy;
    this.settings = settings;
    this.audit = audit;
    this.pingService = pingService;
    this.retryExecutor = retryExecutor;
  }

  void setDeleteRaceHook(DeleteRaceHook hook) {
    this.deleteRaceHook = hook == null ? DeleteRaceHook.NOOP : hook;
  }

  public record EndpointView(
      UUID id,
      String name,
      String url,
      String status,
      String disabledReason,
      boolean deleted,
      Instant createdAt,
      Instant updatedAt) {}

  public record CreatedEndpoint(EndpointView endpoint, String signingSecret) {}

  public record SubscriptionView(UUID id, String eventType, Instant createdAt) {}

  public record SecretMetadataView(
      UUID id, int keyVersion, Instant createdAt, Instant retiredAt, boolean active) {}

  public List<EndpointView> list(
      UUID workspaceId, UUID applicationId, UUID userId, boolean includeDeleted) {
    requireMember(workspaceId, userId);
    requireApplication(workspaceId, applicationId);
    String deletedClause = includeDeleted ? "" : " AND deleted_at IS NULL";
    return jdbc.query(
        "SELECT id, name, url, status, disabled_reason, deleted_at, created_at, updated_at"
            + " FROM nexora.endpoint WHERE workspace_id = ? AND application_id = ?"
            + deletedClause
            + " ORDER BY created_at, id LIMIT 100",
        EndpointService::mapEndpoint,
        workspaceId,
        applicationId);
  }

  @Transactional
  public EndpointView update(
      UUID workspaceId,
      UUID applicationId,
      UUID endpointId,
      UUID actorId,
      String rawName,
      String rawUrl) {
    requireWriter(workspaceId, actorId);
    requireApplication(workspaceId, applicationId);
    if (rawName == null && rawUrl == null) {
      throw ApiException.badRequest(
          "ENDPOINT_UPDATE_EMPTY", "Provide a new endpoint name or URL to update.");
    }
    String nextName = rawName != null ? requireName(rawName) : null;
    String nextUrl = rawUrl != null ? urlPolicy.validate(rawUrl) : null;

    EndpointView current = lockEndpoint(workspaceId, applicationId, endpointId);
    if (current.deleted()) {
      throw ApiException.conflict("ENDPOINT_DELETED", "The endpoint has been deleted.");
    }
    jdbc.update(
        "UPDATE nexora.endpoint SET name = coalesce(?, name), url = coalesce(?, url),"
            + " updated_at = now()"
            + " WHERE id = ? AND workspace_id = ? AND application_id = ? AND deleted_at IS NULL",
        nextName,
        nextUrl,
        endpointId,
        workspaceId,
        applicationId);
    audit.recordUser(
        workspaceId,
        actorId,
        "endpoint.updated",
        "endpoint",
        endpointId,
        java.util.Map.of("urlUpdated", nextUrl != null));
    return get(workspaceId, applicationId, endpointId, actorId);
  }

  public EndpointPingService.PingResult ping(
      UUID workspaceId, UUID applicationId, UUID endpointId, UUID actorId) {
    requireWriter(workspaceId, actorId);
    requireEnabledApplication(workspaceId, applicationId);
    EndpointView current = get(workspaceId, applicationId, endpointId, actorId);
    if (current.deleted()) {
      throw ApiException.conflict("ENDPOINT_DELETED", "The endpoint has been deleted.");
    }
    EndpointPingService.PingResult result =
        pingService.ping(workspaceId, applicationId, endpointId, current.url());
    java.util.Map<String, Object> metadata = new java.util.HashMap<>();
    metadata.put("reachable", result.reachable());
    metadata.put("latencyMs", result.latencyMs());
    if (result.statusCode() != null) {
      metadata.put("statusCode", result.statusCode());
    }
    if (result.errorCategory() != null) {
      metadata.put("errorCategory", result.errorCategory());
    }
    audit.recordUser(workspaceId, actorId, "endpoint.pinged", "endpoint", endpointId, metadata);
    return result;
  }

  public EndpointView getEndpoint(
      UUID workspaceId, UUID applicationId, UUID endpointId, UUID userId) {
    requireMember(workspaceId, userId);
    requireApplication(workspaceId, applicationId);
    return get(workspaceId, applicationId, endpointId, userId);
  }

  @Transactional
  public CreatedEndpoint create(
      UUID workspaceId, UUID applicationId, UUID actorId, String name, String rawUrl) {
    requireWriter(workspaceId, actorId);
    requireApplication(workspaceId, applicationId);
    String validatedUrl = urlPolicy.validate(rawUrl);
    String trimmedName = requireName(name);

    // Serialise endpoint creation per workspace so the configured cap cannot be exceeded
    // by concurrent requests (count-then-insert alone is racy).
    jdbc.queryForObject(
        "SELECT pg_advisory_xact_lock(hashtextextended(?::text, 813))",
        Object.class,
        workspaceId.toString());
    Integer existing =
        jdbc.queryForObject(
            "SELECT count(*) FROM nexora.endpoint WHERE workspace_id = ? AND deleted_at IS NULL",
            Integer.class,
            workspaceId);
    if (existing != null && existing >= settings.maxEndpointsPerWorkspace()) {
      throw ApiException.conflict(
          "ENDPOINT_LIMIT_REACHED",
          "This workspace already has the maximum of "
              + settings.maxEndpointsPerWorkspace()
              + " endpoints.");
    }

    UUID endpointId = UUID.randomUUID();
    jdbc.update(
        "INSERT INTO nexora.endpoint"
            + " (id, workspace_id, application_id, name, url, status, created_by)"
            + " VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?)",
        endpointId,
        workspaceId,
        applicationId,
        trimmedName,
        validatedUrl,
        actorId);
    String plaintextSecret = storeNewSecret(workspaceId, applicationId, endpointId, actorId);
    audit.recordUser(workspaceId, actorId, "endpoint.created", "endpoint", endpointId);
    return new CreatedEndpoint(
        get(workspaceId, applicationId, endpointId, actorId), plaintextSecret);
  }

  private static final java.util.Set<String> TARGET_STATUSES =
      java.util.Set.of("ACTIVE", "PAUSED", "DISABLED");

  private static final java.util.Map<String, java.util.Set<String>> ALLOWED_TRANSITIONS =
      java.util.Map.of(
          "ACTIVE", java.util.Set.of("PAUSED", "DISABLED"),
          "PAUSED", java.util.Set.of("ACTIVE", "DISABLED"),
          "DISABLED", java.util.Set.of("ACTIVE"));

  private static final java.util.Set<String> DISABLE_REASONS =
      java.util.Set.of("HTTP_410", "MANUAL", "SECURITY");

  @Transactional
  public EndpointView updateStatus(
      UUID workspaceId,
      UUID applicationId,
      UUID endpointId,
      UUID actorId,
      String status,
      String reason) {
    requireWriter(workspaceId, actorId);
    String target = status == null ? "" : status.trim().toUpperCase(java.util.Locale.ROOT);
    if (!TARGET_STATUSES.contains(target)) {
      throw ApiException.badRequest("ENDPOINT_STATUS_INVALID", "Unsupported endpoint status.");
    }
    EndpointView preCheck = get(workspaceId, applicationId, endpointId, actorId);
    if (preCheck.deleted()) {
      throw ApiException.conflict("ENDPOINT_DELETED", "The endpoint has been deleted.");
    }
    if ("ACTIVE".equals(target) && "DISABLED".equals(preCheck.status())) {
      // Bounded SSRF/DNS revalidation before locking and reactivating a disabled endpoint.
      urlPolicy.validate(preCheck.url());
    }

    EndpointView current = lockEndpoint(workspaceId, applicationId, endpointId);
    if (current.deleted()) {
      throw ApiException.conflict("ENDPOINT_DELETED", "The endpoint has been deleted.");
    }
    if (!target.equals(current.status())
        && !ALLOWED_TRANSITIONS
            .getOrDefault(current.status(), java.util.Set.of())
            .contains(target)) {
      throw ApiException.conflict(
          "ENDPOINT_TRANSITION_INVALID",
          "An endpoint cannot move from " + current.status() + " to " + target + ".");
    }
    if ("ACTIVE".equals(target)
        && "DISABLED".equals(current.status())
        && !preCheck.url().equals(current.url())) {
      urlPolicy.validate(current.url());
    }
    String disableReason = target.equals("DISABLED") ? requireDisableReason(reason) : null;
    jdbc.update(
        "UPDATE nexora.endpoint SET status = ?, disabled_reason = ?, updated_at = now()"
            + " WHERE id = ? AND workspace_id = ? AND application_id = ? AND deleted_at IS NULL",
        target,
        disableReason,
        endpointId,
        workspaceId,
        applicationId);
    if ("ACTIVE".equals(target) && current.disabledReason() != null) {
      audit.recordUser(
          workspaceId,
          actorId,
          "endpoint.status.active",
          "endpoint",
          endpointId,
          java.util.Map.of("previousDisabledReason", current.disabledReason()));
    } else {
      audit.recordUser(
          workspaceId,
          actorId,
          "endpoint.status." + target.toLowerCase(java.util.Locale.ROOT),
          "endpoint",
          endpointId);
    }
    return get(workspaceId, applicationId, endpointId, actorId);
  }

  /**
   * The disabled_reason column is constrained by V4 to the categories HTTP_410, MANUAL and
   * SECURITY. Free text is never persisted there; anything else is rejected rather than coerced.
   */
  private String requireDisableReason(String reason) {
    String normalized = reason == null ? "" : reason.trim().toUpperCase(java.util.Locale.ROOT);
    if (normalized.isEmpty()) {
      throw ApiException.badRequest(
          "ENDPOINT_DISABLE_REASON_REQUIRED",
          "Disabling an endpoint requires reason HTTP_410, MANUAL or SECURITY.");
    }
    if (!DISABLE_REASONS.contains(normalized)) {
      throw ApiException.badRequest(
          "ENDPOINT_DISABLE_REASON_INVALID",
          "Disable reasons are limited to HTTP_410, MANUAL or SECURITY.");
    }
    return normalized;
  }

  public EndpointView delete(UUID workspaceId, UUID applicationId, UUID endpointId, UUID actorId) {
    requireWriter(workspaceId, actorId);
    return retryExecutor.execute(
        () -> deleteInTransaction(workspaceId, applicationId, endpointId, actorId));
  }

  private EndpointView deleteInTransaction(
      UUID workspaceId, UUID applicationId, UUID endpointId, UUID actorId) {
    requireApplicationForShare(workspaceId, applicationId);
    EndpointView current = lockEndpoint(workspaceId, applicationId, endpointId);
    if (current.deleted()) {
      return current;
    }
    jdbc.update(
        "UPDATE nexora.endpoint SET status = 'DELETED', disabled_reason = NULL,"
            + " deleted_at = clock_timestamp(), updated_at = clock_timestamp()"
            + " WHERE id = ? AND workspace_id = ? AND application_id = ? AND deleted_at IS NULL",
        endpointId,
        workspaceId,
        applicationId);
    deleteRaceHook.afterEndpointSoftDeleted();
    List<UUID> pendingIds =
        jdbc.queryForList(
            """
            SELECT id
              FROM nexora.delivery
             WHERE endpoint_id = ?
               AND workspace_id = ?
               AND application_id = ?
               AND status = 'PENDING'
             ORDER BY id ASC
             FOR UPDATE
            """,
            UUID.class,
            endpointId,
            workspaceId,
            applicationId);
    int terminatedPending = 0;
    if (!pendingIds.isEmpty()) {
      terminatedPending =
          jdbc.update(
              con -> {
                var ps =
                    con.prepareStatement(
                        """
                        UPDATE nexora.delivery
                           SET status = 'FAILED',
                               terminal_reason = 'ENDPOINT_DELETED',
                               next_attempt_at = NULL,
                               updated_at = clock_timestamp()
                         WHERE id = ANY(?)
                           AND workspace_id = ?
                           AND application_id = ?
                           AND status = 'PENDING'
                        """);
                ps.setArray(1, con.createArrayOf("uuid", pendingIds.toArray()));
                ps.setObject(2, workspaceId);
                ps.setObject(3, applicationId);
                return ps;
              });
    }
    audit.recordUser(
        workspaceId,
        actorId,
        "endpoint.deleted",
        "endpoint",
        endpointId,
        Map.of("terminatedPendingDeliveries", terminatedPending));
    return get(workspaceId, applicationId, endpointId, actorId);
  }

  @Transactional
  public String rotateSecret(UUID workspaceId, UUID applicationId, UUID endpointId, UUID actorId) {
    requireWriter(workspaceId, actorId);
    requireApplication(workspaceId, applicationId);
    EndpointView current = lockEndpoint(workspaceId, applicationId, endpointId);
    if (current.deleted()) {
      throw ApiException.conflict("ENDPOINT_DELETED", "The endpoint has been deleted.");
    }
    String plaintextSecret = storeNewSecret(workspaceId, applicationId, endpointId, actorId);
    audit.recordUser(workspaceId, actorId, "endpoint.secret.rotated", "endpoint", endpointId);
    return plaintextSecret;
  }

  public List<SubscriptionView> listSubscriptions(
      UUID workspaceId, UUID applicationId, UUID endpointId, UUID userId) {
    requireMember(workspaceId, userId);
    get(workspaceId, applicationId, endpointId, userId);
    return jdbc.query(
        "SELECT id, event_type, created_at FROM nexora.subscription"
            + " WHERE endpoint_id = ? ORDER BY created_at, id LIMIT 100",
        (rs, i) ->
            new SubscriptionView(
                rs.getObject("id", UUID.class),
                rs.getString("event_type"),
                rs.getTimestamp("created_at").toInstant()),
        endpointId);
  }

  @Transactional
  public SubscriptionView addSubscription(
      UUID workspaceId, UUID applicationId, UUID endpointId, UUID actorId, String eventType) {
    requireWriter(workspaceId, actorId);
    get(workspaceId, applicationId, endpointId, actorId);
    String normalized = requireEventType(eventType);
    UUID id = UUID.randomUUID();
    int inserted =
        jdbc.update(
            "INSERT INTO nexora.subscription"
                + " (id, workspace_id, application_id, endpoint_id, event_type)"
                + " VALUES (?, ?, ?, ?, ?) ON CONFLICT (endpoint_id, event_type) DO NOTHING",
            id,
            workspaceId,
            applicationId,
            endpointId,
            normalized);
    if (inserted == 0) {
      throw ApiException.conflict(
          "SUBSCRIPTION_EXISTS", "The endpoint already subscribes to this event type.");
    }
    audit.recordUser(workspaceId, actorId, "subscription.created", "endpoint", endpointId);
    Instant createdAt =
        jdbc.queryForObject(
                "SELECT created_at FROM nexora.subscription WHERE id = ?",
                java.sql.Timestamp.class,
                id)
            .toInstant();
    return new SubscriptionView(id, normalized, createdAt);
  }

  @Transactional
  public void removeSubscription(
      UUID workspaceId, UUID applicationId, UUID endpointId, UUID actorId, UUID subscriptionId) {
    requireWriter(workspaceId, actorId);
    get(workspaceId, applicationId, endpointId, actorId);
    int removed =
        jdbc.update(
            "DELETE FROM nexora.subscription WHERE id = ? AND endpoint_id = ?",
            subscriptionId,
            endpointId);
    if (removed == 0) {
      throw ApiException.notFound("SUBSCRIPTION_NOT_FOUND", "No such subscription.");
    }
    audit.recordUser(workspaceId, actorId, "subscription.deleted", "endpoint", endpointId);
  }

  public List<SecretMetadataView> listSecrets(
      UUID workspaceId, UUID applicationId, UUID endpointId, UUID userId) {
    requireMember(workspaceId, userId);
    requireApplication(workspaceId, applicationId);
    get(workspaceId, applicationId, endpointId, userId);
    return jdbc.query(
        """
        SELECT id, key_version, created_at, retired_at
        FROM nexora.endpoint_secret
        WHERE endpoint_id = ? AND workspace_id = ? AND application_id = ?
        ORDER BY created_at DESC, id DESC
        LIMIT 100
        """,
        (rs, i) -> {
          java.sql.Timestamp retired = rs.getTimestamp("retired_at");
          return new SecretMetadataView(
              rs.getObject("id", UUID.class),
              rs.getInt("key_version"),
              rs.getTimestamp("created_at").toInstant(),
              retired == null ? null : retired.toInstant(),
              retired == null);
        },
        endpointId,
        workspaceId,
        applicationId);
  }

  @Transactional
  public SecretMetadataView retireSecret(
      UUID workspaceId, UUID applicationId, UUID endpointId, UUID secretId, UUID actorId) {
    requireWriter(workspaceId, actorId);
    requireApplication(workspaceId, applicationId);
    EndpointView endpoint = lockEndpoint(workspaceId, applicationId, endpointId);
    if (endpoint.deleted()) {
      throw ApiException.conflict("ENDPOINT_DELETED", "The endpoint has been deleted.");
    }
    List<SecretMetadataView> found =
        jdbc.query(
            """
            SELECT id, key_version, created_at, retired_at
            FROM nexora.endpoint_secret
            WHERE id = ? AND endpoint_id = ? AND workspace_id = ? AND application_id = ?
            FOR UPDATE
            """,
            (rs, i) -> {
              java.sql.Timestamp retired = rs.getTimestamp("retired_at");
              return new SecretMetadataView(
                  rs.getObject("id", UUID.class),
                  rs.getInt("key_version"),
                  rs.getTimestamp("created_at").toInstant(),
                  retired == null ? null : retired.toInstant(),
                  retired == null);
            },
            secretId,
            endpointId,
            workspaceId,
            applicationId);
    if (found.isEmpty()) {
      throw ApiException.notFound("SECRET_NOT_FOUND", "No such signing secret.");
    }
    SecretMetadataView target = found.get(0);
    if (!target.active()) {
      throw ApiException.conflict(
          "SECRET_ALREADY_RETIRED", "This signing secret is already retired.");
    }
    Integer remainingActive =
        jdbc.queryForObject(
            """
            SELECT count(*)
            FROM nexora.endpoint_secret
            WHERE endpoint_id = ? AND workspace_id = ? AND application_id = ?
              AND retired_at IS NULL AND id <> ?
            """,
            Integer.class,
            endpointId,
            workspaceId,
            applicationId,
            secretId);
    if (remainingActive == null || remainingActive < 1) {
      throw ApiException.conflict(
          "LAST_ACTIVE_SECRET",
          "Cannot retire the last active signing secret of an endpoint. Rotate first.");
    }
    SecretMetadataView updated =
        jdbc.queryForObject(
            """
            UPDATE nexora.endpoint_secret
            SET retired_at = clock_timestamp()
            WHERE id = ? AND endpoint_id = ? AND workspace_id = ? AND application_id = ?
            RETURNING id, key_version, created_at, retired_at
            """,
            (rs, i) -> {
              java.sql.Timestamp retired = rs.getTimestamp("retired_at");
              return new SecretMetadataView(
                  rs.getObject("id", UUID.class),
                  rs.getInt("key_version"),
                  rs.getTimestamp("created_at").toInstant(),
                  retired == null ? null : retired.toInstant(),
                  retired == null);
            },
            secretId,
            endpointId,
            workspaceId,
            applicationId);
    audit.recordUser(
        workspaceId,
        actorId,
        "endpoint.secret.retired",
        "endpoint",
        endpointId,
        java.util.Map.of("secretId", secretId.toString()));
    return updated;
  }

  EndpointView get(UUID workspaceId, UUID applicationId, UUID endpointId, UUID userId) {
    List<EndpointView> rows =
        jdbc.query(
            "SELECT id, name, url, status, disabled_reason, deleted_at, created_at, updated_at"
                + " FROM nexora.endpoint WHERE id = ? AND workspace_id = ? AND application_id = ?",
            EndpointService::mapEndpoint,
            endpointId,
            workspaceId,
            applicationId);
    if (rows.isEmpty()) {
      throw ApiException.notFound("ENDPOINT_NOT_FOUND", "No such endpoint.");
    }
    return rows.get(0);
  }

  private EndpointView lockEndpoint(UUID workspaceId, UUID applicationId, UUID endpointId) {
    List<EndpointView> rows =
        jdbc.query(
            "SELECT id, name, url, status, disabled_reason, deleted_at, created_at, updated_at"
                + " FROM nexora.endpoint WHERE id = ? AND workspace_id = ? AND application_id = ? FOR UPDATE",
            EndpointService::mapEndpoint,
            endpointId,
            workspaceId,
            applicationId);
    if (rows.isEmpty()) {
      throw ApiException.notFound("ENDPOINT_NOT_FOUND", "No such endpoint.");
    }
    return rows.get(0);
  }

  private static EndpointView mapEndpoint(java.sql.ResultSet rs, int rowNum)
      throws java.sql.SQLException {
    return new EndpointView(
        rs.getObject("id", UUID.class),
        rs.getString("name"),
        rs.getString("url"),
        rs.getString("status"),
        rs.getString("disabled_reason"),
        rs.getTimestamp("deleted_at") != null,
        rs.getTimestamp("created_at").toInstant(),
        rs.getTimestamp("updated_at").toInstant());
  }

  private String storeNewSecret(
      UUID workspaceId, UUID applicationId, UUID endpointId, UUID actorId) {
    String plaintext = signer.generateSecret();
    SecretCipher.Sealed sealed = cipher.seal(plaintext.getBytes(StandardCharsets.UTF_8));
    Integer nextVersion =
        jdbc.queryForObject(
            "SELECT coalesce(max(key_version), 0) + 1 FROM nexora.endpoint_secret WHERE endpoint_id = ?",
            Integer.class,
            endpointId);
    jdbc.update(
        "INSERT INTO nexora.endpoint_secret"
            + " (workspace_id, application_id, endpoint_id, key_version, encryption_key_version, nonce, ciphertext, created_by)"
            + " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        workspaceId,
        applicationId,
        endpointId,
        nextVersion,
        sealed.keyVersion(),
        sealed.nonce(),
        sealed.ciphertext(),
        actorId);
    return plaintext;
  }

  private void requireApplication(UUID workspaceId, UUID applicationId) {
    Integer found =
        jdbc.queryForObject(
            "SELECT count(*) FROM nexora.application WHERE id = ? AND workspace_id = ?",
            Integer.class,
            applicationId,
            workspaceId);
    if (found == null || found == 0) {
      throw ApiException.notFound("APPLICATION_NOT_FOUND", "No such application.");
    }
  }

  private void requireEnabledApplication(UUID workspaceId, UUID applicationId) {
    List<Boolean> states =
        jdbc.queryForList(
            "SELECT enabled FROM nexora.application WHERE id = ? AND workspace_id = ?",
            Boolean.class,
            applicationId,
            workspaceId);
    if (states.isEmpty()) {
      throw ApiException.notFound("APPLICATION_NOT_FOUND", "No such application.");
    }
    if (!Boolean.TRUE.equals(states.get(0))) {
      throw ApiException.conflict(
          "APPLICATION_DISABLED", "This application is disabled and cannot run Test Ping.");
    }
  }

  private void requireApplicationForShare(UUID workspaceId, UUID applicationId) {
    List<Boolean> states =
        jdbc.queryForList(
            "SELECT enabled FROM nexora.application WHERE id = ? AND workspace_id = ? FOR SHARE",
            Boolean.class,
            applicationId,
            workspaceId);
    if (states.isEmpty()) {
      throw ApiException.notFound("APPLICATION_NOT_FOUND", "No such application.");
    }
  }

  private String requireRole(UUID workspaceId, UUID userId) {
    List<String> roles =
        jdbc.queryForList(
            "SELECT role FROM nexora.workspace_member WHERE workspace_id = ? AND user_id = ?",
            String.class,
            workspaceId,
            userId);
    if (roles.isEmpty()) {
      throw ApiException.notFound(
          "WORKSPACE_NOT_FOUND", "No workspace is visible to you under this id.");
    }
    return roles.get(0);
  }

  private void requireMember(UUID workspaceId, UUID userId) {
    requireRole(workspaceId, userId);
  }

  private void requireWriter(UUID workspaceId, UUID userId) {
    String role = requireRole(workspaceId, userId);
    if (!role.equals("OWNER") && !role.equals("MAINTAINER")) {
      throw ApiException.forbidden(
          "WRITE_REQUIRES_MAINTAINER", "This action requires MAINTAINER or OWNER.");
    }
  }

  private String requireName(String name) {
    String trimmed = name == null ? "" : name.trim();
    if (trimmed.length() < 3 || trimmed.length() > 120) {
      throw ApiException.badRequest(
          "ENDPOINT_NAME_INVALID", "Endpoint names must be between 3 and 120 characters.");
    }
    return trimmed;
  }

  private String requireEventType(String eventType) {
    String trimmed = eventType == null ? "" : eventType.trim();
    if (!trimmed.equals(ALL_EVENTS) && !EVENT_TYPE.matcher(trimmed).matches()) {
      throw ApiException.badRequest(
          "SUBSCRIPTION_EVENT_TYPE_INVALID",
          "Event types are lowercase letters, digits and _.-: (max 120), or '*'.");
    }
    return trimmed;
  }
}

package dev.vouchwire.api.foundation;

import dev.vouchwire.api.shared.api.ApiException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Application-bound machine credentials. Only a SHA-256 hash is stored; plaintext is shown once.
 */
@Service
public class ApiKeyService {
  private static final String PREFIX_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

  private final JdbcTemplate jdbc;
  private final AuditService audit;
  private final SecureRandom random = new SecureRandom();

  public ApiKeyService(JdbcTemplate jdbc, AuditService audit) {
    this.jdbc = jdbc;
    this.audit = audit;
  }

  public record ApiKeyView(
      UUID id,
      String name,
      String prefix,
      Instant createdAt,
      Instant lastUsedAt,
      Instant revokedAt,
      UUID replacedByKeyId) {}

  public record CreatedApiKey(ApiKeyView key, String plaintextKey) {}

  public record Principal(UUID apiKeyId, UUID workspaceId, UUID applicationId) {}

  @Transactional
  public CreatedApiKey create(UUID workspaceId, UUID applicationId, UUID actorId, String name) {
    String displayName = requireName(name);
    requireOwner(workspaceId, actorId);
    requireApplication(workspaceId, applicationId);
    String prefix = randomPrefix();
    String plaintext = prefix + "." + randomSecret();
    UUID id = UUID.randomUUID();
    jdbc.update(
        """
        INSERT INTO nexora.api_key
          (id, workspace_id, application_id, name, key_prefix, key_hash, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        id,
        workspaceId,
        applicationId,
        displayName,
        prefix,
        sha256Hex(plaintext),
        actorId);
    audit.recordUser(workspaceId, actorId, "api_key.created", "api_key", id);
    return new CreatedApiKey(find(workspaceId, applicationId, id), plaintext);
  }

  @Transactional
  public CreatedApiKey rotate(UUID workspaceId, UUID applicationId, UUID keyId, UUID actorId) {
    requireOwner(workspaceId, actorId);
    ApiKeyView current = find(workspaceId, applicationId, keyId);
    if (current.revokedAt() != null) {
      throw ApiException.conflict("API_KEY_REVOKED", "A revoked API key cannot be rotated.");
    }
    CreatedApiKey replacement = create(workspaceId, applicationId, actorId, current.name());
    jdbc.update(
        """
        UPDATE nexora.api_key
           SET revoked_at = now(), replaced_by_key_id = ?
         WHERE workspace_id = ? AND application_id = ? AND id = ? AND revoked_at IS NULL
        """,
        replacement.key().id(),
        workspaceId,
        applicationId,
        keyId);
    audit.recordUser(workspaceId, actorId, "api_key.rotated", "api_key", keyId);
    return replacement;
  }

  @Transactional
  public ApiKeyView revoke(UUID workspaceId, UUID applicationId, UUID keyId, UUID actorId) {
    requireOwner(workspaceId, actorId);
    int updated =
        jdbc.update(
            """
            UPDATE nexora.api_key
               SET revoked_at = now()
             WHERE workspace_id = ? AND application_id = ? AND id = ? AND revoked_at IS NULL
            """,
            workspaceId,
            applicationId,
            keyId);
    ApiKeyView existing = find(workspaceId, applicationId, keyId);
    if (updated > 0) {
      audit.recordUser(workspaceId, actorId, "api_key.revoked", "api_key", keyId);
    }
    return existing;
  }

  public List<ApiKeyView> list(UUID workspaceId, UUID applicationId) {
    requireApplication(workspaceId, applicationId);
    return jdbc.query(
        """
        SELECT id, name, key_prefix, created_at, last_used_at, revoked_at, replaced_by_key_id
          FROM nexora.api_key
         WHERE workspace_id = ? AND application_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT 100
        """,
        (rs, rowNum) -> view(rs),
        workspaceId,
        applicationId);
  }

  /**
   * Resolves and verifies a presented key without writing {@code last_used_at} so rate-limited
   * calls cannot amplify database writes prior to budget enforcement.
   */
  @Transactional(readOnly = true)
  public Principal resolve(String presentedKey) {
    boolean supportedPrefix =
        presentedKey != null
            && (presentedKey.startsWith("vwk_live_") || presentedKey.startsWith("nxk_live_"));
    if (!supportedPrefix || !presentedKey.contains(".")) {
      throw ApiException.unauthorized("API_KEY_INVALID", "A valid API key is required.");
    }
    String prefix = presentedKey.substring(0, presentedKey.indexOf('.'));
    String presentedHash = sha256Hex(presentedKey);
    List<KeyRow> candidates =
        jdbc.query(
            """
            SELECT id, workspace_id, application_id, key_hash
              FROM nexora.api_key
             WHERE key_prefix = ? AND revoked_at IS NULL
            """,
            (rs, rowNum) ->
                new KeyRow(
                    rs.getObject("id", UUID.class),
                    rs.getObject("workspace_id", UUID.class),
                    rs.getObject("application_id", UUID.class),
                    rs.getString("key_hash")),
            prefix);
    for (KeyRow candidate : candidates) {
      if (constantTimeEquals(candidate.keyHash(), presentedHash)) {
        return new Principal(candidate.id(), candidate.workspaceId(), candidate.applicationId());
      }
    }
    throw ApiException.unauthorized("API_KEY_INVALID", "A valid API key is required.");
  }

  /** Records last-used timestamp once an API key request passes ingress budgets. */
  @Transactional
  public void touchLastUsed(UUID apiKeyId) {
    jdbc.update("UPDATE nexora.api_key SET last_used_at = now() WHERE id = ?", apiKeyId);
  }

  /** Resolves a presented key to its application principal and updates {@code last_used_at}. */
  @Transactional
  public Principal authenticate(String presentedKey) {
    Principal principal = resolve(presentedKey);
    touchLastUsed(principal.apiKeyId());
    return principal;
  }

  public String requireRole(UUID workspaceId, UUID userId) {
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

  public void requireWriter(UUID workspaceId, UUID userId) {
    String role = requireRole(workspaceId, userId);
    if (!"OWNER".equals(role) && !"MAINTAINER".equals(role)) {
      throw ApiException.forbidden(
          "WORKSPACE_WRITE_DENIED", "This action requires the OWNER or MAINTAINER role.");
    }
  }

  /** API keys are machine credentials: only the workspace OWNER may manage them. */
  public void requireOwner(UUID workspaceId, UUID userId) {
    String role = requireRole(workspaceId, userId);
    if (!"OWNER".equals(role)) {
      throw ApiException.forbidden(
          "WORKSPACE_OWNER_REQUIRED", "This action requires the OWNER role.");
    }
  }

  private ApiKeyView find(UUID workspaceId, UUID applicationId, UUID keyId) {
    List<ApiKeyView> rows =
        jdbc.query(
            """
            SELECT id, name, key_prefix, created_at, last_used_at, revoked_at, replaced_by_key_id
              FROM nexora.api_key
             WHERE workspace_id = ? AND application_id = ? AND id = ?
            """,
            (rs, rowNum) -> view(rs),
            workspaceId,
            applicationId,
            keyId);
    if (rows.isEmpty()) {
      throw ApiException.notFound("API_KEY_NOT_FOUND", "API key was not found.");
    }
    return rows.get(0);
  }

  private static ApiKeyView view(java.sql.ResultSet rs) throws java.sql.SQLException {
    java.sql.Timestamp lastUsed = rs.getTimestamp("last_used_at");
    java.sql.Timestamp revoked = rs.getTimestamp("revoked_at");
    return new ApiKeyView(
        rs.getObject("id", UUID.class),
        rs.getString("name"),
        rs.getString("key_prefix"),
        rs.getTimestamp("created_at").toInstant(),
        lastUsed == null ? null : lastUsed.toInstant(),
        revoked == null ? null : revoked.toInstant(),
        rs.getObject("replaced_by_key_id", UUID.class));
  }

  private void requireApplication(UUID workspaceId, UUID applicationId) {
    Integer count =
        jdbc.queryForObject(
            "SELECT COUNT(*) FROM nexora.application WHERE id = ? AND workspace_id = ?",
            Integer.class,
            applicationId,
            workspaceId);
    if (count == null || count == 0) {
      throw ApiException.notFound(
          "APPLICATION_NOT_FOUND", "Application was not found in this workspace.");
    }
  }

  /** Mirrors the database CHECK: 3-120 characters, no leading or trailing space. */
  private static String requireName(String name) {
    String trimmed = name == null ? "" : name.trim();
    if (trimmed.length() < 3 || trimmed.length() > 120) {
      throw ApiException.badRequest(
          "API_KEY_NAME_INVALID", "API key name must be between 3 and 120 characters.", List.of());
    }
    return trimmed;
  }

  private String randomPrefix() {
    StringBuilder builder = new StringBuilder("vwk_live_");
    for (int i = 0; i < 8; i++) {
      builder.append(PREFIX_ALPHABET.charAt(random.nextInt(PREFIX_ALPHABET.length())));
    }
    return builder.toString();
  }

  private String randomSecret() {
    byte[] bytes = new byte[32];
    random.nextBytes(bytes);
    StringBuilder builder = new StringBuilder();
    for (byte b : bytes) {
      builder.append(Character.forDigit((b >> 4) & 0xF, 16));
      builder.append(Character.forDigit(b & 0xF, 16));
    }
    return builder.toString();
  }

  private record KeyRow(UUID id, UUID workspaceId, UUID applicationId, String keyHash) {}

  private static String sha256Hex(String value) {
    try {
      MessageDigest digest = MessageDigest.getInstance("SHA-256");
      byte[] hash = digest.digest(value.getBytes(StandardCharsets.UTF_8));
      StringBuilder hex = new StringBuilder(hash.length * 2);
      for (byte b : hash) {
        hex.append(Character.forDigit((b >> 4) & 0xF, 16));
        hex.append(Character.forDigit(b & 0xF, 16));
      }
      return hex.toString();
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException("SHA-256 is unavailable", e);
    }
  }

  private static boolean constantTimeEquals(String left, String right) {
    return MessageDigest.isEqual(
        left.getBytes(StandardCharsets.UTF_8), right.getBytes(StandardCharsets.UTF_8));
  }
}

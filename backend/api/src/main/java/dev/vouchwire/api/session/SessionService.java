package dev.vouchwire.api.session;

import dev.vouchwire.api.identity.UserAccount;
import dev.vouchwire.api.shared.security.AuthProperties;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Database-backed browser sessions (ADR-0005). The raw token reaches only the HttpOnly cookie; the
 * system of record stores its SHA-256 digest. Expiry is dual: an absolute wall fixed at creation
 * and an idle window refreshed on verified use. Revocation is a hard delete.
 */
@Service
public class SessionService {

  public record IssuedSession(String rawToken, UUID sessionId, Instant expiresAt) {}

  private record StoredSession(
      UUID sessionId,
      UUID userId,
      String username,
      Instant expiresAt,
      Instant lastSeenAt,
      Instant createdAt) {}

  private static final int MAX_ACTIVE_SESSIONS_PER_USER = 10;
  private static final int EXPIRED_PURGE_BATCH_SIZE = 250;
  private static final SecureRandom RANDOM = new SecureRandom();

  private final JdbcTemplate jdbcTemplate;
  private final AuthProperties authProperties;

  public SessionService(JdbcTemplate jdbcTemplate, AuthProperties authProperties) {
    this.jdbcTemplate = jdbcTemplate;
    this.authProperties = authProperties;
  }

  /** Creates a new session row and returns the one raw token that will ever exist for it. */
  @Transactional
  public IssuedSession issue(UserAccount user) {
    byte[] buffer = new byte[32];
    RANDOM.nextBytes(buffer);
    String rawToken = HexFormat.of().formatHex(buffer);
    Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
    Instant idleCutoff = now.minus(authProperties.sessionIdleMinutes(), ChronoUnit.MINUTES);
    // Serialize per-user session issuance cleanly, purge expired rows in bounded batches, and
    // evict the oldest active sessions if the concurrent session cap is reached (NX-DEF-004).
    jdbcTemplate.query(
        "SELECT 1 FROM nexora.user_account WHERE id = ? FOR UPDATE", rs -> {}, user.id());
    jdbcTemplate.update(
        """
        DELETE FROM nexora.user_session
        WHERE id IN (
            SELECT id
            FROM nexora.user_session
            WHERE expires_at <= ? OR last_seen_at <= ?
            LIMIT ?
        )
        """,
        Timestamp.from(now),
        Timestamp.from(idleCutoff),
        EXPIRED_PURGE_BATCH_SIZE);
    jdbcTemplate.update(
        """
        DELETE FROM nexora.user_session
        WHERE id IN (
            SELECT id
            FROM nexora.user_session
            WHERE user_id = ?
            ORDER BY created_at DESC, id DESC
            OFFSET ?
        )
        """,
        user.id(),
        MAX_ACTIVE_SESSIONS_PER_USER - 1);

    Instant expiresAt = now.plus(authProperties.sessionAbsoluteHours(), ChronoUnit.HOURS);
    return jdbcTemplate.queryForObject(
        """
        INSERT INTO nexora.user_session (user_id, token_hash, expires_at, last_seen_at, created_at)
        VALUES (?, ?, ?, ?, ?)
        RETURNING id, expires_at
        """,
        (rs, rowNum) -> new IssuedSession(rawToken, rs.getObject(1, UUID.class), instant(rs, 2)),
        user.id(),
        sha256Hex(rawToken),
        Timestamp.from(expiresAt),
        Timestamp.from(now),
        Timestamp.from(now));
  }

  /**
   * Resolves a raw token to its authenticated principal. Expired sessions are deleted here rather
   * than left behind; the caller receives an empty result and the request stays anonymous.
   */
  @Transactional
  public Optional<AuthenticatedUser> verify(String rawToken) {
    if (rawToken == null || !rawToken.matches("^[0-9a-f]{64}$")) {
      return Optional.empty();
    }
    Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
    Optional<StoredSession> stored =
        jdbcTemplate
            .query(
                """
                SELECT s.id, s.user_id, u.username, s.expires_at, s.last_seen_at, s.created_at
                FROM nexora.user_session s
                JOIN nexora.user_account u ON u.id = s.user_id
                WHERE s.token_hash = ?
                """,
                (rs, rowNum) ->
                    new StoredSession(
                        rs.getObject("id", UUID.class),
                        rs.getObject("user_id", UUID.class),
                        rs.getString("username"),
                        instant(rs, 4),
                        instant(rs, 5),
                        instant(rs, 6)),
                sha256Hex(rawToken))
            .stream()
            .findFirst();
    if (stored.isEmpty()) {
      return Optional.empty();
    }
    StoredSession session = stored.get();
    Instant idleDeadline =
        session.lastSeenAt().plus(authProperties.sessionIdleMinutes(), ChronoUnit.MINUTES);
    if (now.isAfter(session.expiresAt()) || now.isAfter(idleDeadline)) {
      revoke(session.sessionId());
      return Optional.empty();
    }
    jdbcTemplate.update(
        "UPDATE nexora.user_session SET last_seen_at = ? WHERE id = ?",
        Timestamp.from(now),
        session.sessionId());
    return Optional.of(
        new AuthenticatedUser(
            session.userId(), session.username(), session.sessionId(), session.expiresAt()));
  }

  @Transactional
  public void revoke(UUID sessionId) {
    jdbcTemplate.update("DELETE FROM nexora.user_session WHERE id = ?", sessionId);
  }

  private static Instant instant(ResultSet rs, int column) throws SQLException {
    return rs.getTimestamp(column).toInstant();
  }

  private static String sha256Hex(String rawToken) {
    try {
      MessageDigest digest = MessageDigest.getInstance("SHA-256");
      return HexFormat.of().formatHex(digest.digest(rawToken.getBytes(StandardCharsets.UTF_8)));
    } catch (NoSuchAlgorithmException unreachable) {
      throw new IllegalStateException(unreachable);
    }
  }
}

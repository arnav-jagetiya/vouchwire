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
import java.util.List;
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

  @FunctionalInterface
  interface VerifyRaceHook {
    VerifyRaceHook NOOP = willTouch -> {};

    void afterInitialLookup(boolean willTouch);
  }

  private record InitialSessionLookup(
      UUID sessionId,
      UUID userId,
      String username,
      Instant expiresAt,
      boolean absValid,
      boolean idleValid,
      boolean needsTouch) {}

  private static final int MAX_ACTIVE_SESSIONS_PER_USER = 10;
  private static final int EXPIRED_PURGE_BATCH_SIZE = 250;
  private static final SecureRandom RANDOM = new SecureRandom();

  private final JdbcTemplate jdbcTemplate;
  private final AuthProperties authProperties;
  private volatile VerifyRaceHook verifyRaceHook = VerifyRaceHook.NOOP;

  public SessionService(JdbcTemplate jdbcTemplate, AuthProperties authProperties) {
    this.jdbcTemplate = jdbcTemplate;
    this.authProperties = authProperties;
  }

  void setVerifyRaceHook(VerifyRaceHook hook) {
    this.verifyRaceHook = hook == null ? VerifyRaceHook.NOOP : hook;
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
   * Resolves a raw token to its authenticated principal. Uses PostgreSQL {@code clock_timestamp()}
   * and independent {@code READ COMMITTED} statements so neither the throttled no-update branch nor
   * the conditional {@code last_seen_at} update branch can authenticate a session after
   * idle/absolute expiry or concurrent logout.
   */
  public Optional<AuthenticatedUser> verify(String rawToken) {
    if (rawToken == null || !rawToken.matches("^[0-9a-f]{64}$")) {
      return Optional.empty();
    }
    int idleMinutes = authProperties.sessionIdleMinutes();
    long throttleSeconds = authProperties.sessionActivityUpdateInterval().toSeconds();

    Optional<InitialSessionLookup> initialOpt =
        jdbcTemplate
            .query(
                """
                SELECT s.id, s.user_id, u.username, s.expires_at,
                       (clock_timestamp() <= s.expires_at) AS abs_valid,
                       (clock_timestamp() <= s.last_seen_at + (? * interval '1 minute')) AS idle_valid,
                       (? = 0 OR s.last_seen_at <= clock_timestamp() - (? * interval '1 second')) AS needs_touch
                  FROM nexora.user_session s
                  JOIN nexora.user_account u ON u.id = s.user_id
                 WHERE s.token_hash = ?
                """,
                (rs, rowNum) ->
                    new InitialSessionLookup(
                        rs.getObject("id", UUID.class),
                        rs.getObject("user_id", UUID.class),
                        rs.getString("username"),
                        instant(rs, 4),
                        rs.getBoolean("abs_valid"),
                        rs.getBoolean("idle_valid"),
                        rs.getBoolean("needs_touch")),
                idleMinutes,
                throttleSeconds,
                throttleSeconds,
                sha256Hex(rawToken))
            .stream()
            .findFirst();
    if (initialOpt.isEmpty()) {
      return Optional.empty();
    }
    InitialSessionLookup lookup = initialOpt.get();
    if (!lookup.absValid() || !lookup.idleValid()) {
      deleteIfExpired(lookup.sessionId(), idleMinutes);
      return Optional.empty();
    }

    verifyRaceHook.afterInitialLookup(lookup.needsTouch());

    if (lookup.needsTouch()) {
      List<Instant> touchedExpiresAt =
          jdbcTemplate.query(
              """
              UPDATE nexora.user_session
                 SET last_seen_at = clock_timestamp()
               WHERE id = ?
                 AND clock_timestamp() <= expires_at
                 AND clock_timestamp() <= last_seen_at + (? * interval '1 minute')
                 AND (? = 0 OR last_seen_at <= clock_timestamp() - (? * interval '1 second'))
              RETURNING expires_at
              """,
              (rs, rowNum) -> instant(rs, 1),
              lookup.sessionId(),
              idleMinutes,
              throttleSeconds,
              throttleSeconds);
      if (!touchedExpiresAt.isEmpty()) {
        return Optional.of(
            new AuthenticatedUser(
                lookup.userId(), lookup.username(), lookup.sessionId(), touchedExpiresAt.get(0)));
      }
      // Either a concurrent request refreshed last_seen_at ahead of us, or the session expired /
      // was logged out in the window between SELECT and UPDATE. Fall through to decision check.
    }

    record DecisionState(Instant expiresAt, boolean stillValid) {}
    Optional<DecisionState> decision =
        jdbcTemplate
            .query(
                """
                SELECT expires_at,
                       (clock_timestamp() <= expires_at
                        AND clock_timestamp() <= last_seen_at + (? * interval '1 minute')) AS still_valid
                  FROM nexora.user_session
                 WHERE id = ?
                """,
                (rs, rowNum) -> new DecisionState(instant(rs, 1), rs.getBoolean("still_valid")),
                idleMinutes,
                lookup.sessionId())
            .stream()
            .findFirst();
    if (decision.isEmpty()) {
      return Optional.empty();
    }
    if (!decision.get().stillValid()) {
      deleteIfExpired(lookup.sessionId(), idleMinutes);
      return Optional.empty();
    }
    return Optional.of(
        new AuthenticatedUser(
            lookup.userId(), lookup.username(), lookup.sessionId(), decision.get().expiresAt()));
  }

  private void deleteIfExpired(UUID sessionId, int idleMinutes) {
    jdbcTemplate.update(
        """
        DELETE FROM nexora.user_session
         WHERE id = ?
           AND (clock_timestamp() > expires_at
                OR clock_timestamp() > last_seen_at + (? * interval '1 minute'))
        """,
        sessionId,
        idleMinutes);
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

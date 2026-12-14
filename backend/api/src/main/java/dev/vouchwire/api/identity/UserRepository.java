package dev.vouchwire.api.identity;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Optional;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** JDBC access to {@code nexora.user_account}. Password hashes are read only for verification. */
@Repository
public class UserRepository {

  private final JdbcTemplate jdbcTemplate;

  public UserRepository(JdbcTemplate jdbcTemplate) {
    this.jdbcTemplate = jdbcTemplate;
  }

  /**
   * Inserts a new account; the unique citext username constraint makes case-insensitive clashes
   * fail.
   */
  public UUID insert(String username, String displayName, String passwordHash)
      throws UsernameAlreadyRegisteredException {
    try {
      return jdbcTemplate.queryForObject(
          """
          INSERT INTO nexora.user_account (username, display_name, password_hash)
          VALUES (?, ?, ?)
          RETURNING id
          """,
          (rs, rowNum) -> rs.getObject(1, UUID.class),
          username,
          displayName,
          passwordHash);
    } catch (DuplicateKeyException duplicate) {
      throw new UsernameAlreadyRegisteredException();
    }
  }

  public Optional<UserAccount> findByUsername(String username) {
    return jdbcTemplate
        .query(
            """
            SELECT id, username, display_name, password_hash, created_at
            FROM nexora.user_account
            WHERE username = ?
            """,
            UserRepository::mapAccount,
            username)
        .stream()
        .findFirst();
  }

  public Optional<UserAccount> findById(UUID id) {
    return jdbcTemplate
        .query(
            """
            SELECT id, username, display_name, password_hash, created_at
            FROM nexora.user_account
            WHERE id = ?
            """,
            UserRepository::mapAccount,
            id)
        .stream()
        .findFirst();
  }

  private static UserAccount mapAccount(ResultSet rs, int rowNum) throws SQLException {
    return new UserAccount(
        rs.getObject("id", UUID.class),
        rs.getString("username"),
        rs.getString("display_name"),
        rs.getString("password_hash"),
        rs.getTimestamp("created_at").toInstant());
  }

  public static final class UsernameAlreadyRegisteredException extends Exception {}
}

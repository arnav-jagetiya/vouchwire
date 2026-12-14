package dev.vouchwire.api.catalog;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * JDBC access for {@code nexora.application}. Every read and write carries the workspace id so a
 * row from another tenant is unreachable through this repository by construction.
 */
@Repository
public class ApplicationRepository {

  public static final class SlugAlreadyUsedException extends Exception {}

  private final JdbcTemplate jdbcTemplate;

  public ApplicationRepository(JdbcTemplate jdbcTemplate) {
    this.jdbcTemplate = jdbcTemplate;
  }

  public UUID insert(UUID workspaceId, String name, String slug) throws SlugAlreadyUsedException {
    try {
      return jdbcTemplate.queryForObject(
          """
          INSERT INTO nexora.application (workspace_id, name, slug)
          VALUES (?, ?, ?)
          RETURNING id
          """,
          (rs, rowNum) -> rs.getObject(1, UUID.class),
          workspaceId,
          name,
          slug);
    } catch (DuplicateKeyException duplicate) {
      throw new SlugAlreadyUsedException();
    }
  }

  public List<Application> list(UUID workspaceId) {
    return jdbcTemplate.query(
        """
        SELECT id, workspace_id, name, slug, enabled, created_at, updated_at
        FROM nexora.application
        WHERE workspace_id = ?
        ORDER BY created_at, id
        LIMIT 100
        """,
        ApplicationRepository::mapApplication,
        workspaceId);
  }

  public Optional<Application> findById(UUID workspaceId, UUID id) {
    return jdbcTemplate
        .query(
            """
            SELECT id, workspace_id, name, slug, enabled, created_at, updated_at
            FROM nexora.application
            WHERE workspace_id = ? AND id = ?
            """,
            ApplicationRepository::mapApplication,
            workspaceId,
            id)
        .stream()
        .findFirst();
  }

  public Optional<Application> update(
      UUID workspaceId, UUID id, String name, String slug, boolean enabled)
      throws SlugAlreadyUsedException {
    try {
      return jdbcTemplate
          .query(
              """
              UPDATE nexora.application
              SET name = ?, slug = ?, enabled = ?, updated_at = now()
              WHERE workspace_id = ? AND id = ?
              RETURNING id, workspace_id, name, slug, enabled, created_at, updated_at
              """,
              ApplicationRepository::mapApplication,
              name,
              slug,
              enabled,
              workspaceId,
              id)
          .stream()
          .findFirst();
    } catch (DuplicateKeyException duplicate) {
      throw new SlugAlreadyUsedException();
    }
  }

  public void delete(UUID workspaceId, UUID id) {
    jdbcTemplate.update(
        "DELETE FROM nexora.application WHERE workspace_id = ? AND id = ?", workspaceId, id);
  }

  private static Application mapApplication(ResultSet rs, int rowNum) throws SQLException {
    return new Application(
        rs.getObject("id", UUID.class),
        rs.getObject("workspace_id", UUID.class),
        rs.getString("name"),
        rs.getString("slug"),
        rs.getBoolean("enabled"),
        rs.getTimestamp("created_at").toInstant(),
        rs.getTimestamp("updated_at").toInstant());
  }
}

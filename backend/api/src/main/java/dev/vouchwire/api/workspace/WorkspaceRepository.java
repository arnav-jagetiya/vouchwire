package dev.vouchwire.api.workspace;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** JDBC access for {@code nexora.workspace} and {@code nexora.workspace_member}. */
@Repository
public class WorkspaceRepository {

  private final JdbcTemplate jdbcTemplate;

  public WorkspaceRepository(JdbcTemplate jdbcTemplate) {
    this.jdbcTemplate = jdbcTemplate;
  }

  public static final class SlugAlreadyUsedException extends Exception {}

  public UUID insert(String name, String slug, UUID createdBy) throws SlugAlreadyUsedException {
    try {
      return jdbcTemplate.queryForObject(
          """
          INSERT INTO nexora.workspace (name, slug, created_by)
          VALUES (?, ?, ?)
          RETURNING id
          """,
          (rs, rowNum) -> rs.getObject(1, UUID.class),
          name,
          slug,
          createdBy);
    } catch (DuplicateKeyException duplicate) {
      throw new SlugAlreadyUsedException();
    }
  }

  public void upsertMember(UUID workspaceId, UUID userId, Role role) {
    jdbcTemplate.update(
        """
        INSERT INTO nexora.workspace_member (workspace_id, user_id, role)
        VALUES (?, ?, ?)
        ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = EXCLUDED.role
        """,
        workspaceId,
        userId,
        role.name());
  }

  public void removeMember(UUID workspaceId, UUID userId) {
    jdbcTemplate.update(
        "DELETE FROM nexora.workspace_member WHERE workspace_id = ? AND user_id = ?",
        workspaceId,
        userId);
  }

  public int countOwners(UUID workspaceId) {
    Integer count =
        jdbcTemplate.queryForObject(
            "SELECT count(*) FROM nexora.workspace_member WHERE workspace_id = ? AND role = 'OWNER'",
            Integer.class,
            workspaceId);
    return count == null ? 0 : count;
  }

  /**
   * Owners besides {@code excludedUserId}. Used inside the {@link #lock} critical section so the
   * LAST_OWNER decision cannot race with another membership mutation (audit D-2).
   */
  public int countOwnersExcluding(UUID workspaceId, UUID excludedUserId) {
    Integer count =
        jdbcTemplate.queryForObject(
            """
            SELECT count(*) FROM nexora.workspace_member
            WHERE workspace_id = ? AND role = 'OWNER' AND user_id <> ?
            """,
            Integer.class,
            workspaceId,
            excludedUserId);
    return count == null ? 0 : count;
  }

  /**
   * Takes a row-level lock on the workspace. Every membership mutation (and delete) calls this
   * first, serializing concurrent owner changes per workspace under PostgreSQL READ COMMITTED.
   */
  public void lock(UUID workspaceId) {
    jdbcTemplate.query(
        "SELECT 1 FROM nexora.workspace WHERE id = ? FOR UPDATE", rs -> {}, workspaceId);
  }

  public Optional<Workspace> findById(UUID id) {
    return jdbcTemplate
        .query(
            """
            SELECT id, name, slug, created_by, created_at, updated_at
            FROM nexora.workspace
            WHERE id = ?
            """,
            WorkspaceRepository::mapWorkspace,
            id)
        .stream()
        .findFirst();
  }

  public List<Workspace> listForMember(UUID userId) {
    return jdbcTemplate.query(
        """
        SELECT w.id, w.name, w.slug, w.created_by, w.created_at, w.updated_at
        FROM nexora.workspace w
        JOIN nexora.workspace_member m ON m.workspace_id = w.id
        WHERE m.user_id = ?
        ORDER BY w.created_at, w.id
        LIMIT 100
        """,
        WorkspaceRepository::mapWorkspace,
        userId);
  }

  public Optional<Role> findRole(UUID workspaceId, UUID userId) {
    return jdbcTemplate
        .query(
            "SELECT role FROM nexora.workspace_member WHERE workspace_id = ? AND user_id = ?",
            (rs, rowNum) -> Role.valueOf(rs.getString(1)),
            workspaceId,
            userId)
        .stream()
        .findFirst();
  }

  public List<Workspace.Member> members(UUID workspaceId) {
    return jdbcTemplate.query(
        """
        SELECT m.user_id, u.username, u.display_name, m.role, m.created_at
        FROM nexora.workspace_member m
        JOIN nexora.user_account u ON u.id = m.user_id
        WHERE m.workspace_id = ?
        ORDER BY m.created_at, m.user_id
        LIMIT 100
        """,
        (rs, rowNum) ->
            new Workspace.Member(
                rs.getObject(1, UUID.class),
                rs.getString(2),
                rs.getString(3),
                Role.valueOf(rs.getString(4)),
                rs.getTimestamp(5).toInstant()),
        workspaceId);
  }

  public Optional<Workspace> rename(UUID workspaceId, String name) {
    return jdbcTemplate
        .query(
            """
            UPDATE nexora.workspace
            SET name = ?, updated_at = now()
            WHERE id = ?
            RETURNING id, name, slug, created_by, created_at, updated_at
            """,
            WorkspaceRepository::mapWorkspace,
            name,
            workspaceId)
        .stream()
        .findFirst();
  }

  public void delete(UUID workspaceId) {
    jdbcTemplate.update("DELETE FROM nexora.workspace WHERE id = ?", workspaceId);
  }

  private static Workspace mapWorkspace(ResultSet rs, int rowNum) throws SQLException {
    return new Workspace(
        rs.getObject("id", UUID.class),
        rs.getString("name"),
        rs.getString("slug"),
        rs.getObject("created_by", UUID.class),
        rs.getTimestamp("created_at").toInstant(),
        rs.getTimestamp("updated_at").toInstant());
  }
}

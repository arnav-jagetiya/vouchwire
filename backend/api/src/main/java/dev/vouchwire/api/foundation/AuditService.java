package dev.vouchwire.api.foundation;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Workspace-scoped append-only audit trail. Only sanitized, non-secret metadata is recorded;
 * callers must never pass credentials, payload bytes or personal data.
 */
@Service
public class AuditService {
  private final JdbcTemplate jdbc;
  private final ObjectMapper objectMapper;

  public AuditService(JdbcTemplate jdbc, ObjectMapper objectMapper) {
    this.jdbc = jdbc;
    this.objectMapper = objectMapper;
  }

  public void record(
      UUID workspaceId,
      String actorKind,
      UUID actorId,
      String action,
      String targetType,
      UUID targetId,
      Map<String, Object> metadata) {
    String json;
    try {
      json = objectMapper.writeValueAsString(metadata == null ? Map.of() : metadata);
    } catch (JsonProcessingException e) {
      json = "{}";
    }
    jdbc.update(
        """
        INSERT INTO nexora.audit_event
          (workspace_id, actor_kind, actor_id, action, target_type, target_id, metadata)
        VALUES (?, ?, ?, ?, ?, ?, CAST(? AS jsonb))
        """,
        workspaceId,
        actorKind,
        actorId,
        action,
        targetType,
        targetId,
        json);
  }

  public void recordUser(
      UUID workspaceId, UUID actorId, String action, String targetType, UUID targetId) {
    record(workspaceId, "USER", actorId, action, targetType, targetId, Map.of());
  }

  public void recordUser(
      UUID workspaceId,
      UUID actorId,
      String action,
      String targetType,
      UUID targetId,
      Map<String, Object> metadata) {
    record(workspaceId, "USER", actorId, action, targetType, targetId, metadata);
  }
}

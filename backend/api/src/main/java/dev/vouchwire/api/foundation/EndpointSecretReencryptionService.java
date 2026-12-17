package dev.vouchwire.api.foundation;

import dev.vouchwire.api.foundation.EndpointSecretReencryptionProperties.Mode;
import dev.vouchwire.api.shared.db.TransactionRetryExecutor;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Bounded, restartable, idempotent re-encryption utility moving stored {@code endpoint_secret} rows
 * to the active key-ring version while preserving signing-secret plaintext, {@code key_version},
 * and per-workspace audit trails.
 */
@Service
public class EndpointSecretReencryptionService {

  public record Report(
      Mode mode,
      int activeKeyVersion,
      int scannedEndpoints,
      int candidateSecrets,
      int reencryptedSecrets) {}

  private final JdbcTemplate jdbc;
  private final SecretCipher cipher;
  private final AuditService audit;
  private final TransactionRetryExecutor retryExecutor;

  public EndpointSecretReencryptionService(
      JdbcTemplate jdbc,
      SecretCipher cipher,
      AuditService audit,
      TransactionRetryExecutor retryExecutor) {
    this.jdbc = jdbc;
    this.cipher = cipher;
    this.audit = audit;
    this.retryExecutor = retryExecutor;
  }

  public Report run(EndpointSecretReencryptionProperties properties) {
    if (properties.mode() == Mode.DISABLED) {
      return new Report(Mode.DISABLED, cipher.activeKeyVersion(), 0, 0, 0);
    }

    int targetVersion = cipher.activeKeyVersion();
    boolean includeRetired = Boolean.TRUE.equals(properties.includeRetired());
    Integer fromVersion = properties.fromVersion();
    int batchSize = properties.batchSize();

    int scannedEndpoints = 0;
    int candidateSecrets = 0;
    int reencryptedSecrets = 0;
    UUID cursor = new UUID(0L, 0L);

    while (true) {
      List<UUID> endpointBatch =
          fetchEndpointBatch(cursor, targetVersion, includeRetired, fromVersion, batchSize);
      if (endpointBatch.isEmpty()) {
        break;
      }
      for (UUID endpointId : endpointBatch) {
        scannedEndpoints++;
        if (properties.mode() == Mode.DRY_RUN) {
          candidateSecrets +=
              countEndpointCandidates(endpointId, targetVersion, includeRetired, fromVersion);
        } else {
          int updated =
              retryExecutor.execute(
                  () -> reencryptEndpoint(endpointId, targetVersion, includeRetired, fromVersion));
          candidateSecrets += updated;
          reencryptedSecrets += updated;
        }
        cursor = endpointId;
      }
      if (endpointBatch.size() < batchSize) {
        break;
      }
    }

    return new Report(
        properties.mode(), targetVersion, scannedEndpoints, candidateSecrets, reencryptedSecrets);
  }

  private List<UUID> fetchEndpointBatch(
      UUID afterEndpointId,
      int targetVersion,
      boolean includeRetired,
      Integer fromVersion,
      int limit) {
    StringBuilder sql =
        new StringBuilder(
            """
            SELECT DISTINCT endpoint_id
              FROM nexora.endpoint_secret
             WHERE endpoint_id > ?
               AND encryption_key_version <> ?
            """);
    List<Object> params = new ArrayList<>();
    params.add(afterEndpointId);
    params.add(targetVersion);
    if (!includeRetired) {
      sql.append(" AND retired_at IS NULL");
    }
    if (fromVersion != null) {
      sql.append(" AND encryption_key_version = ?");
      params.add(fromVersion);
    }
    sql.append(" ORDER BY endpoint_id ASC LIMIT ?");
    params.add(limit);
    return jdbc.queryForList(sql.toString(), UUID.class, params.toArray());
  }

  private int countEndpointCandidates(
      UUID endpointId, int targetVersion, boolean includeRetired, Integer fromVersion) {
    StringBuilder sql =
        new StringBuilder(
            """
            SELECT count(*)
              FROM nexora.endpoint_secret
             WHERE endpoint_id = ?
               AND encryption_key_version <> ?
            """);
    List<Object> params = new ArrayList<>();
    params.add(endpointId);
    params.add(targetVersion);
    if (!includeRetired) {
      sql.append(" AND retired_at IS NULL");
    }
    if (fromVersion != null) {
      sql.append(" AND encryption_key_version = ?");
      params.add(fromVersion);
    }
    Integer count = jdbc.queryForObject(sql.toString(), Integer.class, params.toArray());
    return count == null ? 0 : count;
  }

  private int reencryptEndpoint(
      UUID endpointId, int targetVersion, boolean includeRetired, Integer fromVersion) {
    // Follow canonical lock order: endpoint FOR UPDATE -> endpoint_secret ORDER BY id FOR UPDATE.
    List<UUID> workspaceIds =
        jdbc.queryForList(
            "SELECT workspace_id FROM nexora.endpoint WHERE id = ? FOR UPDATE",
            UUID.class,
            endpointId);
    if (workspaceIds.isEmpty()) {
      return 0;
    }
    UUID workspaceId = workspaceIds.get(0);

    record SecretRow(UUID id, int encVersion, byte[] nonce, byte[] ciphertext) {}
    StringBuilder lockSql =
        new StringBuilder(
            """
            SELECT id, encryption_key_version, nonce, ciphertext
              FROM nexora.endpoint_secret
             WHERE endpoint_id = ?
               AND encryption_key_version <> ?
            """);
    List<Object> params = new ArrayList<>();
    params.add(endpointId);
    params.add(targetVersion);
    if (!includeRetired) {
      lockSql.append(" AND retired_at IS NULL");
    }
    if (fromVersion != null) {
      lockSql.append(" AND encryption_key_version = ?");
      params.add(fromVersion);
    }
    lockSql.append(" ORDER BY id ASC FOR UPDATE");

    List<SecretRow> rows =
        jdbc.query(
            lockSql.toString(),
            (rs, i) ->
                new SecretRow(
                    rs.getObject("id", UUID.class),
                    rs.getInt("encryption_key_version"),
                    rs.getBytes("nonce"),
                    rs.getBytes("ciphertext")),
            params.toArray());
    if (rows.isEmpty()) {
      return 0;
    }

    TreeSet<Integer> fromVersions = new TreeSet<>();
    int updated = 0;
    for (SecretRow row : rows) {
      byte[] plaintext = cipher.open(row.nonce(), row.ciphertext(), row.encVersion());
      try {
        SecretCipher.Sealed reSealed = cipher.seal(plaintext);
        int count =
            jdbc.update(
                """
                UPDATE nexora.endpoint_secret
                   SET encryption_key_version = ?,
                       nonce = ?,
                       ciphertext = ?
                 WHERE id = ? AND endpoint_id = ? AND workspace_id = ?
                """,
                reSealed.keyVersion(),
                reSealed.nonce(),
                reSealed.ciphertext(),
                row.id(),
                endpointId,
                workspaceId);
        if (count == 1) {
          fromVersions.add(row.encVersion());
          updated++;
        }
      } finally {
        Arrays.fill(plaintext, (byte) 0);
      }
    }

    if (updated > 0) {
      audit.record(
          workspaceId,
          "SYSTEM",
          null,
          "endpoint_secret.reencrypted",
          "endpoint",
          endpointId,
          Map.of(
              "fromVersions",
              List.copyOf(fromVersions),
              "toVersion",
              targetVersion,
              "reencryptedCount",
              updated));
    }
    return updated;
  }
}

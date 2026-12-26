package dev.vouchwire.api.operations;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.vouchwire.api.foundation.AuditService;
import dev.vouchwire.api.session.AuthenticatedUser;
import dev.vouchwire.api.shared.api.ApiException;
import dev.vouchwire.api.shared.api.KeysetCursor;
import dev.vouchwire.api.shared.db.TransactionRetryExecutor;
import dev.vouchwire.api.workspace.Role;
import dev.vouchwire.api.workspace.WorkspaceService;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Tenant-isolated operational read models (events, deliveries, attempt histories, audit logs) and
 * recovery mutations (retry-now, single-lineage replay, bounded batch replay). Preserves immutable
 * {@code event.retry_horizon_at} and V5-V7 attempt invariants.
 */
@Service
public class OperationsService {

  private static final int DEFAULT_MAX_ATTEMPTS = 8;
  private static final int MAX_BATCH_REPLAY_LIMIT = 50;
  private static final int DEFAULT_BATCH_REPLAY_LIMIT = 25;
  private static final Set<String> VALID_DELIVERY_STATUSES =
      Set.of("PENDING", "IN_FLIGHT", "SUCCEEDED", "FAILED");
  private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {};

  private final JdbcTemplate jdbc;
  private final WorkspaceService workspaceService;
  private final AuditService audit;
  private final ObjectMapper objectMapper;
  private final TransactionRetryExecutor retryExecutor;

  public OperationsService(
      JdbcTemplate jdbc,
      WorkspaceService workspaceService,
      AuditService audit,
      ObjectMapper objectMapper,
      TransactionRetryExecutor retryExecutor) {
    this.jdbc = jdbc;
    this.workspaceService = workspaceService;
    this.audit = audit;
    this.objectMapper = objectMapper;
    this.retryExecutor = retryExecutor;
  }

  public record EventSummaryView(
      UUID id,
      String eventType,
      String contentType,
      Instant receivedAt,
      Instant retryHorizonAt,
      int payloadSizeBytes,
      String payloadSha256,
      boolean payloadPurged,
      Instant payloadPurgedAt,
      int deliveryCount,
      int failedCount) {}

  public record EventDetailView(
      UUID id,
      String eventType,
      String contentType,
      Instant receivedAt,
      Instant retryHorizonAt,
      int payloadSizeBytes,
      String payloadSha256,
      boolean payloadPurged,
      Instant payloadPurgedAt,
      SafePayloadPreview.View payload,
      List<DeliverySummaryView> deliveries) {}

  public record DeliverySummaryView(
      UUID id,
      UUID eventId,
      String eventType,
      String contentType,
      Instant receivedAt,
      Instant retryHorizonAt,
      UUID endpointId,
      String endpointName,
      String endpointUrl,
      String endpointStatus,
      String endpointDisabledReason,
      UUID replayOfDeliveryId,
      UUID childReplayDeliveryId,
      String status,
      int attemptCount,
      int maxAttempts,
      Instant nextAttemptAt,
      Instant claimedAt,
      Instant leaseExpiresAt,
      String terminalReason,
      Integer lastStatusCode,
      Integer lastLatencyMs,
      String lastErrorCategory,
      Instant createdAt,
      Instant updatedAt) {}

  public record DeliveryAttemptView(
      UUID id,
      int attemptNumber,
      int claimVersion,
      Instant claimedAt,
      Instant finishedAt,
      String outcome,
      Integer statusCode,
      Integer latencyMs,
      String errorCategory,
      Instant createdAt) {}

  public record LineageNodeView(
      UUID id,
      UUID replayOfDeliveryId,
      String status,
      String terminalReason,
      int attemptCount,
      int maxAttempts,
      Integer lastStatusCode,
      String lastErrorCategory,
      Instant createdAt,
      int sequence) {}

  public record DeliveryDetailView(
      DeliverySummaryView delivery,
      SafePayloadPreview.View payload,
      List<DeliveryAttemptView> attempts,
      List<LineageNodeView> lineage) {}

  public record BatchReplayResult(
      int replayedCount, int skippedUnavailableCount, List<UUID> replayedDeliveryIds) {}

  public record AuditEventView(
      UUID id,
      String actorKind,
      UUID actorId,
      String actorUsername,
      String action,
      String targetType,
      UUID targetId,
      Map<String, Object> metadata,
      Instant createdAt) {}

  public record DeliveryCountsView(
      int total, int pending, int inFlight, int succeeded, int failed) {}

  /**
   * Deliveries created during a single UTC hour, classified by their current lifecycle status.
   * Excludes attempt-history outcomes such as {@code ABANDONED}.
   */
  public record HourlyDeliveryBucketView(
      Instant bucketStart, int pending, int inFlight, int succeeded, int failed) {}

  public record AttentionDeliveryView(
      UUID id,
      UUID applicationId,
      String applicationName,
      UUID eventId,
      String eventType,
      UUID endpointId,
      String endpointName,
      String status,
      int attemptCount,
      int maxAttempts,
      Integer lastStatusCode,
      String lastErrorCategory,
      Instant updatedAt) {}

  public record WorkspaceSummaryView(
      UUID workspaceId,
      int applicationCount,
      int activeApplicationCount,
      int totalEndpoints,
      int activeEndpoints,
      int pausedEndpoints,
      int disabledSecurityEndpoints,
      int disabledHttp410Endpoints,
      int disabledManualEndpoints,
      int eventsLast24h,
      DeliveryCountsView deliveriesLast24h,
      List<AttentionDeliveryView> attentionDeliveries,
      List<HourlyDeliveryBucketView> hourlyBuckets24h) {}

  public record ApplicationSummaryView(
      UUID applicationId,
      int activeEndpoints,
      int pausedEndpoints,
      int disabledEndpoints,
      int eventsLast24h,
      Instant lastEventAt,
      DeliveryCountsView deliveriesLast24h,
      List<HourlyDeliveryBucketView> hourlyBuckets24h) {}

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public WorkspaceSummaryView workspaceSummary(AuthenticatedUser actor, UUID workspaceId) {
    return computeWorkspaceSummary(actor, workspaceId, null);
  }

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  WorkspaceSummaryView workspaceSummaryAt(
      AuthenticatedUser actor, UUID workspaceId, Instant capturedAtOverride) {
    return computeWorkspaceSummary(actor, workspaceId, capturedAtOverride);
  }

  private WorkspaceSummaryView computeWorkspaceSummary(
      AuthenticatedUser actor, UUID workspaceId, Instant capturedAtOverride) {
    workspaceService.requireRole(actor, workspaceId, Role.VIEWER);
    Timestamp capturedTs = resolveCapturedTimestamp(capturedAtOverride);

    record AppCounts(int total, int active) {}
    AppCounts appCounts =
        jdbc.queryForObject(
            """
            SELECT count(*)::int AS total,
                   count(*) FILTER (WHERE enabled)::int AS active
              FROM nexora.application
             WHERE workspace_id = ?
            """,
            (rs, i) -> new AppCounts(rs.getInt("total"), rs.getInt("active")),
            workspaceId);

    record EpCounts(
        int total, int active, int paused, int disabledSec, int disabled410, int disabledManual) {}
    EpCounts epCounts =
        jdbc.queryForObject(
            """
            SELECT count(*) FILTER (WHERE deleted_at IS NULL)::int AS total,
                   count(*) FILTER (WHERE deleted_at IS NULL AND status = 'ACTIVE')::int AS active,
                   count(*) FILTER (WHERE deleted_at IS NULL AND status = 'PAUSED')::int AS paused,
                   count(*) FILTER (WHERE deleted_at IS NULL AND status = 'DISABLED' AND disabled_reason = 'SECURITY')::int AS disabled_sec,
                   count(*) FILTER (WHERE deleted_at IS NULL AND status = 'DISABLED' AND disabled_reason = 'HTTP_410')::int AS disabled_410,
                   count(*) FILTER (WHERE deleted_at IS NULL AND status = 'DISABLED' AND disabled_reason = 'MANUAL')::int AS disabled_manual
              FROM nexora.endpoint
             WHERE workspace_id = ?
            """,
            (rs, i) ->
                new EpCounts(
                    rs.getInt("total"),
                    rs.getInt("active"),
                    rs.getInt("paused"),
                    rs.getInt("disabled_sec"),
                    rs.getInt("disabled_410"),
                    rs.getInt("disabled_manual")),
            workspaceId);

    Integer eventsLast24h =
        jdbc.queryForObject(
            """
            SELECT count(*)::int
              FROM nexora.event
             WHERE workspace_id = ?
               AND received_at >= (?::timestamptz - interval '24 hours')
               AND received_at <= ?::timestamptz
            """,
            Integer.class,
            workspaceId,
            capturedTs,
            capturedTs);

    DeliveryCountsView deliveries24h =
        jdbc.queryForObject(
            """
            SELECT count(*)::int AS total,
                   count(*) FILTER (WHERE status = 'PENDING')::int AS pending,
                   count(*) FILTER (WHERE status = 'IN_FLIGHT')::int AS in_flight,
                   count(*) FILTER (WHERE status = 'SUCCEEDED')::int AS succeeded,
                   count(*) FILTER (WHERE status = 'FAILED')::int AS failed
              FROM nexora.delivery
             WHERE workspace_id = ?
               AND created_at >= (?::timestamptz - interval '24 hours')
               AND created_at <= ?::timestamptz
            """,
            (rs, i) ->
                new DeliveryCountsView(
                    rs.getInt("total"),
                    rs.getInt("pending"),
                    rs.getInt("in_flight"),
                    rs.getInt("succeeded"),
                    rs.getInt("failed")),
            workspaceId,
            capturedTs,
            capturedTs);

    List<HourlyDeliveryBucketView> hourlyBuckets24h =
        queryHourlyBuckets24h(workspaceId, null, capturedTs);

    List<AttentionDeliveryView> attention =
        jdbc.query(
            """
            SELECT d.id, d.application_id, a.name AS application_name,
                   d.event_id, e.event_type,
                   d.endpoint_id, ep.name AS endpoint_name,
                   d.status, d.attempt_count, d.max_attempts,
                   d.last_status_code, d.last_error_category, d.updated_at
              FROM nexora.delivery d
              JOIN nexora.application a
                ON a.id = d.application_id AND a.workspace_id = d.workspace_id
              JOIN nexora.event e
                ON e.id = d.event_id AND e.workspace_id = d.workspace_id AND e.application_id = d.application_id
              JOIN nexora.endpoint ep
                ON ep.id = d.endpoint_id AND ep.workspace_id = d.workspace_id AND ep.application_id = d.application_id
             WHERE d.workspace_id = ?
               AND ep.deleted_at IS NULL
               AND (d.status = 'FAILED' OR (d.status = 'PENDING' AND d.attempt_count > 0))
             ORDER BY d.updated_at DESC, d.id DESC
             LIMIT 6
            """,
            (rs, i) ->
                new AttentionDeliveryView(
                    rs.getObject("id", UUID.class),
                    rs.getObject("application_id", UUID.class),
                    rs.getString("application_name"),
                    rs.getObject("event_id", UUID.class),
                    rs.getString("event_type"),
                    rs.getObject("endpoint_id", UUID.class),
                    rs.getString("endpoint_name"),
                    rs.getString("status"),
                    rs.getInt("attempt_count"),
                    rs.getInt("max_attempts"),
                    (Integer) rs.getObject("last_status_code"),
                    rs.getString("last_error_category"),
                    rs.getTimestamp("updated_at").toInstant()),
            workspaceId);

    return new WorkspaceSummaryView(
        workspaceId,
        appCounts.total(),
        appCounts.active(),
        epCounts.total(),
        epCounts.active(),
        epCounts.paused(),
        epCounts.disabledSec(),
        epCounts.disabled410(),
        epCounts.disabledManual(),
        eventsLast24h == null ? 0 : eventsLast24h,
        deliveries24h,
        attention,
        hourlyBuckets24h);
  }

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public ApplicationSummaryView applicationSummary(
      AuthenticatedUser actor, UUID workspaceId, UUID applicationId) {
    return computeApplicationSummary(actor, workspaceId, applicationId, null);
  }

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  ApplicationSummaryView applicationSummaryAt(
      AuthenticatedUser actor, UUID workspaceId, UUID applicationId, Instant capturedAtOverride) {
    return computeApplicationSummary(actor, workspaceId, applicationId, capturedAtOverride);
  }

  private ApplicationSummaryView computeApplicationSummary(
      AuthenticatedUser actor, UUID workspaceId, UUID applicationId, Instant capturedAtOverride) {
    workspaceService.requireRole(actor, workspaceId, Role.VIEWER);
    requireApplication(workspaceId, applicationId);
    Timestamp capturedTs = resolveCapturedTimestamp(capturedAtOverride);

    record EpCounts(int active, int paused, int disabled) {}
    EpCounts epCounts =
        jdbc.queryForObject(
            """
            SELECT count(*) FILTER (WHERE deleted_at IS NULL AND status = 'ACTIVE')::int AS active,
                   count(*) FILTER (WHERE deleted_at IS NULL AND status = 'PAUSED')::int AS paused,
                   count(*) FILTER (WHERE deleted_at IS NULL AND status = 'DISABLED')::int AS disabled
              FROM nexora.endpoint
             WHERE workspace_id = ? AND application_id = ?
            """,
            (rs, i) ->
                new EpCounts(rs.getInt("active"), rs.getInt("paused"), rs.getInt("disabled")),
            workspaceId,
            applicationId);

    record EventStats(int count24h, Instant lastEventAt) {}
    EventStats eventStats =
        jdbc.queryForObject(
            """
            SELECT count(*) FILTER (
                     WHERE received_at >= (?::timestamptz - interval '24 hours')
                       AND received_at <= ?::timestamptz
                   )::int AS count_24h,
                   max(received_at) FILTER (WHERE received_at <= ?::timestamptz) AS last_event_at
              FROM nexora.event
             WHERE workspace_id = ? AND application_id = ?
            """,
            (rs, i) ->
                new EventStats(
                    rs.getInt("count_24h"), instantOrNull(rs.getTimestamp("last_event_at"))),
            capturedTs,
            capturedTs,
            capturedTs,
            workspaceId,
            applicationId);

    DeliveryCountsView deliveries24h =
        jdbc.queryForObject(
            """
            SELECT count(*)::int AS total,
                   count(*) FILTER (WHERE status = 'PENDING')::int AS pending,
                   count(*) FILTER (WHERE status = 'IN_FLIGHT')::int AS in_flight,
                   count(*) FILTER (WHERE status = 'SUCCEEDED')::int AS succeeded,
                   count(*) FILTER (WHERE status = 'FAILED')::int AS failed
              FROM nexora.delivery
             WHERE workspace_id = ?
               AND application_id = ?
               AND created_at >= (?::timestamptz - interval '24 hours')
               AND created_at <= ?::timestamptz
            """,
            (rs, i) ->
                new DeliveryCountsView(
                    rs.getInt("total"),
                    rs.getInt("pending"),
                    rs.getInt("in_flight"),
                    rs.getInt("succeeded"),
                    rs.getInt("failed")),
            workspaceId,
            applicationId,
            capturedTs,
            capturedTs);

    List<HourlyDeliveryBucketView> hourlyBuckets24h =
        queryHourlyBuckets24h(workspaceId, applicationId, capturedTs);

    return new ApplicationSummaryView(
        applicationId,
        epCounts.active(),
        epCounts.paused(),
        epCounts.disabled(),
        eventStats.count24h(),
        eventStats.lastEventAt(),
        deliveries24h,
        hourlyBuckets24h);
  }

  private Timestamp resolveCapturedTimestamp(Instant overrideInstant) {
    if (overrideInstant != null) {
      return Timestamp.from(overrideInstant);
    }
    return jdbc.queryForObject("SELECT now()", Timestamp.class);
  }

  private List<HourlyDeliveryBucketView> queryHourlyBuckets24h(
      UUID workspaceId, UUID applicationId, Timestamp capturedTs) {
    Timestamp windowStartTs =
        Timestamp.from(
            capturedTs.toInstant().truncatedTo(ChronoUnit.HOURS).minus(23, ChronoUnit.HOURS));
    String appFilter = applicationId != null ? "AND d.application_id = ?\n" : "";
    String sql =
        """
        WITH buckets AS (
            SELECT date_trunc('hour', ?::timestamptz, 'UTC') - (gs.n * interval '1 hour')
                     AS bucket_start
              FROM generate_series(23, 0, -1) AS gs(n)
        ),
        agg AS (
            SELECT date_trunc('hour', d.created_at, 'UTC') AS bucket_start,
                   count(*) FILTER (WHERE d.status = 'PENDING')::int AS pending,
                   count(*) FILTER (WHERE d.status = 'IN_FLIGHT')::int AS in_flight,
                   count(*) FILTER (WHERE d.status = 'SUCCEEDED')::int AS succeeded,
                   count(*) FILTER (WHERE d.status = 'FAILED')::int AS failed
              FROM nexora.delivery d
             WHERE d.workspace_id = ?
        """
            + appFilter
            + """
               AND d.created_at >= ?::timestamptz
               AND d.created_at <= ?::timestamptz
             GROUP BY 1
        )
        SELECT b.bucket_start,
               COALESCE(a.pending, 0) AS pending,
               COALESCE(a.in_flight, 0) AS in_flight,
               COALESCE(a.succeeded, 0) AS succeeded,
               COALESCE(a.failed, 0) AS failed
          FROM buckets b
          LEFT JOIN agg a ON a.bucket_start = b.bucket_start
         ORDER BY b.bucket_start ASC
        """;

    List<Object> params = new ArrayList<>(5);
    params.add(capturedTs);
    params.add(workspaceId);
    if (applicationId != null) {
      params.add(applicationId);
    }
    params.add(windowStartTs);
    params.add(capturedTs);

    return jdbc.query(
        sql,
        (rs, i) ->
            new HourlyDeliveryBucketView(
                rs.getTimestamp("bucket_start").toInstant(),
                rs.getInt("pending"),
                rs.getInt("in_flight"),
                rs.getInt("succeeded"),
                rs.getInt("failed")),
        params.toArray());
  }

  public KeysetCursor.PageResponse<EventSummaryView> listEvents(
      AuthenticatedUser actor,
      UUID workspaceId,
      UUID applicationId,
      String eventType,
      String query,
      Instant from,
      Instant to,
      Boolean hasDeliveries,
      String cursor,
      Integer rawLimit) {
    workspaceService.requireRole(actor, workspaceId, Role.VIEWER);
    requireApplication(workspaceId, applicationId);
    validateTimeWindow(from, to);
    int limit = KeysetCursor.normalizeLimit(rawLimit);
    KeysetCursor.Position pos = KeysetCursor.decode(cursor);
    String normalizedType = normalizeFilter(eventType);
    String normalizedQuery = normalizeFilter(query);

    StringBuilder sql =
        new StringBuilder(
            """
            SELECT e.id, e.event_type, e.content_type, e.received_at, e.retry_horizon_at,
                   e.payload_size_bytes, e.payload_sha256, e.payload_purged_at,
                   (SELECT count(*)::int FROM nexora.delivery d
                     WHERE d.event_id = e.id AND d.workspace_id = e.workspace_id AND d.application_id = e.application_id) AS delivery_count,
                   (SELECT count(*)::int FROM nexora.delivery d
                     WHERE d.event_id = e.id AND d.workspace_id = e.workspace_id AND d.application_id = e.application_id AND d.status = 'FAILED') AS failed_count
              FROM nexora.event e
             WHERE e.workspace_id = ? AND e.application_id = ?
            """);
    List<Object> params = new ArrayList<>();
    params.add(workspaceId);
    params.add(applicationId);
    if (normalizedType != null) {
      sql.append(" AND e.event_type = ?");
      params.add(normalizedType);
    }
    if (normalizedQuery != null) {
      sql.append(" AND e.event_type ILIKE ? ESCAPE '\\'");
      params.add("%" + escapeLike(normalizedQuery) + "%");
    }
    if (from != null) {
      sql.append(" AND e.received_at >= ?");
      params.add(Timestamp.from(from));
    }
    if (to != null) {
      sql.append(" AND e.received_at <= ?");
      params.add(Timestamp.from(to));
    }
    if (Boolean.TRUE.equals(hasDeliveries)) {
      sql.append(
          " AND EXISTS (SELECT 1 FROM nexora.delivery d"
              + " WHERE d.event_id = e.id AND d.workspace_id = e.workspace_id AND d.application_id = e.application_id)");
    } else if (Boolean.FALSE.equals(hasDeliveries)) {
      sql.append(
          " AND NOT EXISTS (SELECT 1 FROM nexora.delivery d"
              + " WHERE d.event_id = e.id AND d.workspace_id = e.workspace_id AND d.application_id = e.application_id)");
    }
    if (pos != null) {
      sql.append(" AND (e.received_at, e.id) < (?, ?)");
      params.add(Timestamp.from(pos.timestamp()));
      params.add(pos.id());
    }
    sql.append(" ORDER BY e.received_at DESC, e.id DESC LIMIT ?");
    params.add(limit + 1);

    List<EventSummaryView> fetched =
        jdbc.query(
            sql.toString(),
            (rs, i) -> {
              Timestamp purgedAt = rs.getTimestamp("payload_purged_at");
              return new EventSummaryView(
                  rs.getObject("id", UUID.class),
                  rs.getString("event_type"),
                  rs.getString("content_type"),
                  rs.getTimestamp("received_at").toInstant(),
                  rs.getTimestamp("retry_horizon_at").toInstant(),
                  rs.getInt("payload_size_bytes"),
                  rs.getString("payload_sha256"),
                  purgedAt != null,
                  purgedAt == null ? null : purgedAt.toInstant(),
                  rs.getInt("delivery_count"),
                  rs.getInt("failed_count"));
            },
            params.toArray());

    boolean hasMore = fetched.size() > limit;
    List<EventSummaryView> items = hasMore ? fetched.subList(0, limit) : fetched;
    String nextCursor =
        hasMore
            ? KeysetCursor.encode(
                items.get(items.size() - 1).receivedAt(), items.get(items.size() - 1).id())
            : null;
    return new KeysetCursor.PageResponse<>(items, nextCursor, hasMore);
  }

  public EventDetailView getEvent(
      AuthenticatedUser actor, UUID workspaceId, UUID applicationId, UUID eventId) {
    workspaceService.requireRole(actor, workspaceId, Role.VIEWER);
    requireApplication(workspaceId, applicationId);
    record RawEvent(
        UUID id,
        String eventType,
        String contentType,
        Instant receivedAt,
        Instant retryHorizonAt,
        int payloadSizeBytes,
        String payloadSha256,
        byte[] payload,
        Instant purgedAt) {}

    List<RawEvent> found =
        jdbc.query(
            """
            SELECT id, event_type, content_type, received_at, retry_horizon_at,
                   payload_size_bytes, payload_sha256, payload, payload_purged_at
              FROM nexora.event
             WHERE id = ? AND workspace_id = ? AND application_id = ?
            """,
            (rs, i) -> {
              Timestamp purgedAt = rs.getTimestamp("payload_purged_at");
              return new RawEvent(
                  rs.getObject("id", UUID.class),
                  rs.getString("event_type"),
                  rs.getString("content_type"),
                  rs.getTimestamp("received_at").toInstant(),
                  rs.getTimestamp("retry_horizon_at").toInstant(),
                  rs.getInt("payload_size_bytes"),
                  rs.getString("payload_sha256"),
                  rs.getBytes("payload"),
                  purgedAt == null ? null : purgedAt.toInstant());
            },
            eventId,
            workspaceId,
            applicationId);
    if (found.isEmpty()) {
      throw ApiException.notFound("EVENT_NOT_FOUND", "No such event was found.");
    }
    RawEvent row = found.get(0);
    SafePayloadPreview.View preview =
        SafePayloadPreview.build(
            row.payload(), row.purgedAt() != null, row.contentType(), objectMapper);

    List<DeliverySummaryView> deliveries =
        jdbc.query(
            DELIVERY_SELECT_BASE
                + " WHERE d.workspace_id = ? AND d.application_id = ? AND d.event_id = ?"
                + " ORDER BY d.created_at DESC, d.id DESC LIMIT 100",
            OperationsService::mapDeliverySummary,
            workspaceId,
            applicationId,
            eventId);

    return new EventDetailView(
        row.id(),
        row.eventType(),
        row.contentType(),
        row.receivedAt(),
        row.retryHorizonAt(),
        row.payloadSizeBytes(),
        row.payloadSha256(),
        row.purgedAt() != null,
        row.purgedAt(),
        preview,
        deliveries);
  }

  public KeysetCursor.PageResponse<DeliverySummaryView> listDeliveries(
      AuthenticatedUser actor,
      UUID workspaceId,
      UUID applicationId,
      String status,
      UUID endpointId,
      UUID eventId,
      String errorCategory,
      Instant from,
      Instant to,
      String cursor,
      Integer rawLimit) {
    workspaceService.requireRole(actor, workspaceId, Role.VIEWER);
    requireApplication(workspaceId, applicationId);
    validateTimeWindow(from, to);
    int limit = KeysetCursor.normalizeLimit(rawLimit);
    KeysetCursor.Position pos = KeysetCursor.decode(cursor);
    String normalizedStatus = normalizeDeliveryStatus(status);
    String normalizedError = normalizeFilter(errorCategory);

    StringBuilder sql =
        new StringBuilder(DELIVERY_SELECT_BASE)
            .append(" WHERE d.workspace_id = ? AND d.application_id = ?");
    List<Object> params = new ArrayList<>();
    params.add(workspaceId);
    params.add(applicationId);
    if (normalizedStatus != null) {
      sql.append(" AND d.status = ?");
      params.add(normalizedStatus);
    }
    if (endpointId != null) {
      sql.append(" AND d.endpoint_id = ?");
      params.add(endpointId);
    }
    if (eventId != null) {
      sql.append(" AND d.event_id = ?");
      params.add(eventId);
    }
    if (normalizedError != null) {
      sql.append(" AND d.last_error_category = ?");
      params.add(normalizedError);
    }
    if (from != null) {
      sql.append(" AND d.created_at >= ?");
      params.add(Timestamp.from(from));
    }
    if (to != null) {
      sql.append(" AND d.created_at <= ?");
      params.add(Timestamp.from(to));
    }
    if (pos != null) {
      sql.append(" AND (d.created_at, d.id) < (?, ?)");
      params.add(Timestamp.from(pos.timestamp()));
      params.add(pos.id());
    }
    sql.append(" ORDER BY d.created_at DESC, d.id DESC LIMIT ?");
    params.add(limit + 1);

    List<DeliverySummaryView> fetched =
        jdbc.query(sql.toString(), OperationsService::mapDeliverySummary, params.toArray());
    boolean hasMore = fetched.size() > limit;
    List<DeliverySummaryView> items = hasMore ? fetched.subList(0, limit) : fetched;
    String nextCursor =
        hasMore
            ? KeysetCursor.encode(
                items.get(items.size() - 1).createdAt(), items.get(items.size() - 1).id())
            : null;
    return new KeysetCursor.PageResponse<>(items, nextCursor, hasMore);
  }

  public DeliveryDetailView getDelivery(
      AuthenticatedUser actor, UUID workspaceId, UUID applicationId, UUID deliveryId) {
    workspaceService.requireRole(actor, workspaceId, Role.VIEWER);
    requireApplication(workspaceId, applicationId);
    DeliverySummaryView summary = findDeliverySummary(workspaceId, applicationId, deliveryId);

    List<SafePayloadPreview.View> previews =
        jdbc.query(
            """
            SELECT content_type, payload, payload_purged_at
              FROM nexora.event
             WHERE id = ? AND workspace_id = ? AND application_id = ?
            """,
            (rs, i) ->
                SafePayloadPreview.build(
                    rs.getBytes("payload"),
                    rs.getTimestamp("payload_purged_at") != null,
                    rs.getString("content_type"),
                    objectMapper),
            summary.eventId(),
            workspaceId,
            applicationId);
    SafePayloadPreview.View payload =
        previews.isEmpty()
            ? new SafePayloadPreview.View(true, false, false, false, null)
            : previews.get(0);

    List<DeliveryAttemptView> attempts =
        jdbc.query(
            """
            SELECT id, attempt_number, claim_version, claimed_at, finished_at, outcome,
                   status_code, latency_ms, error_category, created_at
              FROM nexora.delivery_attempt
             WHERE delivery_id = ? AND workspace_id = ? AND application_id = ?
             ORDER BY attempt_number ASC, claim_version ASC, COALESCE(finished_at, claimed_at) ASC, created_at ASC, id ASC
            """,
            (rs, i) -> {
              Timestamp finished = rs.getTimestamp("finished_at");
              return new DeliveryAttemptView(
                  rs.getObject("id", UUID.class),
                  rs.getInt("attempt_number"),
                  rs.getInt("claim_version"),
                  rs.getTimestamp("claimed_at").toInstant(),
                  finished == null ? null : finished.toInstant(),
                  rs.getString("outcome"),
                  (Integer) rs.getObject("status_code"),
                  (Integer) rs.getObject("latency_ms"),
                  rs.getString("error_category"),
                  rs.getTimestamp("created_at").toInstant());
            },
            deliveryId,
            workspaceId,
            applicationId);

    List<LineageNodeView> lineage =
        jdbc.query(
            """
            WITH RECURSIVE anc AS (
                SELECT id, replay_of_delivery_id, 0 AS depth
                  FROM nexora.delivery
                 WHERE id = ? AND workspace_id = ? AND application_id = ?
                UNION ALL
                SELECT d.id, d.replay_of_delivery_id, anc.depth + 1
                  FROM nexora.delivery d
                  JOIN anc ON d.id = anc.replay_of_delivery_id
                 WHERE d.workspace_id = ? AND d.application_id = ? AND anc.depth < 50
            ),
            root AS (
                SELECT id FROM anc ORDER BY depth DESC LIMIT 1
            ),
            chain AS (
                SELECT d.id, d.replay_of_delivery_id, d.status, d.terminal_reason, d.attempt_count,
                       d.max_attempts, d.last_status_code, d.last_error_category, d.created_at, 0 AS seq
                  FROM nexora.delivery d
                  JOIN root r ON d.id = r.id
                 WHERE d.workspace_id = ? AND d.application_id = ?
                UNION ALL
                SELECT child.id, child.replay_of_delivery_id, child.status, child.terminal_reason, child.attempt_count,
                       child.max_attempts, child.last_status_code, child.last_error_category, child.created_at, c.seq + 1
                  FROM nexora.delivery child
                  JOIN chain c ON child.replay_of_delivery_id = c.id
                 WHERE child.workspace_id = ? AND child.application_id = ? AND c.seq < 50
            )
            SELECT id, replay_of_delivery_id, status, terminal_reason, attempt_count, max_attempts,
                   last_status_code, last_error_category, created_at, seq
              FROM chain
             ORDER BY seq ASC
            """,
            (rs, i) ->
                new LineageNodeView(
                    rs.getObject("id", UUID.class),
                    rs.getObject("replay_of_delivery_id", UUID.class),
                    rs.getString("status"),
                    rs.getString("terminal_reason"),
                    rs.getInt("attempt_count"),
                    rs.getInt("max_attempts"),
                    (Integer) rs.getObject("last_status_code"),
                    rs.getString("last_error_category"),
                    rs.getTimestamp("created_at").toInstant(),
                    rs.getInt("seq")),
            deliveryId,
            workspaceId,
            applicationId,
            workspaceId,
            applicationId,
            workspaceId,
            applicationId,
            workspaceId,
            applicationId);

    return new DeliveryDetailView(summary, payload, attempts, lineage);
  }

  public DeliverySummaryView retryDelivery(
      AuthenticatedUser actor, UUID workspaceId, UUID applicationId, UUID deliveryId) {
    workspaceService.requireRole(actor, workspaceId, Role.MAINTAINER);
    return retryExecutor.execute(
        () -> retryDeliveryInTransaction(actor, workspaceId, applicationId, deliveryId));
  }

  private DeliverySummaryView retryDeliveryInTransaction(
      AuthenticatedUser actor, UUID workspaceId, UUID applicationId, UUID deliveryId) {
    requireEnabledApplicationForShare(
        workspaceId,
        applicationId,
        "This application is disabled. Re-enable the application before retrying deliveries.");

    DeliveryGate gate = lockDeliveryWithGate(workspaceId, applicationId, deliveryId);
    if ("IN_FLIGHT".equals(gate.status())) {
      throw ApiException.conflict(
          "DELIVERY_IN_FLIGHT",
          "Cannot retry a delivery that is currently in-flight with a worker.");
    }
    if (!"PENDING".equals(gate.status())) {
      throw ApiException.conflict(
          "DELIVERY_NOT_RETRYABLE",
          "Only pending deliveries can be retried immediately. Use replay for completed deliveries.");
    }
    if (gate.attemptCount() >= gate.maxAttempts()) {
      throw ApiException.conflict(
          "ATTEMPTS_EXHAUSTED", "Maximum delivery attempts have already been exhausted.");
    }
    if (gate.payloadPurged()) {
      throw ApiException.conflict(
          "PAYLOAD_PURGED", "Cannot retry an event whose payload has already been purged.");
    }
    if (!gate.retryHorizonAt().isAfter(gate.dbNow())) {
      throw ApiException.conflict(
          "RETRY_HORIZON_EXHAUSTED",
          "The immutable event retry horizon has expired; this delivery can no longer be retried.");
    }
    if (gate.endpointDeleted()) {
      throw ApiException.conflict(
          "ENDPOINT_DELETED", "Cannot retry because the target endpoint has been deleted.");
    }
    if (!"ACTIVE".equals(gate.endpointStatus())) {
      throw ApiException.conflict(
          "ENDPOINT_NOT_ACTIVE",
          "Cannot retry while the target endpoint is " + gate.endpointStatus() + ".");
    }

    jdbc.update(
        """
        UPDATE nexora.delivery
           SET next_attempt_at = clock_timestamp(), updated_at = clock_timestamp()
         WHERE id = ? AND workspace_id = ? AND application_id = ? AND status = 'PENDING'
        """,
        deliveryId,
        workspaceId,
        applicationId);
    audit.recordUser(
        workspaceId,
        actor.userId(),
        "delivery.retried",
        "delivery",
        deliveryId,
        Map.of("eventId", gate.eventId().toString(), "endpointId", gate.endpointId().toString()));
    return findDeliverySummary(workspaceId, applicationId, deliveryId);
  }

  public DeliverySummaryView replayDelivery(
      AuthenticatedUser actor, UUID workspaceId, UUID applicationId, UUID deliveryId) {
    workspaceService.requireRole(actor, workspaceId, Role.MAINTAINER);
    return retryExecutor.execute(
        () -> replayDeliveryInTransaction(actor, workspaceId, applicationId, deliveryId));
  }

  private DeliverySummaryView replayDeliveryInTransaction(
      AuthenticatedUser actor, UUID workspaceId, UUID applicationId, UUID deliveryId) {
    requireEnabledApplicationForShare(
        workspaceId,
        applicationId,
        "This application is disabled. Re-enable the application before replaying deliveries.");

    DeliveryGate gate = lockDeliveryWithGate(workspaceId, applicationId, deliveryId);
    if ("PENDING".equals(gate.status()) || "IN_FLIGHT".equals(gate.status())) {
      throw ApiException.conflict(
          "DELIVERY_NOT_TERMINAL",
          "Only terminal (FAILED or SUCCEEDED) deliveries can be replayed.");
    }
    if (gate.endpointDeleted()) {
      throw ApiException.conflict(
          "ENDPOINT_DELETED", "Cannot replay because the target endpoint has been deleted.");
    }
    if (!"ACTIVE".equals(gate.endpointStatus())) {
      String suffix =
          gate.endpointDisabledReason() != null ? " (" + gate.endpointDisabledReason() + ")" : "";
      throw ApiException.conflict(
          "ENDPOINT_NOT_ACTIVE",
          "Cannot replay while the target endpoint is "
              + gate.endpointStatus()
              + suffix
              + ". Reactivate an eligible endpoint first.");
    }
    if (gate.payloadPurged()) {
      throw ApiException.conflict(
          "PAYLOAD_PURGED", "Cannot replay an event whose payload has already been purged.");
    }
    if (!gate.retryHorizonAt().isAfter(gate.dbNow())) {
      throw ApiException.conflict(
          "RETRY_HORIZON_EXHAUSTED",
          "The immutable event retry horizon has expired; expired events cannot be replayed.");
    }

    UUID childId =
        insertReplayChild(
            workspaceId, applicationId, gate.eventId(), gate.endpointId(), deliveryId);
    audit.recordUser(
        workspaceId,
        actor.userId(),
        "delivery.replayed",
        "delivery",
        childId,
        Map.of(
            "replayOfDeliveryId",
            deliveryId.toString(),
            "eventId",
            gate.eventId().toString(),
            "endpointId",
            gate.endpointId().toString()));
    return findDeliverySummary(workspaceId, applicationId, childId);
  }

  public BatchReplayResult replayEndpointFailures(
      AuthenticatedUser actor,
      UUID workspaceId,
      UUID applicationId,
      UUID endpointId,
      Integer rawLimit,
      Instant from,
      Instant to) {
    workspaceService.requireRole(actor, workspaceId, Role.MAINTAINER);
    int limit =
        KeysetCursor.normalizeLimit(rawLimit, DEFAULT_BATCH_REPLAY_LIMIT, MAX_BATCH_REPLAY_LIMIT);
    if (from != null && to != null && from.isAfter(to)) {
      throw ApiException.badRequest(
          "INVALID_TIME_RANGE", "'from' must not be after 'to'.", List.of());
    }
    return retryExecutor.execute(
        () ->
            replayEndpointFailuresInTransaction(
                actor, workspaceId, applicationId, endpointId, limit, from, to));
  }

  private BatchReplayResult replayEndpointFailuresInTransaction(
      AuthenticatedUser actor,
      UUID workspaceId,
      UUID applicationId,
      UUID endpointId,
      int limit,
      Instant from,
      Instant to) {
    requireEnabledApplicationForShare(
        workspaceId,
        applicationId,
        "This application is disabled. Re-enable the application before running batch replay.");

    record EndpointRow(String status, String disabledReason, boolean deleted) {}
    List<EndpointRow> endpoints =
        jdbc.query(
            """
            SELECT status, disabled_reason, deleted_at
              FROM nexora.endpoint
             WHERE id = ? AND workspace_id = ? AND application_id = ?
             FOR UPDATE
            """,
            (rs, i) ->
                new EndpointRow(
                    rs.getString("status"),
                    rs.getString("disabled_reason"),
                    rs.getTimestamp("deleted_at") != null),
            endpointId,
            workspaceId,
            applicationId);
    if (endpoints.isEmpty()) {
      throw ApiException.notFound("ENDPOINT_NOT_FOUND", "No such endpoint.");
    }
    EndpointRow ep = endpoints.get(0);
    if (ep.deleted()) {
      throw ApiException.conflict(
          "ENDPOINT_DELETED", "Cannot batch-replay because the target endpoint has been deleted.");
    }
    if (!"ACTIVE".equals(ep.status())) {
      String suffix = ep.disabledReason() != null ? " (" + ep.disabledReason() + ")" : "";
      throw ApiException.conflict(
          "ENDPOINT_NOT_ACTIVE",
          "Cannot batch-replay while the target endpoint is " + ep.status() + suffix + ".");
    }

    StringBuilder filterSql =
        new StringBuilder(
            """
            SELECT d.id, d.event_id
              FROM nexora.delivery d
              JOIN nexora.event e
                ON e.id = d.event_id AND e.workspace_id = d.workspace_id AND e.application_id = d.application_id
             WHERE d.workspace_id = ?
               AND d.application_id = ?
               AND d.endpoint_id = ?
               AND d.status = 'FAILED'
               AND NOT EXISTS (
                   SELECT 1 FROM nexora.delivery child WHERE child.replay_of_delivery_id = d.id
               )
            """);
    List<Object> params = new ArrayList<>();
    params.add(workspaceId);
    params.add(applicationId);
    params.add(endpointId);
    if (from != null) {
      filterSql.append(" AND d.created_at >= ?");
      params.add(Timestamp.from(from));
    }
    if (to != null) {
      filterSql.append(" AND d.created_at <= ?");
      params.add(Timestamp.from(to));
    }

    // Count un-replayed leaf failures skipped due to purged payloads or expired retry horizons.
    Integer skippedCount =
        jdbc.queryForObject(
            "SELECT count(*) FROM ("
                + filterSql
                + " AND (e.payload_purged_at IS NOT NULL OR e.payload IS NULL OR e.retry_horizon_at <= clock_timestamp())) skipped",
            Integer.class,
            params.toArray());

    List<Object> candidateParams = new ArrayList<>(params);
    candidateParams.add(limit);
    String candidateSql =
        filterSql
            + """
              AND e.payload_purged_at IS NULL
              AND e.payload IS NOT NULL
              AND e.retry_horizon_at > clock_timestamp()
            ORDER BY d.created_at ASC, d.id ASC
            LIMIT ?
            FOR UPDATE OF d SKIP LOCKED
            """;
    record Candidate(UUID deliveryId, UUID eventId) {}
    List<Candidate> candidates =
        jdbc.query(
            candidateSql,
            (rs, i) ->
                new Candidate(rs.getObject("id", UUID.class), rs.getObject("event_id", UUID.class)),
            candidateParams.toArray());

    List<UUID> replayedIds = new ArrayList<>(candidates.size());
    for (Candidate candidate : candidates) {
      UUID childId =
          insertReplayChild(
              workspaceId, applicationId, candidate.eventId(), endpointId, candidate.deliveryId());
      replayedIds.add(childId);
    }

    if (!replayedIds.isEmpty()) {
      audit.recordUser(
          workspaceId,
          actor.userId(),
          "delivery.batch_replayed",
          "endpoint",
          endpointId,
          Map.of("replayedCount", replayedIds.size(), "limit", limit));
    }
    return new BatchReplayResult(
        replayedIds.size(), skippedCount == null ? 0 : skippedCount, replayedIds);
  }

  public KeysetCursor.PageResponse<AuditEventView> listAuditEvents(
      AuthenticatedUser actor,
      UUID workspaceId,
      String targetType,
      UUID targetId,
      String action,
      String cursor,
      Integer rawLimit) {
    workspaceService.requireRole(actor, workspaceId, Role.VIEWER);
    int limit = KeysetCursor.normalizeLimit(rawLimit);
    KeysetCursor.Position pos = KeysetCursor.decode(cursor);
    String normTargetType = normalizeFilter(targetType);
    String normAction = normalizeFilter(action);

    StringBuilder sql =
        new StringBuilder(
            """
            SELECT a.id, a.actor_kind, a.actor_id, u.username AS actor_username,
                   a.action, a.target_type, a.target_id, a.metadata::text AS metadata_json,
                   a.created_at
              FROM nexora.audit_event a
              LEFT JOIN nexora.user_account u ON u.id = a.actor_id
             WHERE a.workspace_id = ?
            """);
    List<Object> params = new ArrayList<>();
    params.add(workspaceId);
    if (normTargetType != null) {
      sql.append(" AND a.target_type = ?");
      params.add(normTargetType);
    }
    if (targetId != null) {
      sql.append(" AND a.target_id = ?");
      params.add(targetId);
    }
    if (normAction != null) {
      sql.append(" AND a.action = ?");
      params.add(normAction);
    }
    if (pos != null) {
      sql.append(" AND (a.created_at, a.id) < (?, ?)");
      params.add(Timestamp.from(pos.timestamp()));
      params.add(pos.id());
    }
    sql.append(" ORDER BY a.created_at DESC, a.id DESC LIMIT ?");
    params.add(limit + 1);

    List<AuditEventView> fetched =
        jdbc.query(
            sql.toString(),
            (rs, i) ->
                new AuditEventView(
                    rs.getObject("id", UUID.class),
                    rs.getString("actor_kind"),
                    rs.getObject("actor_id", UUID.class),
                    rs.getString("actor_username"),
                    rs.getString("action"),
                    rs.getString("target_type"),
                    rs.getObject("target_id", UUID.class),
                    parseMetadata(rs.getString("metadata_json")),
                    rs.getTimestamp("created_at").toInstant()),
            params.toArray());

    boolean hasMore = fetched.size() > limit;
    List<AuditEventView> items = hasMore ? fetched.subList(0, limit) : fetched;
    String nextCursor =
        hasMore
            ? KeysetCursor.encode(
                items.get(items.size() - 1).createdAt(), items.get(items.size() - 1).id())
            : null;
    return new KeysetCursor.PageResponse<>(items, nextCursor, hasMore);
  }

  private UUID insertReplayChild(
      UUID workspaceId, UUID applicationId, UUID eventId, UUID endpointId, UUID parentDeliveryId) {
    UUID candidateId = UUID.randomUUID();
    List<UUID> inserted =
        jdbc.queryForList(
            """
            INSERT INTO nexora.delivery
              (id, workspace_id, application_id, event_id, endpoint_id, replay_of_delivery_id,
               status, attempt_count, max_attempts, next_attempt_at)
            VALUES (?, ?, ?, ?, ?, ?, 'PENDING', 0, ?, clock_timestamp())
            ON CONFLICT (replay_of_delivery_id) WHERE replay_of_delivery_id IS NOT NULL DO NOTHING
            RETURNING id
            """,
            UUID.class,
            candidateId,
            workspaceId,
            applicationId,
            eventId,
            endpointId,
            parentDeliveryId,
            DEFAULT_MAX_ATTEMPTS);
    if (!inserted.isEmpty()) {
      return inserted.get(0);
    }
    List<UUID> existingChild =
        jdbc.queryForList(
            """
            SELECT id
              FROM nexora.delivery
             WHERE replay_of_delivery_id = ? AND workspace_id = ? AND application_id = ?
             LIMIT 1
            """,
            UUID.class,
            parentDeliveryId,
            workspaceId,
            applicationId);
    String detail =
        existingChild.isEmpty()
            ? ""
            : " Existing child replay delivery: " + existingChild.get(0) + ".";
    throw ApiException.conflict(
        "DELIVERY_ALREADY_REPLAYED",
        "This delivery already has a replay child in its lineage." + detail);
  }

  private record DeliveryGate(
      UUID id,
      UUID eventId,
      UUID endpointId,
      String status,
      int attemptCount,
      int maxAttempts,
      Instant retryHorizonAt,
      boolean payloadPurged,
      String endpointStatus,
      String endpointDisabledReason,
      boolean endpointDeleted,
      Instant dbNow) {}

  private DeliveryGate lockDeliveryWithGate(UUID workspaceId, UUID applicationId, UUID deliveryId) {
    // Acquire locks strictly in canonical hierarchy (application FOR SHARE -> endpoint FOR SHARE
    // -> delivery FOR UPDATE) across separate statements so planner join ordering cannot invert
    // locks against worker or endpoint-deletion paths.
    List<UUID> endpointRefs =
        jdbc.queryForList(
            "SELECT endpoint_id FROM nexora.delivery WHERE id = ? AND workspace_id = ? AND application_id = ?",
            UUID.class,
            deliveryId,
            workspaceId,
            applicationId);
    if (endpointRefs.isEmpty()) {
      throw ApiException.notFound("DELIVERY_NOT_FOUND", "No such delivery was found.");
    }
    UUID endpointId = endpointRefs.get(0);

    record LockedEndpoint(String status, String disabledReason, boolean deleted) {}
    List<LockedEndpoint> endpoints =
        jdbc.query(
            """
            SELECT status, disabled_reason, (deleted_at IS NOT NULL) AS deleted
              FROM nexora.endpoint
             WHERE id = ? AND workspace_id = ? AND application_id = ?
             FOR SHARE
            """,
            (rs, i) ->
                new LockedEndpoint(
                    rs.getString("status"),
                    rs.getString("disabled_reason"),
                    rs.getBoolean("deleted")),
            endpointId,
            workspaceId,
            applicationId);
    if (endpoints.isEmpty()) {
      throw ApiException.notFound("ENDPOINT_NOT_FOUND", "No such endpoint.");
    }
    LockedEndpoint ep = endpoints.get(0);

    List<DeliveryGate> found =
        jdbc.query(
            """
            SELECT d.id, d.event_id, d.endpoint_id, d.status, d.attempt_count, d.max_attempts,
                   e.retry_horizon_at, (e.payload_purged_at IS NOT NULL OR e.payload IS NULL) AS payload_purged,
                   clock_timestamp() AS db_now
              FROM nexora.delivery d
              JOIN nexora.event e
                ON e.id = d.event_id AND e.workspace_id = d.workspace_id AND e.application_id = d.application_id
             WHERE d.id = ? AND d.workspace_id = ? AND d.application_id = ?
             FOR UPDATE OF d
            """,
            (rs, i) ->
                new DeliveryGate(
                    rs.getObject("id", UUID.class),
                    rs.getObject("event_id", UUID.class),
                    rs.getObject("endpoint_id", UUID.class),
                    rs.getString("status"),
                    rs.getInt("attempt_count"),
                    rs.getInt("max_attempts"),
                    rs.getTimestamp("retry_horizon_at").toInstant(),
                    rs.getBoolean("payload_purged"),
                    ep.status(),
                    ep.disabledReason(),
                    ep.deleted(),
                    rs.getTimestamp("db_now").toInstant()),
            deliveryId,
            workspaceId,
            applicationId);
    if (found.isEmpty()) {
      throw ApiException.notFound("DELIVERY_NOT_FOUND", "No such delivery was found.");
    }
    return found.get(0);
  }

  private DeliverySummaryView findDeliverySummary(
      UUID workspaceId, UUID applicationId, UUID deliveryId) {
    List<DeliverySummaryView> found =
        jdbc.query(
            DELIVERY_SELECT_BASE
                + " WHERE d.id = ? AND d.workspace_id = ? AND d.application_id = ?",
            OperationsService::mapDeliverySummary,
            deliveryId,
            workspaceId,
            applicationId);
    if (found.isEmpty()) {
      throw ApiException.notFound("DELIVERY_NOT_FOUND", "No such delivery was found.");
    }
    return found.get(0);
  }

  private void requireApplication(UUID workspaceId, UUID applicationId) {
    Integer found =
        jdbc.queryForObject(
            "SELECT count(*) FROM nexora.application WHERE id = ? AND workspace_id = ?",
            Integer.class,
            applicationId,
            workspaceId);
    if (found == null || found == 0) {
      throw ApiException.notFound("APPLICATION_NOT_FOUND", "No such application was found.");
    }
  }

  private void requireEnabledApplicationForShare(
      UUID workspaceId, UUID applicationId, String disabledMessage) {
    List<Boolean> states =
        jdbc.queryForList(
            "SELECT enabled FROM nexora.application WHERE id = ? AND workspace_id = ? FOR SHARE",
            Boolean.class,
            applicationId,
            workspaceId);
    if (states.isEmpty()) {
      throw ApiException.notFound("APPLICATION_NOT_FOUND", "No such application was found.");
    }
    if (!Boolean.TRUE.equals(states.get(0))) {
      throw ApiException.conflict("APPLICATION_DISABLED", disabledMessage);
    }
  }

  private static String normalizeDeliveryStatus(String rawStatus) {
    String trimmed = normalizeFilter(rawStatus);
    if (trimmed == null) {
      return null;
    }
    String upper = trimmed.toUpperCase(Locale.ROOT);
    if (!VALID_DELIVERY_STATUSES.contains(upper)) {
      throw ApiException.badRequest(
          "INVALID_DELIVERY_STATUS",
          "status must be one of PENDING, IN_FLIGHT, SUCCEEDED or FAILED.",
          List.of());
    }
    return upper;
  }

  private static String normalizeFilter(String raw) {
    if (raw == null || raw.isBlank()) {
      return null;
    }
    String trimmed = raw.trim();
    if (trimmed.length() > 120) {
      throw ApiException.badRequest(
          "INVALID_FILTER", "Filter value exceeds maximum length of 120.", List.of());
    }
    return trimmed;
  }

  private Map<String, Object> parseMetadata(String json) {
    if (json == null || json.isBlank()) {
      return Map.of();
    }
    try {
      return objectMapper.readValue(json, MAP_TYPE);
    } catch (Exception ignored) {
      return Map.of();
    }
  }

  private static final String DELIVERY_SELECT_BASE =
      """
      SELECT d.id, d.event_id, e.event_type, e.content_type, e.received_at, e.retry_horizon_at,
             d.endpoint_id, ep.name AS endpoint_name, ep.url AS endpoint_url,
             ep.status AS endpoint_status, ep.disabled_reason AS endpoint_disabled_reason,
             d.replay_of_delivery_id, child.id AS child_replay_delivery_id,
             d.status, d.attempt_count, d.max_attempts,
             d.next_attempt_at, d.claimed_at, d.lease_expires_at,
             d.terminal_reason, d.last_status_code, d.last_latency_ms, d.last_error_category,
             d.created_at, d.updated_at
        FROM nexora.delivery d
        JOIN nexora.event e
          ON e.id = d.event_id AND e.workspace_id = d.workspace_id AND e.application_id = d.application_id
        JOIN nexora.endpoint ep
          ON ep.id = d.endpoint_id AND ep.workspace_id = d.workspace_id AND ep.application_id = d.application_id
        LEFT JOIN nexora.delivery child
          ON child.replay_of_delivery_id = d.id
         AND child.workspace_id = d.workspace_id
         AND child.application_id = d.application_id
      """;

  private static DeliverySummaryView mapDeliverySummary(ResultSet rs, int rowNum)
      throws SQLException {
    return new DeliverySummaryView(
        rs.getObject("id", UUID.class),
        rs.getObject("event_id", UUID.class),
        rs.getString("event_type"),
        rs.getString("content_type"),
        rs.getTimestamp("received_at").toInstant(),
        rs.getTimestamp("retry_horizon_at").toInstant(),
        rs.getObject("endpoint_id", UUID.class),
        rs.getString("endpoint_name"),
        rs.getString("endpoint_url"),
        rs.getString("endpoint_status"),
        rs.getString("endpoint_disabled_reason"),
        rs.getObject("replay_of_delivery_id", UUID.class),
        rs.getObject("child_replay_delivery_id", UUID.class),
        rs.getString("status"),
        rs.getInt("attempt_count"),
        rs.getInt("max_attempts"),
        instantOrNull(rs.getTimestamp("next_attempt_at")),
        instantOrNull(rs.getTimestamp("claimed_at")),
        instantOrNull(rs.getTimestamp("lease_expires_at")),
        rs.getString("terminal_reason"),
        (Integer) rs.getObject("last_status_code"),
        (Integer) rs.getObject("last_latency_ms"),
        rs.getString("last_error_category"),
        rs.getTimestamp("created_at").toInstant(),
        rs.getTimestamp("updated_at").toInstant());
  }

  private static Instant instantOrNull(Timestamp ts) {
    return ts == null ? null : ts.toInstant();
  }

  private static void validateTimeWindow(Instant from, Instant to) {
    if (from != null && to != null && from.isAfter(to)) {
      throw ApiException.badRequest(
          "INVALID_TIME_RANGE", "'from' must not be later than 'to'.", List.of());
    }
  }

  private static String escapeLike(String value) {
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
  }
}

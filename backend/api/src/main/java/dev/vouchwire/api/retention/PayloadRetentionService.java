package dev.vouchwire.api.retention;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Bounded, idempotent payload retention service. Clears {@code nexora.event.payload} and stamps
 * {@code payload_purged_at} for expired events while preserving metadata, deliveries, attempt
 * history, and audit lineage.
 */
@Service
public class PayloadRetentionService {

  private static final Logger log = LoggerFactory.getLogger(PayloadRetentionService.class);
  private static final int MAX_BATCHES_PER_RUN = 200;

  private static final String PURGE_BATCH_SQL =
      """
      WITH eligible AS (
        SELECT e.id, e.workspace_id, e.application_id
          FROM nexora.event e
         WHERE e.payload_purged_at IS NULL
           AND e.received_at < clock_timestamp() - make_interval(days => ?)
           AND e.retry_horizon_at <= clock_timestamp()
           AND NOT EXISTS (
             SELECT 1
               FROM nexora.delivery d
              WHERE d.event_id = e.id
                AND d.workspace_id = e.workspace_id
                AND d.application_id = e.application_id
                AND d.status IN ('PENDING', 'IN_FLIGHT')
           )
         ORDER BY e.received_at ASC, e.id ASC
         LIMIT ?
         FOR UPDATE OF e SKIP LOCKED
      )
      UPDATE nexora.event e
         SET payload = NULL,
             payload_purged_at = clock_timestamp()
        FROM eligible
       WHERE e.id = eligible.id
         AND e.workspace_id = eligible.workspace_id
         AND e.application_id = eligible.application_id
      """;

  private final JdbcTemplate jdbc;
  private final TransactionTemplate batchTx;
  private final PayloadRetentionProperties properties;
  private final Counter purgedEventsCounter;
  private final Counter runsSuccessCounter;
  private final Counter runsFailureCounter;
  private final AtomicLong lastRunEpochSeconds = new AtomicLong(0);

  public PayloadRetentionService(
      JdbcTemplate jdbc,
      PlatformTransactionManager transactionManager,
      PayloadRetentionProperties properties,
      MeterRegistry meterRegistry) {
    this.jdbc = jdbc;
    this.batchTx = new TransactionTemplate(transactionManager);
    this.batchTx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    this.properties = properties;

    this.purgedEventsCounter =
        Counter.builder("vouchwire_retention_purged_events_total")
            .description("Total expired event payloads purged by retention")
            .register(meterRegistry);
    this.runsSuccessCounter =
        Counter.builder("vouchwire_retention_runs_total")
            .tag("outcome", "success")
            .description("Total completed payload retention runs")
            .register(meterRegistry);
    this.runsFailureCounter =
        Counter.builder("vouchwire_retention_runs_total")
            .tag("outcome", "failure")
            .description("Total failed payload retention runs")
            .register(meterRegistry);
    Gauge.builder("vouchwire_retention_enabled", () -> properties.enabled() ? 1.0 : 0.0)
        .description("1 when scheduled payload retention is explicitly enabled, 0 when disabled")
        .register(meterRegistry);
    Gauge.builder(
            "vouchwire_retention_last_run_timestamp_seconds", lastRunEpochSeconds, AtomicLong::get)
        .description("Unix epoch seconds of the most recent payload retention run")
        .register(meterRegistry);
  }

  public record RetentionRunResult(int purgedEvents, int batchesExecuted, boolean hitRunCap) {}

  /**
   * Purges expired payloads in bounded transactions using the configured retention window and batch
   * size.
   */
  public RetentionRunResult purgeExpiredPayloads() {
    return purgeExpiredPayloads(properties.payloadDays(), properties.batchSize());
  }

  public RetentionRunResult purgeExpiredPayloads(int payloadDays, int batchSize) {
    if (payloadDays < PayloadRetentionProperties.MIN_PAYLOAD_DAYS
        || payloadDays > PayloadRetentionProperties.MAX_PAYLOAD_DAYS) {
      throw new IllegalArgumentException("Invalid payloadDays: " + payloadDays);
    }
    if (batchSize < PayloadRetentionProperties.MIN_BATCH_SIZE
        || batchSize > PayloadRetentionProperties.MAX_BATCH_SIZE) {
      throw new IllegalArgumentException("Invalid batchSize: " + batchSize);
    }

    int totalPurged = 0;
    int batches = 0;
    boolean hitRunCap = false;

    try {
      while (batches < MAX_BATCHES_PER_RUN) {
        Integer updated =
            batchTx.execute(status -> jdbc.update(PURGE_BATCH_SQL, payloadDays, batchSize));
        int batchCount = updated == null ? 0 : updated;
        batches++;
        totalPurged += batchCount;
        if (batchCount > 0) {
          purgedEventsCounter.increment(batchCount);
        }
        if (batchCount < batchSize) {
          break;
        }
        if (batches == MAX_BATCHES_PER_RUN) {
          hitRunCap = true;
        }
      }
      runsSuccessCounter.increment();
      lastRunEpochSeconds.set(Instant.now().getEpochSecond());
      if (totalPurged > 0 || hitRunCap) {
        log.info(
            "Payload retention run completed: purgedEvents={}, batches={}, payloadDays={}, hitRunCap={}",
            totalPurged,
            batches,
            payloadDays,
            hitRunCap);
      }
      return new RetentionRunResult(totalPurged, batches, hitRunCap);
    } catch (RuntimeException ex) {
      runsFailureCounter.increment();
      lastRunEpochSeconds.set(Instant.now().getEpochSecond());
      throw ex;
    }
  }
}

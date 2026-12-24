package dev.vouchwire.api.shared.observability;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.annotation.PreDestroy;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Publishes low-cardinality PostgreSQL delivery queue backlog gauges to Micrometer/Prometheus on a
 * bounded 15-second refresh cadence so scrape endpoints never issue unbounded queries per request.
 */
@Configuration(proxyBeanMethods = false)
public class ApiQueueMetricsConfiguration {

  private static final Logger log = LoggerFactory.getLogger(ApiQueueMetricsConfiguration.class);

  private final JdbcTemplate jdbc;
  private final AtomicLong pendingCount = new AtomicLong(0);
  private final AtomicLong inFlightCount = new AtomicLong(0);
  private final AtomicLong oldestPendingAgeSeconds = new AtomicLong(0);
  private final ScheduledExecutorService scheduler;

  public ApiQueueMetricsConfiguration(JdbcTemplate jdbc, MeterRegistry registry) {
    this.jdbc = jdbc;
    Gauge.builder("vouchwire_deliveries_pending", pendingCount, AtomicLong::get)
        .description("Total webhook deliveries currently in PENDING status")
        .register(registry);
    Gauge.builder("vouchwire_deliveries_in_flight", inFlightCount, AtomicLong::get)
        .description("Total webhook deliveries currently in IN_FLIGHT status")
        .register(registry);
    Gauge.builder("vouchwire_oldest_pending_age_seconds", oldestPendingAgeSeconds, AtomicLong::get)
        .description("Age in seconds of the oldest overdue PENDING delivery")
        .register(registry);

    this.scheduler =
        Executors.newSingleThreadScheduledExecutor(
            r -> {
              Thread t = new Thread(r, "vouchwire-queue-metrics");
              t.setDaemon(true);
              return t;
            });
    this.scheduler.scheduleWithFixedDelay(this::refreshSafely, 5, 15, TimeUnit.SECONDS);
  }

  private void refreshSafely() {
    try {
      jdbc.query(
          "SELECT"
              + " count(*) FILTER (WHERE status = 'PENDING') AS pending_cnt,"
              + " count(*) FILTER (WHERE status = 'IN_FLIGHT') AS in_flight_cnt,"
              + " COALESCE(FLOOR(EXTRACT(EPOCH FROM (clock_timestamp() -"
              + " MIN(next_attempt_at) FILTER (WHERE status = 'PENDING' AND next_attempt_at < clock_timestamp())))), 0) AS oldest_age"
              + " FROM nexora.delivery WHERE status IN ('PENDING', 'IN_FLIGHT')",
          rs -> {
            if (rs.next()) {
              pendingCount.set(rs.getLong("pending_cnt"));
              inFlightCount.set(rs.getLong("in_flight_cnt"));
              oldestPendingAgeSeconds.set(Math.max(0L, rs.getLong("oldest_age")));
            }
          });
    } catch (Exception ex) {
      log.debug("Failed to refresh queue backlog gauges: {}", ex.getMessage());
    }
  }

  @PreDestroy
  public void shutdown() {
    scheduler.shutdownNow();
  }
}

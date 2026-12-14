package dev.vouchwire.worker.delivery;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Validated runtime controls for the worker execution loop, periodic reaper, and graceful drain.
 */
@ConfigurationProperties(prefix = "vouchwire.delivery.worker")
public record DeliveryWorkerProperties(
    Boolean enabled,
    Integer concurrency,
    Duration pollInterval,
    Duration reapInterval,
    Integer reapBatchSize,
    Duration shutdownTimeout) {

  private static final int DEFAULT_CONCURRENCY = 4;
  private static final int MIN_CONCURRENCY = 1;
  private static final int MAX_CONCURRENCY = 64;

  private static final Duration DEFAULT_POLL_INTERVAL = Duration.ofMillis(500);
  private static final Duration MIN_POLL_INTERVAL = Duration.ofMillis(25);
  private static final Duration MAX_POLL_INTERVAL = Duration.ofSeconds(30);

  private static final Duration DEFAULT_REAP_INTERVAL = Duration.ofSeconds(5);
  private static final Duration MIN_REAP_INTERVAL = Duration.ofMillis(50);
  private static final Duration MAX_REAP_INTERVAL = Duration.ofMinutes(5);

  private static final int DEFAULT_REAP_BATCH_SIZE = 50;
  private static final int MIN_REAP_BATCH_SIZE = 1;
  private static final int MAX_REAP_BATCH_SIZE = 500;

  private static final Duration DEFAULT_SHUTDOWN_TIMEOUT = Duration.ofSeconds(15);
  private static final Duration MIN_SHUTDOWN_TIMEOUT = Duration.ofMillis(200);
  private static final Duration MAX_SHUTDOWN_TIMEOUT = Duration.ofSeconds(120);

  public DeliveryWorkerProperties {
    enabled = enabled == null ? Boolean.FALSE : enabled;
    concurrency = concurrency == null ? DEFAULT_CONCURRENCY : concurrency;
    pollInterval = pollInterval == null ? DEFAULT_POLL_INTERVAL : pollInterval;
    reapInterval = reapInterval == null ? DEFAULT_REAP_INTERVAL : reapInterval;
    reapBatchSize = reapBatchSize == null ? DEFAULT_REAP_BATCH_SIZE : reapBatchSize;
    shutdownTimeout = shutdownTimeout == null ? DEFAULT_SHUTDOWN_TIMEOUT : shutdownTimeout;

    requireIntWithin("concurrency", concurrency, MIN_CONCURRENCY, MAX_CONCURRENCY);
    requireDurationWithin("pollInterval", pollInterval, MIN_POLL_INTERVAL, MAX_POLL_INTERVAL);
    requireDurationWithin("reapInterval", reapInterval, MIN_REAP_INTERVAL, MAX_REAP_INTERVAL);
    requireIntWithin("reapBatchSize", reapBatchSize, MIN_REAP_BATCH_SIZE, MAX_REAP_BATCH_SIZE);
    requireDurationWithin(
        "shutdownTimeout", shutdownTimeout, MIN_SHUTDOWN_TIMEOUT, MAX_SHUTDOWN_TIMEOUT);
  }

  private static void requireIntWithin(String name, int value, int min, int max) {
    if (value < min || value > max) {
      throw new IllegalArgumentException(
          name + " must be between " + min + " and " + max + " but was " + value);
    }
  }

  private static void requireDurationWithin(
      String name, Duration value, Duration min, Duration max) {
    if (value.compareTo(min) < 0 || value.compareTo(max) > 0) {
      throw new IllegalArgumentException(
          name + " must be between " + min + " and " + max + " but was " + value);
    }
  }
}

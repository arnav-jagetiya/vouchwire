package dev.vouchwire.api.retention;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Configuration properties for scheduled outbound webhook payload retention cleanup.
 *
 * <p>Disabled by default across all profiles so operators must explicitly opt in via {@code
 * PAYLOAD_RETENTION_ENABLED=true}.
 */
@ConfigurationProperties(prefix = "vouchwire.retention")
public record PayloadRetentionProperties(
    @DefaultValue("false") boolean enabled,
    @DefaultValue("90") int payloadDays,
    @DefaultValue("500") int batchSize,
    @DefaultValue("PT1H") Duration pollInterval,
    @DefaultValue("PT1M") Duration initialDelay) {

  public static final int MIN_PAYLOAD_DAYS = 1;
  public static final int MAX_PAYLOAD_DAYS = 3650;
  public static final int MIN_BATCH_SIZE = 1;
  public static final int MAX_BATCH_SIZE = 5000;
  public static final Duration MIN_POLL_INTERVAL = Duration.ofSeconds(10);

  public PayloadRetentionProperties {
    if (payloadDays < MIN_PAYLOAD_DAYS || payloadDays > MAX_PAYLOAD_DAYS) {
      throw new IllegalArgumentException(
          "vouchwire.retention.payload-days must be between "
              + MIN_PAYLOAD_DAYS
              + " and "
              + MAX_PAYLOAD_DAYS);
    }
    if (batchSize < MIN_BATCH_SIZE || batchSize > MAX_BATCH_SIZE) {
      throw new IllegalArgumentException(
          "vouchwire.retention.batch-size must be between "
              + MIN_BATCH_SIZE
              + " and "
              + MAX_BATCH_SIZE);
    }
    if (pollInterval == null || pollInterval.compareTo(MIN_POLL_INTERVAL) < 0) {
      throw new IllegalArgumentException(
          "vouchwire.retention.poll-interval must be at least " + MIN_POLL_INTERVAL);
    }
    if (initialDelay == null || initialDelay.isNegative()) {
      throw new IllegalArgumentException("vouchwire.retention.initial-delay must be non-negative");
    }
  }
}

package dev.vouchwire.worker.delivery;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Validated retry bounds from the approved B0 Revision 5 configuration table.
 *
 * <p>Defaults are a 60 second base and a 6 hour cap. The base must stay between 5 seconds and 5
 * minutes; the cap between 1 minute and 24 hours. Invalid values fail worker startup rather than
 * silently falling back.
 */
@ConfigurationProperties(prefix = "vouchwire.delivery.retry")
public record DeliveryRetryProperties(Duration baseDelay, Duration cap) {

  private static final Duration DEFAULT_BASE = Duration.ofSeconds(60);
  private static final Duration DEFAULT_CAP = Duration.ofHours(6);
  private static final Duration MIN_BASE = Duration.ofSeconds(5);
  private static final Duration MAX_BASE = Duration.ofMinutes(5);
  private static final Duration MIN_CAP = Duration.ofMinutes(1);
  private static final Duration MAX_CAP = Duration.ofHours(24);

  public DeliveryRetryProperties {
    baseDelay = baseDelay == null ? DEFAULT_BASE : baseDelay;
    cap = cap == null ? DEFAULT_CAP : cap;
    requireWithin("baseDelay", baseDelay, MIN_BASE, MAX_BASE);
    requireWithin("cap", cap, MIN_CAP, MAX_CAP);
    if (baseDelay.compareTo(cap) > 0) {
      throw new IllegalArgumentException(
          "baseDelay (" + baseDelay + ") must not exceed cap (" + cap + ")");
    }
  }

  private static void requireWithin(String name, Duration value, Duration min, Duration max) {
    if (value.compareTo(min) < 0 || value.compareTo(max) > 0) {
      throw new IllegalArgumentException(
          name + " must be between " + min + " and " + max + " but was " + value);
    }
  }
}

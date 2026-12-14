package dev.vouchwire.worker.delivery;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Lease bound from the approved B0 Revision 5 configuration table.
 *
 * <p>The lease must exceed the HTTP timeout plus margin; there is no renewal in B0 because one
 * attempt is one bounded HTTP call. Defaults to 60 seconds and validates 15–300 seconds at startup.
 */
@ConfigurationProperties(prefix = "vouchwire.delivery.lease")
public record DeliveryLeaseProperties(Duration duration) {

  private static final Duration DEFAULT = Duration.ofSeconds(60);
  private static final Duration MIN = Duration.ofSeconds(15);
  private static final Duration MAX = Duration.ofSeconds(300);

  public DeliveryLeaseProperties {
    duration = duration == null ? DEFAULT : duration;
    if (duration.compareTo(MIN) < 0 || duration.compareTo(MAX) > 0) {
      throw new IllegalArgumentException(
          "lease duration must be between " + MIN + " and " + MAX + " but was " + duration);
    }
  }
}

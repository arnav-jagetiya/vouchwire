package dev.vouchwire.worker.delivery;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import org.junit.jupiter.api.Test;

class DeliveryHttpPropertiesTest {

  @Test
  void appliesApprovedSafeDefaults() {
    DeliveryHttpProperties props = new DeliveryHttpProperties(null, null, null, null, null);
    assertThat(props.dnsTimeout()).isEqualTo(Duration.ofSeconds(2));
    assertThat(props.connectTimeout()).isEqualTo(Duration.ofSeconds(5));
    assertThat(props.responseTimeout()).isEqualTo(Duration.ofSeconds(10));
    assertThat(props.attemptTimeout()).isEqualTo(Duration.ofSeconds(20));
    assertThat(props.maxConcurrentDnsQueries()).isEqualTo(16);
    props.validateAgainstLease(Duration.ofSeconds(60));
  }

  @Test
  void enforcesBoundsCrossTimeoutOrderingAndLeaseMargin() {
    assertThatThrownBy(
            () -> new DeliveryHttpProperties(Duration.ofMillis(100), null, null, null, null))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(
            () ->
                new DeliveryHttpProperties(
                    Duration.ofSeconds(6), null, null, Duration.ofSeconds(5), null))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("dnsTimeout");
    assertThatThrownBy(
            () ->
                new DeliveryHttpProperties(
                    null, Duration.ofSeconds(6), null, Duration.ofSeconds(5), null))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("connectTimeout");
    assertThatThrownBy(
            () ->
                new DeliveryHttpProperties(
                    null, null, Duration.ofSeconds(6), Duration.ofSeconds(5), null))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("responseTimeout");
    assertThatThrownBy(() -> new DeliveryHttpProperties(null, null, null, null, 0))
        .isInstanceOf(IllegalArgumentException.class);

    DeliveryHttpProperties props =
        new DeliveryHttpProperties(
            Duration.ofSeconds(1),
            Duration.ofSeconds(2),
            Duration.ofSeconds(3),
            Duration.ofSeconds(11),
            4);
    assertThatThrownBy(() -> props.validateAgainstLease(Duration.ofSeconds(15)))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("margin");
  }
}

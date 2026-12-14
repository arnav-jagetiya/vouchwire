package dev.vouchwire.worker.delivery;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import org.junit.jupiter.api.Test;

class DeliveryRetryPropertiesTest {

  @Test
  void appliesApprovedDefaults() {
    DeliveryRetryProperties properties = new DeliveryRetryProperties(null, null);

    assertThat(properties.baseDelay()).isEqualTo(Duration.ofSeconds(60));
    assertThat(properties.cap()).isEqualTo(Duration.ofHours(6));
  }

  @Test
  void acceptsTheApprovedBounds() {
    DeliveryRetryProperties properties =
        new DeliveryRetryProperties(Duration.ofSeconds(5), Duration.ofHours(24));

    assertThat(properties.baseDelay()).isEqualTo(Duration.ofSeconds(5));
    assertThat(properties.cap()).isEqualTo(Duration.ofHours(24));
  }

  @Test
  void rejectsBaseOutsideFiveSecondsToFiveMinutes() {
    assertThatThrownBy(
            () -> new DeliveryRetryProperties(Duration.ofSeconds(4), Duration.ofHours(6)))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("baseDelay");
    assertThatThrownBy(
            () -> new DeliveryRetryProperties(Duration.ofSeconds(301), Duration.ofHours(6)))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("baseDelay");
  }

  @Test
  void rejectsCapOutsideOneMinuteToTwentyFourHours() {
    assertThatThrownBy(
            () -> new DeliveryRetryProperties(Duration.ofSeconds(60), Duration.ofSeconds(59)))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("cap");
    assertThatThrownBy(
            () -> new DeliveryRetryProperties(Duration.ofSeconds(60), Duration.ofHours(25)))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("cap");
  }

  @Test
  void rejectsBaseDelayExceedingCap() {
    assertThatThrownBy(
            () -> new DeliveryRetryProperties(Duration.ofMinutes(2), Duration.ofMinutes(1)))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("baseDelay");
  }
}

package dev.vouchwire.worker.delivery;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import org.junit.jupiter.api.Test;

class DeliveryLeasePropertiesTest {

  @Test
  void defaultsToSixtySeconds() {
    assertThat(new DeliveryLeaseProperties(null).duration()).isEqualTo(Duration.ofSeconds(60));
  }

  @Test
  void acceptsTheDocumentedBounds() {
    assertThat(new DeliveryLeaseProperties(Duration.ofSeconds(15)).duration())
        .isEqualTo(Duration.ofSeconds(15));
    assertThat(new DeliveryLeaseProperties(Duration.ofSeconds(300)).duration())
        .isEqualTo(Duration.ofSeconds(300));
  }

  @Test
  void rejectsLeasesBelowFifteenSeconds() {
    assertThatThrownBy(() -> new DeliveryLeaseProperties(Duration.ofSeconds(14)))
        .isInstanceOf(IllegalArgumentException.class);
  }

  @Test
  void rejectsLeasesAboveFiveMinutes() {
    assertThatThrownBy(() -> new DeliveryLeaseProperties(Duration.ofSeconds(301)))
        .isInstanceOf(IllegalArgumentException.class);
  }
}

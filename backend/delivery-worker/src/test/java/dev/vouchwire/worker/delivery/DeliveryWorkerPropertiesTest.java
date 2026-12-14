package dev.vouchwire.worker.delivery;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import org.junit.jupiter.api.Test;

class DeliveryWorkerPropertiesTest {

  @Test
  void appliesApprovedDefaults() {
    DeliveryWorkerProperties props =
        new DeliveryWorkerProperties(null, null, null, null, null, null);

    assertThat(props.enabled()).isFalse();
    assertThat(props.concurrency()).isEqualTo(4);
    assertThat(props.pollInterval()).isEqualTo(Duration.ofMillis(500));
    assertThat(props.reapInterval()).isEqualTo(Duration.ofSeconds(5));
    assertThat(props.reapBatchSize()).isEqualTo(50);
    assertThat(props.shutdownTimeout()).isEqualTo(Duration.ofSeconds(15));
  }

  @Test
  void acceptsDocumentedBounds() {
    DeliveryWorkerProperties min =
        new DeliveryWorkerProperties(
            false, 1, Duration.ofMillis(25), Duration.ofMillis(50), 1, Duration.ofMillis(200));
    DeliveryWorkerProperties max =
        new DeliveryWorkerProperties(
            true, 64, Duration.ofSeconds(30), Duration.ofMinutes(5), 500, Duration.ofSeconds(120));

    assertThat(min.enabled()).isFalse();
    assertThat(min.concurrency()).isEqualTo(1);
    assertThat(max.concurrency()).isEqualTo(64);
    assertThat(max.reapBatchSize()).isEqualTo(500);
  }

  @Test
  void rejectsOutOfRangeSettings() {
    assertThatThrownBy(() -> new DeliveryWorkerProperties(true, 0, null, null, null, null))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("concurrency");
    assertThatThrownBy(() -> new DeliveryWorkerProperties(true, 65, null, null, null, null))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("concurrency");
    assertThatThrownBy(
            () -> new DeliveryWorkerProperties(true, 4, Duration.ofMillis(24), null, null, null))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("pollInterval");
    assertThatThrownBy(
            () -> new DeliveryWorkerProperties(true, 4, null, Duration.ofMillis(49), null, null))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("reapInterval");
    assertThatThrownBy(() -> new DeliveryWorkerProperties(true, 4, null, null, 0, null))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("reapBatchSize");
    assertThatThrownBy(
            () -> new DeliveryWorkerProperties(true, 4, null, null, null, Duration.ofMillis(199)))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("shutdownTimeout");
  }
}

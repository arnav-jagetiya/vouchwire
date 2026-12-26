package dev.vouchwire.api.retention;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import org.junit.jupiter.api.Test;

class PayloadRetentionPropertiesTest {

  @Test
  void defaultsAreSafeAndDisabled() {
    PayloadRetentionProperties props =
        new PayloadRetentionProperties(false, 90, 500, Duration.ofHours(1), Duration.ofMinutes(1));
    assertThat(props.enabled()).isFalse();
    assertThat(props.payloadDays()).isEqualTo(90);
    assertThat(props.batchSize()).isEqualTo(500);
  }

  @Test
  void rejectsInvalidBounds() {
    assertThatThrownBy(
            () ->
                new PayloadRetentionProperties(
                    true, 0, 500, Duration.ofHours(1), Duration.ofMinutes(1)))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(
            () ->
                new PayloadRetentionProperties(
                    true, 90, 0, Duration.ofHours(1), Duration.ofMinutes(1)))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(
            () ->
                new PayloadRetentionProperties(
                    true, 90, 5001, Duration.ofHours(1), Duration.ofMinutes(1)))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(
            () ->
                new PayloadRetentionProperties(
                    true, 90, 500, Duration.ofSeconds(5), Duration.ofMinutes(1)))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(
            () ->
                new PayloadRetentionProperties(
                    true, 90, 500, Duration.ofHours(1), Duration.ofSeconds(-1)))
        .isInstanceOf(IllegalArgumentException.class);
  }
}

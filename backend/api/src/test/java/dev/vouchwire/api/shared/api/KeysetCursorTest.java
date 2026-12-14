package dev.vouchwire.api.shared.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class KeysetCursorTest {

  @Test
  void roundTripsTimestampAndIdWithNanosecondPrecision() {
    Instant ts = Instant.parse("2026-12-13T10:15:30.123456789Z");
    UUID id = UUID.fromString("11111111-2222-3333-4444-555555555555");

    String encoded = KeysetCursor.encode(ts, id);
    KeysetCursor.Position decoded = KeysetCursor.decode(encoded);

    assertThat(decoded).isNotNull();
    assertThat(decoded.timestamp()).isEqualTo(ts);
    assertThat(decoded.id()).isEqualTo(id);
  }

  @Test
  void rejectsMalformedAndOverlongCursors() {
    assertThat(KeysetCursor.decode(null)).isNull();
    assertThat(KeysetCursor.decode("   ")).isNull();

    for (String bad :
        new String[] {"not-base64!!!", "abc", "1234.567|not-a-uuid", "a".repeat(129)}) {
      assertThatThrownBy(() -> KeysetCursor.decode(bad))
          .isInstanceOf(ApiException.class)
          .extracting(e -> ((ApiException) e).code())
          .isEqualTo("INVALID_CURSOR");
    }
  }

  @Test
  void enforcesBoundedPageLimits() {
    assertThat(KeysetCursor.normalizeLimit(null)).isEqualTo(KeysetCursor.DEFAULT_LIMIT);
    assertThat(KeysetCursor.normalizeLimit(1)).isEqualTo(1);
    assertThat(KeysetCursor.normalizeLimit(100)).isEqualTo(100);

    for (int bad : new int[] {0, -5, 101}) {
      assertThatThrownBy(() -> KeysetCursor.normalizeLimit(bad))
          .isInstanceOf(ApiException.class)
          .extracting(e -> ((ApiException) e).code())
          .isEqualTo("INVALID_PAGE_LIMIT");
    }
  }
}

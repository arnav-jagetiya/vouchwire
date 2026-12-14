package dev.vouchwire.api.operations;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.junit.jupiter.api.Test;

class SafePayloadPreviewTest {

  private final ObjectMapper objectMapper = new ObjectMapper();

  @Test
  void prettyPrintsUntruncatedJsonAndLeavesPlainTextRaw() {
    SafePayloadPreview.View jsonView =
        SafePayloadPreview.build(
            "{\"b\":2,\"a\":\"hello\"}".getBytes(StandardCharsets.UTF_8),
            false,
            "application/json",
            objectMapper);
    assertThat(jsonView.purged()).isFalse();
    assertThat(jsonView.binary()).isFalse();
    assertThat(jsonView.truncated()).isFalse();
    assertThat(jsonView.prettyJson()).isTrue();
    assertThat(jsonView.text()).contains("\n");

    SafePayloadPreview.View textView =
        SafePayloadPreview.build(
            "event=ok\tline2\n".getBytes(StandardCharsets.UTF_8),
            false,
            "text/plain;charset=utf-8",
            objectMapper);
    assertThat(textView.prettyJson()).isFalse();
    assertThat(textView.binary()).isFalse();
    assertThat(textView.text()).isEqualTo("event=ok\tline2\n");
  }

  @Test
  void truncatesAt64KiBWithoutCorruptingMultiByteUtf8() {
    byte[] prefix = new byte[65_534];
    Arrays.fill(prefix, (byte) 'a');
    byte[] multiByte = "€".getBytes(StandardCharsets.UTF_8); // 3 bytes: straddles 65_536 boundary
    byte[] combined = new byte[prefix.length + multiByte.length + 10];
    System.arraycopy(prefix, 0, combined, 0, prefix.length);
    System.arraycopy(multiByte, 0, combined, prefix.length, multiByte.length);
    Arrays.fill(combined, prefix.length + multiByte.length, combined.length, (byte) 'b');

    SafePayloadPreview.View view =
        SafePayloadPreview.build(combined, false, "application/json", objectMapper);
    assertThat(view.purged()).isFalse();
    assertThat(view.binary()).isFalse();
    assertThat(view.truncated()).isTrue();
    assertThat(view.prettyJson()).isFalse();
    assertThat(view.text()).hasSize(65_534);
  }

  @Test
  void flagsBinaryControlBytesAndPurgedPayloadsSafely() {
    SafePayloadPreview.View binaryView =
        SafePayloadPreview.build(
            new byte[] {0x00, 0x01, 0x02, (byte) 0xFF},
            false,
            "application/octet-stream",
            objectMapper);
    assertThat(binaryView.binary()).isTrue();
    assertThat(binaryView.text()).isNull();

    SafePayloadPreview.View purgedView =
        SafePayloadPreview.build(null, true, "application/json", objectMapper);
    assertThat(purgedView.purged()).isTrue();
    assertThat(purgedView.text()).isNull();
  }
}

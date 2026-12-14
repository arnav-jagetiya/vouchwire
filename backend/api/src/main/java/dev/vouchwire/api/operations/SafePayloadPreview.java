package dev.vouchwire.api.operations;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Bounded, read-only payload preview builder (max 64 KiB). Refuses binary/control content cleanly,
 * formats valid JSON only when un-truncated, and never logs payload contents.
 */
public final class SafePayloadPreview {

  public static final int MAX_PREVIEW_BYTES = 65_536;

  public record View(
      boolean purged, boolean binary, boolean truncated, boolean prettyJson, String text) {}

  private SafePayloadPreview() {}

  public static View build(
      byte[] payload, boolean purged, String contentType, ObjectMapper objectMapper) {
    if (purged || payload == null) {
      return new View(true, false, false, false, null);
    }
    boolean truncated = payload.length > MAX_PREVIEW_BYTES;
    int sliceLength = Math.min(payload.length, MAX_PREVIEW_BYTES);
    String decoded = decodeBoundedUtf8(payload, sliceLength, truncated);
    if (decoded == null || containsBinaryControlChars(decoded)) {
      return new View(false, true, truncated, false, null);
    }
    if (!truncated && isJsonMediaType(contentType)) {
      try {
        JsonNode parsed = objectMapper.readTree(decoded);
        String pretty = objectMapper.writerWithDefaultPrettyPrinter().writeValueAsString(parsed);
        return new View(false, false, false, true, pretty);
      } catch (Exception ignored) {
        // Fall through to safe raw UTF-8 text preview.
      }
    }
    return new View(false, false, truncated, false, decoded);
  }

  private static String decodeBoundedUtf8(byte[] payload, int sliceLength, boolean truncated) {
    // If truncated at exactly 64 KiB, trim up to 3 trailing continuation bytes so a multi-byte
    // code point straddling the boundary does not look like corrupt UTF-8.
    int maxBackoff = truncated ? Math.min(3, sliceLength) : 0;
    for (int trim = 0; trim <= maxBackoff; trim++) {
      int len = sliceLength - trim;
      CharsetDecoder decoder =
          StandardCharsets.UTF_8
              .newDecoder()
              .onMalformedInput(CodingErrorAction.REPORT)
              .onUnmappableCharacter(CodingErrorAction.REPORT);
      try {
        CharBuffer out = decoder.decode(ByteBuffer.wrap(payload, 0, len));
        return out.toString();
      } catch (CharacterCodingException ex) {
        if (!truncated || trim == maxBackoff) {
          return null;
        }
      }
    }
    return null;
  }

  private static boolean containsBinaryControlChars(String text) {
    for (int i = 0; i < text.length(); i++) {
      char c = text.charAt(i);
      if ((c < 0x20 && c != '\t' && c != '\n' && c != '\r') || c == 0x7F) {
        return true;
      }
    }
    return false;
  }

  private static boolean isJsonMediaType(String contentType) {
    if (contentType == null) {
      return false;
    }
    String mime = contentType.trim().toLowerCase(Locale.ROOT);
    int semi = mime.indexOf(';');
    if (semi >= 0) {
      mime = mime.substring(0, semi).trim();
    }
    return mime.equals("application/json") || mime.endsWith("+json");
  }
}

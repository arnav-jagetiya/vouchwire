package dev.vouchwire.api.shared.api;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.UUID;

/** Shared keyset cursor pagination codec and bounded page envelope. */
public final class KeysetCursor {

  public static final int DEFAULT_LIMIT = 25;
  public static final int MAX_LIMIT = 100;
  private static final int MAX_CURSOR_LENGTH = 128;

  private KeysetCursor() {}

  public record Position(Instant timestamp, UUID id) {}

  public record PageResponse<T>(List<T> items, String nextCursor, boolean hasMore) {}

  public static int normalizeLimit(Integer rawLimit) {
    return normalizeLimit(rawLimit, DEFAULT_LIMIT, MAX_LIMIT);
  }

  public static int normalizeLimit(Integer rawLimit, int defaultLimit, int maxLimit) {
    if (rawLimit == null) {
      return defaultLimit;
    }
    if (rawLimit < 1 || rawLimit > maxLimit) {
      throw ApiException.badRequest(
          "INVALID_PAGE_LIMIT", "limit must be between 1 and " + maxLimit + ".", List.of());
    }
    return rawLimit;
  }

  public static String encode(Instant timestamp, UUID id) {
    String raw = timestamp.getEpochSecond() + "." + timestamp.getNano() + "|" + id;
    return Base64.getUrlEncoder()
        .withoutPadding()
        .encodeToString(raw.getBytes(StandardCharsets.UTF_8));
  }

  public static Position decode(String cursor) {
    if (cursor == null || cursor.isBlank()) {
      return null;
    }
    if (cursor.length() > MAX_CURSOR_LENGTH) {
      throw invalidCursor();
    }
    try {
      String raw = new String(Base64.getUrlDecoder().decode(cursor), StandardCharsets.UTF_8);
      int sep = raw.indexOf('|');
      if (sep <= 0 || sep >= raw.length() - 1) {
        throw invalidCursor();
      }
      String tsPart = raw.substring(0, sep);
      int dot = tsPart.indexOf('.');
      if (dot <= 0 || dot >= tsPart.length() - 1) {
        throw invalidCursor();
      }
      long seconds = Long.parseLong(tsPart.substring(0, dot));
      int nanos = Integer.parseInt(tsPart.substring(dot + 1));
      if (nanos < 0 || nanos >= 1_000_000_000) {
        throw invalidCursor();
      }
      UUID id = UUID.fromString(raw.substring(sep + 1));
      return new Position(Instant.ofEpochSecond(seconds, nanos), id);
    } catch (IllegalArgumentException ex) {
      throw invalidCursor();
    }
  }

  private static ApiException invalidCursor() {
    return ApiException.badRequest("INVALID_CURSOR", "Pagination cursor is malformed.", List.of());
  }
}

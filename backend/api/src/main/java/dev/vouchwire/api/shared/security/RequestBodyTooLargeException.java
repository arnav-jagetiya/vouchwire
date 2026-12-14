package dev.vouchwire.api.shared.security;

import java.io.IOException;

/**
 * Thrown mid-read when a chunked request body (no Content-Length) exceeds the configured cap, so
 * the advice layer can translate it into a canonical {@code 413 PAYLOAD_TOO_LARGE} instead of a
 * generic malformed-body error.
 */
public class RequestBodyTooLargeException extends IOException {

  public RequestBodyTooLargeException(long maxBytes) {
    super("request body exceeded the maximum of " + maxBytes + " bytes");
  }
}

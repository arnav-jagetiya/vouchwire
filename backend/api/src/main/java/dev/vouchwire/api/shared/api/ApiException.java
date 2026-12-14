package dev.vouchwire.api.shared.api;

import dev.vouchwire.api.shared.api.ApiExceptionHandler.ErrorDetail;
import java.util.List;
import org.springframework.http.HttpStatus;

/** Domain-level failure that maps directly onto the canonical error envelope. */
public final class ApiException extends RuntimeException {

  private final HttpStatus status;
  private final String code;
  private final List<ErrorDetail> details;
  private final Long retryAfterSeconds;

  private ApiException(HttpStatus status, String code, String message, List<ErrorDetail> details) {
    this(status, code, message, details, null);
  }

  private ApiException(
      HttpStatus status,
      String code,
      String message,
      List<ErrorDetail> details,
      Long retryAfterSeconds) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details == null ? List.of() : List.copyOf(details);
    this.retryAfterSeconds = retryAfterSeconds;
  }

  public static ApiException badRequest(String code, String message, List<ErrorDetail> details) {
    return new ApiException(HttpStatus.BAD_REQUEST, code, message, details);
  }

  /** Convenience overload for validation failures that carry no field-level details. */
  public static ApiException badRequest(String code, String message) {
    return new ApiException(HttpStatus.BAD_REQUEST, code, message, null);
  }

  public static ApiException unauthorized(String code, String message) {
    return new ApiException(HttpStatus.UNAUTHORIZED, code, message, null);
  }

  public static ApiException forbidden(String code, String message) {
    return new ApiException(HttpStatus.FORBIDDEN, code, message, null);
  }

  public static ApiException notFound(String code, String message) {
    return new ApiException(HttpStatus.NOT_FOUND, code, message, null);
  }

  public static ApiException conflict(String code, String message) {
    return new ApiException(HttpStatus.CONFLICT, code, message, null);
  }

  /** Rate-limited failure carrying the seconds a client should wait before retrying. */
  public static ApiException tooManyRequests(String code, String message, long retryAfterSeconds) {
    return new ApiException(HttpStatus.TOO_MANY_REQUESTS, code, message, null, retryAfterSeconds);
  }

  public HttpStatus status() {
    return status;
  }

  public String code() {
    return code;
  }

  public List<ErrorDetail> details() {
    return details;
  }

  public Long retryAfterSeconds() {
    return retryAfterSeconds;
  }
}

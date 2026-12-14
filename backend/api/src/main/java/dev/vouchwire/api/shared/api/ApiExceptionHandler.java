package dev.vouchwire.api.shared.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.vouchwire.api.shared.observability.RequestCorrelationFilter;
import dev.vouchwire.api.shared.security.RequestBodyTooLargeException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.ConstraintViolationException;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.util.InvalidMimeTypeException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

@RestControllerAdvice
public class ApiExceptionHandler {

  private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);

  @ExceptionHandler(MethodArgumentNotValidException.class)
  ResponseEntity<ApiErrorResponse> handleValidation(
      MethodArgumentNotValidException exception, HttpServletRequest request) {
    List<ErrorDetail> details =
        exception.getBindingResult().getFieldErrors().stream()
            .map(error -> new ErrorDetail(error.getField(), error.getDefaultMessage()))
            .sorted(Comparator.comparing(ErrorDetail::field))
            .toList();
    return response(
        HttpStatus.BAD_REQUEST,
        "VALIDATION_ERROR",
        "One or more fields require attention.",
        details,
        request);
  }

  @ExceptionHandler(ConstraintViolationException.class)
  ResponseEntity<ApiErrorResponse> handleConstraintViolation(
      ConstraintViolationException exception, HttpServletRequest request) {
    List<ErrorDetail> details =
        exception.getConstraintViolations().stream()
            .map(
                violation ->
                    new ErrorDetail(violation.getPropertyPath().toString(), violation.getMessage()))
            .sorted(Comparator.comparing(ErrorDetail::field))
            .toList();
    return response(
        HttpStatus.BAD_REQUEST,
        "VALIDATION_ERROR",
        "One or more fields require attention.",
        details,
        request);
  }

  @ExceptionHandler(HttpMessageNotReadableException.class)
  ResponseEntity<ApiErrorResponse> handleUnreadableBody(
      HttpMessageNotReadableException exception, HttpServletRequest request) {
    if (hasRequestBodyTooLargeCause(exception)) {
      return response(
          HttpStatus.PAYLOAD_TOO_LARGE,
          "PAYLOAD_TOO_LARGE",
          "Request body exceeds the accepted size limit.",
          null,
          request);
    }
    return response(
        HttpStatus.BAD_REQUEST,
        "MALFORMED_REQUEST",
        "Request body is malformed or contains unsupported fields.",
        null,
        request);
  }

  private static boolean hasRequestBodyTooLargeCause(Throwable throwable) {
    for (Throwable cause = throwable.getCause(); cause != null; cause = cause.getCause()) {
      if (cause instanceof RequestBodyTooLargeException) {
        return true;
      }
    }
    return false;
  }

  @ExceptionHandler(MethodArgumentTypeMismatchException.class)
  ResponseEntity<ApiErrorResponse> handleTypeMismatch(
      MethodArgumentTypeMismatchException exception, HttpServletRequest request) {
    return response(
        HttpStatus.BAD_REQUEST,
        "INVALID_PARAMETER",
        "A request parameter has an invalid value.",
        List.of(new ErrorDetail(exception.getName(), "Expected a different value type.")),
        request);
  }

  @ExceptionHandler(ApiException.class)
  ResponseEntity<ApiErrorResponse> handleApiException(
      ApiException exception, HttpServletRequest request) {
    ResponseEntity<ApiErrorResponse> base =
        response(
            exception.status(),
            exception.code(),
            exception.getMessage(),
            exception.details(),
            request);
    if (exception.retryAfterSeconds() == null) {
      return base;
    }
    return ResponseEntity.status(base.getStatusCode())
        .headers(base.getHeaders())
        .header("Retry-After", exception.retryAfterSeconds().toString())
        .body(base.getBody());
  }

  @ExceptionHandler(NoResourceFoundException.class)
  ResponseEntity<ApiErrorResponse> handleNotFound(
      NoResourceFoundException exception, HttpServletRequest request) {
    return response(
        HttpStatus.NOT_FOUND, "NOT_FOUND", "The requested resource was not found.", null, request);
  }

  @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
  ResponseEntity<ApiErrorResponse> handleMethodNotAllowed(
      HttpRequestMethodNotSupportedException exception, HttpServletRequest request) {
    return response(
        HttpStatus.METHOD_NOT_ALLOWED,
        "METHOD_NOT_ALLOWED",
        "The requested method is not supported for this resource.",
        null,
        request);
  }

  @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
  ResponseEntity<ApiErrorResponse> handleUnsupportedMediaType(
      HttpMediaTypeNotSupportedException exception, HttpServletRequest request) {
    if (exception.getContentType() == null
        || exception.getCause() instanceof InvalidMimeTypeException) {
      return response(
          HttpStatus.BAD_REQUEST,
          "INVALID_CONTENT_TYPE",
          "Content-Type must be a valid concrete media type.",
          null,
          request);
    }
    return response(
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        "UNSUPPORTED_MEDIA_TYPE",
        "The request Content-Type is not supported for this resource.",
        null,
        request);
  }

  @ExceptionHandler(Exception.class)
  ResponseEntity<ApiErrorResponse> handleUnexpected(
      Exception exception, HttpServletRequest request) {
    String correlationId = correlationId(request);
    log.error(
        "Unhandled request failure correlationId={} method={} route={}",
        correlationId,
        request.getMethod(),
        request.getRequestURI(),
        exception);
    return response(
        HttpStatus.INTERNAL_SERVER_ERROR,
        "INTERNAL_ERROR",
        "An unexpected error occurred. Reference the correlation ID for support.",
        null,
        request);
  }

  private ResponseEntity<ApiErrorResponse> response(
      HttpStatus status,
      String code,
      String message,
      List<ErrorDetail> details,
      HttpServletRequest request) {
    ApiError error = new ApiError(code, message, correlationId(request), details);
    return ResponseEntity.status(status).body(new ApiErrorResponse(error));
  }

  private String correlationId(HttpServletRequest request) {
    Object correlationId = request.getAttribute(RequestCorrelationFilter.CORRELATION_ID_ATTRIBUTE);
    if (correlationId instanceof String value && !value.isBlank()) {
      return value;
    }
    String generated = UUID.randomUUID().toString();
    request.setAttribute(RequestCorrelationFilter.CORRELATION_ID_ATTRIBUTE, generated);
    return generated;
  }

  public record ApiErrorResponse(ApiError error) {}

  public record ApiError(
      String code,
      String message,
      String correlationId,
      @JsonInclude(JsonInclude.Include.NON_NULL) List<ErrorDetail> details) {}

  public record ErrorDetail(String field, String reason) {}
}

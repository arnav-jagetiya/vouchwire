package dev.vouchwire.api.shared.api;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.vouchwire.api.shared.api.ApiExceptionHandler.ApiError;
import dev.vouchwire.api.shared.api.ApiExceptionHandler.ApiErrorResponse;
import dev.vouchwire.api.shared.observability.RequestCorrelationFilter;
import java.io.IOException;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;

/**
 * Writes the canonical error envelope outside the Spring MVC advice chain, so security entry-point
 * and access-denied responses use the exact same shape as controller errors.
 */
@Component
public final class CanonicalErrorWriter {

  private final ObjectMapper objectMapper;

  public CanonicalErrorWriter(ObjectMapper objectMapper) {
    this.objectMapper = objectMapper;
  }

  public void write(
      jakarta.servlet.http.HttpServletRequest request,
      jakarta.servlet.http.HttpServletResponse response,
      HttpStatus status,
      String code,
      String message)
      throws IOException {
    Object attribute = request.getAttribute(RequestCorrelationFilter.CORRELATION_ID_ATTRIBUTE);
    String correlationId =
        attribute instanceof String value && !value.isBlank()
            ? value
            : UUID.randomUUID().toString();
    response.setStatus(status.value());
    response.setContentType(MediaType.APPLICATION_JSON_VALUE);
    response.setCharacterEncoding("UTF-8");
    objectMapper.writeValue(
        response.getOutputStream(),
        new ApiErrorResponse(new ApiError(code, message, correlationId, null)));
  }
}

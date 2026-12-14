package dev.vouchwire.api.ingestion;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.vouchwire.api.foundation.FoundationSettings;
import dev.vouchwire.api.shared.api.ApiException;
import dev.vouchwire.api.shared.api.CanonicalErrorWriter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Application-authenticated event ingestion (B0.2). The raw request bytes are persisted unchanged
 * so the Standard Webhooks signature a delivery carries matches exactly what the producer sent.
 */
@RestController
@RequestMapping("/api/v1/events")
public class IngestionController {

  private final IngestionService ingestion;
  private final FoundationSettings settings;
  private final ObjectMapper objectMapper;
  private final CanonicalErrorWriter errorWriter;

  public IngestionController(
      IngestionService ingestion,
      FoundationSettings settings,
      ObjectMapper objectMapper,
      CanonicalErrorWriter errorWriter) {
    this.ingestion = ingestion;
    this.settings = settings;
    this.objectMapper = objectMapper;
    this.errorWriter = errorWriter;
  }

  @PostMapping
  public ResponseEntity<Map<String, Object>> ingest(
      @RequestHeader(name = "Authorization", required = false) String authorization,
      @RequestHeader(name = "Idempotency-Key", required = false) String idempotencyKey,
      @RequestHeader(name = "X-Vouchwire-Event-Type", required = false) String eventTypeHeader,
      @RequestHeader(name = "X-Nexora-Event-Type", required = false) String legacyEventTypeHeader,
      @RequestBody(required = false) byte[] body,
      HttpServletRequest request,
      HttpServletResponse response)
      throws IOException {
    byte[] payload = body == null ? new byte[0] : body;
    if (payload.length == 0) {
      throw ApiException.badRequest(
          "PAYLOAD_REQUIRED", "A non-empty event payload is required.", List.of());
    }
    if (payload.length > settings.maxPayloadBytes()) {
      errorWriter.write(
          request,
          response,
          HttpStatus.PAYLOAD_TOO_LARGE,
          "PAYLOAD_TOO_LARGE",
          "The event payload exceeds the configured maximum of "
              + settings.maxPayloadBytes()
              + " bytes.");
      return null;
    }

    String presentedKey = bearerToken(authorization);
    String preferredEventTypeHeader =
        eventTypeHeader != null ? eventTypeHeader : legacyEventTypeHeader;
    String eventType =
        preferredEventTypeHeader != null ? preferredEventTypeHeader : payloadType(payload);
    String contentType = request.getContentType();
    IngestionService.Result result =
        ingestion.ingest(presentedKey, idempotencyKey, eventType, contentType, payload);

    Map<String, Object> accepted = new LinkedHashMap<>();
    accepted.put("eventId", result.eventId().toString());
    accepted.put("deliveries", result.deliveries());
    accepted.put("duplicate", result.duplicate());
    return ResponseEntity.status(result.duplicate() ? HttpStatus.OK : HttpStatus.ACCEPTED)
        .body(accepted);
  }

  private String bearerToken(String authorization) {
    if (authorization == null || !authorization.startsWith("Bearer ")) {
      throw ApiException.unauthorized(
          "UNAUTHORIZED", "Provide an application API key as a Bearer token.");
    }
    String token = authorization.substring("Bearer ".length()).trim();
    if (token.isEmpty()) {
      throw ApiException.unauthorized(
          "UNAUTHORIZED", "Provide an application API key as a Bearer token.");
    }
    return token;
  }

  private String payloadType(byte[] payload) {
    try {
      JsonNode node = objectMapper.readTree(payload);
      JsonNode type = node == null ? null : node.get("type");
      return type != null && type.isTextual() ? type.asText() : null;
    } catch (IOException exception) {
      return null;
    }
  }
}

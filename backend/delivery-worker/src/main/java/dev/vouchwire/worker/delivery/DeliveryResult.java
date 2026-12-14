package dev.vouchwire.worker.delivery;

import java.util.Objects;
import java.util.Set;

/**
 * Outcome of the bounded HTTP attempt for a claimed delivery.
 *
 * <p>{@code success} is the transport/HTTP success decision; {@code statusCode}, {@code latencyMs},
 * and {@code errorCategory} are evidence copied into the append-only attempt row. Non-retryable
 * terminal results (such as HTTP 410, dispatch-time SSRF violations, or purged payloads) carry an
 * explicit {@code terminalReasonOverride} and optional {@code endpointDisableReason}.
 */
public record DeliveryResult(
    boolean success,
    Integer statusCode,
    Integer latencyMs,
    String errorCategory,
    boolean retryable,
    String terminalReasonOverride,
    String endpointDisableReason) {

  public static final String DISABLE_REASON_HTTP_410 = "HTTP_410";
  public static final String DISABLE_REASON_SECURITY = "SECURITY";
  private static final Set<String> VALID_DISABLE_REASONS =
      Set.of(DISABLE_REASON_HTTP_410, DISABLE_REASON_SECURITY);

  public DeliveryResult {
    if (success) {
      if (terminalReasonOverride != null || endpointDisableReason != null) {
        throw new IllegalArgumentException(
            "A successful delivery result cannot carry failure state");
      }
    } else if (endpointDisableReason != null) {
      if (!VALID_DISABLE_REASONS.contains(endpointDisableReason)) {
        throw new IllegalArgumentException(
            "Unsupported endpointDisableReason: " + endpointDisableReason);
      }
      if (retryable || terminalReasonOverride == null || terminalReasonOverride.isBlank()) {
        throw new IllegalArgumentException(
            "Endpoint-disabling results must be non-retryable with a terminal reason");
      }
    } else if (!retryable && (terminalReasonOverride == null || terminalReasonOverride.isBlank())) {
      throw new IllegalArgumentException(
          "Non-retryable failure results require terminalReasonOverride");
    }
  }

  public DeliveryResult(
      boolean success, Integer statusCode, Integer latencyMs, String errorCategory) {
    this(success, statusCode, latencyMs, errorCategory, !success, null, null);
  }

  public static DeliveryResult success(Integer statusCode, Integer latencyMs) {
    return new DeliveryResult(true, statusCode, latencyMs, null, false, null, null);
  }

  public static DeliveryResult failure(
      Integer statusCode, Integer latencyMs, String errorCategory) {
    return new DeliveryResult(
        false,
        statusCode,
        latencyMs,
        Objects.requireNonNull(errorCategory, "errorCategory"),
        true,
        null,
        null);
  }

  public static DeliveryResult terminalFailure(
      Integer statusCode, Integer latencyMs, String errorCategory, String terminalReason) {
    return new DeliveryResult(
        false,
        statusCode,
        latencyMs,
        Objects.requireNonNull(errorCategory, "errorCategory"),
        false,
        Objects.requireNonNull(terminalReason, "terminalReason"),
        null);
  }

  public static DeliveryResult disableEndpointFailure(
      Integer statusCode,
      Integer latencyMs,
      String errorCategory,
      String terminalReason,
      String endpointDisableReason) {
    return new DeliveryResult(
        false,
        statusCode,
        latencyMs,
        Objects.requireNonNull(errorCategory, "errorCategory"),
        false,
        Objects.requireNonNull(terminalReason, "terminalReason"),
        Objects.requireNonNull(endpointDisableReason, "endpointDisableReason"));
  }
}

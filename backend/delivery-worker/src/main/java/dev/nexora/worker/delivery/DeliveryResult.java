package dev.nexora.worker.delivery;

/**
 * Outcome of the bounded HTTP attempt for a claimed delivery.
 *
 * <p>{@code success} is the transport/HTTP success decision; {@code statusCode}, {@code latencyMs}
 * and {@code errorCategory} are evidence copied into the append-only attempt row.
 */
public record DeliveryResult(
    boolean success, Integer statusCode, Integer latencyMs, String errorCategory) {

  public static DeliveryResult success(Integer statusCode, Integer latencyMs) {
    return new DeliveryResult(true, statusCode, latencyMs, null);
  }

  public static DeliveryResult failure(
      Integer statusCode, Integer latencyMs, String errorCategory) {
    return new DeliveryResult(false, statusCode, latencyMs, errorCategory);
  }
}

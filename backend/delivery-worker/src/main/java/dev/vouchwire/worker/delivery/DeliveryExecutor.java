package dev.vouchwire.worker.delivery;

/**
 * Pluggable execution boundary for a claimed delivery attempt.
 *
 * <p>Implementations execute outside any database transaction and must remain responsive to thread
 * interruption so graceful shutdown cancellation does not hang worker drain. Outbound HTTP,
 * Standard Webhooks signing, and SSRF egress controls plug in behind this interface in a subsequent
 * increment.
 */
@FunctionalInterface
public interface DeliveryExecutor {

  /**
   * Executes one claimed attempt and returns its observed outcome.
   *
   * @param delivery the claimed delivery and fencing context
   * @return non-null attempt result to record via {@link DeliveryFinaliser}
   */
  DeliveryResult execute(ClaimedDelivery delivery);
}

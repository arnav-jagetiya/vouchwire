package dev.vouchwire.worker.delivery;

/** Delivery row states enforced by the V5 {@code ck_delivery_status} constraint. */
public enum DeliveryStatus {
  PENDING,
  IN_FLIGHT,
  SUCCEEDED,
  FAILED
}

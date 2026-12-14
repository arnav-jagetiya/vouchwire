package dev.vouchwire.worker.delivery;

import java.time.Instant;
import java.util.UUID;

/**
 * The fencing token returned by a successful claim.
 *
 * <p>{@code claimVersion} is the ownership period. It increments only at claim, so finalisation and
 * abandonment can match it verbatim; the reaper never changes it. {@code claimedAt} is the real
 * claim instant and is copied unchanged into every attempt row written for this period.
 */
public record ClaimedDelivery(
    UUID deliveryId,
    UUID workspaceId,
    UUID applicationId,
    UUID eventId,
    UUID endpointId,
    int claimVersion,
    int attemptNumber,
    int maxAttempts,
    Instant claimedAt,
    Instant leaseExpiresAt,
    Instant retryHorizonAt) {}

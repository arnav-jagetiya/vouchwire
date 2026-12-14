package dev.vouchwire.api.shared.security;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Bounds for the in-process auth rate limiter and JSON request-body size cap (audit finding D-6).
 *
 * <p>The limiter is deliberately in-process and fixed-window: the deployment is a single API
 * instance (ADR-0001), so a shared store such as Redis would add infrastructure without changing
 * behaviour. If the API is ever scaled horizontally, each instance enforces its own budget and
 * these values must be divided accordingly or replaced with a central store.
 *
 * @param enabled master switch; tests and emergency operations may disable it
 * @param ipMaxRequests maximum auth attempts accepted from one client address per window
 * @param ipWindowSeconds sliding window length for the per-address budget
 * @param accountMaxRequests maximum failed login attempts for one username per window; success
 *     resets the counter so a temporary block cannot be turned into a lasting account DoS
 * @param accountWindowSeconds window length for the per-account failure budget
 * @param jsonMaxBytes maximum request body size accepted on mutating /api/v1 endpoints
 */
@ConfigurationProperties(prefix = "vouchwire.rate-limit")
public record RateLimitProperties(
    boolean enabled,
    int ipMaxRequests,
    int ipWindowSeconds,
    int accountMaxRequests,
    int accountWindowSeconds,
    int jsonMaxBytes) {

  public RateLimitProperties {
    if (ipMaxRequests < 1) {
      ipMaxRequests = 1;
    }
    if (ipWindowSeconds < 1) {
      ipWindowSeconds = 1;
    }
    if (accountMaxRequests < 1) {
      accountMaxRequests = 1;
    }
    if (accountWindowSeconds < 1) {
      accountWindowSeconds = 1;
    }
    if (jsonMaxBytes < 256) {
      jsonMaxBytes = 256;
    }
  }
}

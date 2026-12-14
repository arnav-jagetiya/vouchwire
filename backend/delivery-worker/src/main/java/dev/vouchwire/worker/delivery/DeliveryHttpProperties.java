package dev.vouchwire.worker.delivery;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Validated outbound HTTP transport timeouts and response/DNS bounds.
 *
 * <p>No configuration property can disable SSRF destination eligibility, redirect refusal, or TLS
 * certificate and hostname verification.
 */
@ConfigurationProperties(prefix = "vouchwire.delivery.http")
public record DeliveryHttpProperties(
    Duration dnsTimeout,
    Duration connectTimeout,
    Duration responseTimeout,
    Duration attemptTimeout,
    Integer maxConcurrentDnsQueries) {

  private static final Duration DEFAULT_DNS_TIMEOUT = Duration.ofSeconds(2);
  private static final Duration MIN_DNS_TIMEOUT = Duration.ofMillis(200);
  private static final Duration MAX_DNS_TIMEOUT = Duration.ofSeconds(10);

  private static final Duration DEFAULT_CONNECT_TIMEOUT = Duration.ofSeconds(5);
  private static final Duration MIN_CONNECT_TIMEOUT = Duration.ofMillis(200);
  private static final Duration MAX_CONNECT_TIMEOUT = Duration.ofSeconds(15);

  private static final Duration DEFAULT_RESPONSE_TIMEOUT = Duration.ofSeconds(10);
  private static final Duration MIN_RESPONSE_TIMEOUT = Duration.ofMillis(200);
  private static final Duration MAX_RESPONSE_TIMEOUT = Duration.ofSeconds(30);

  private static final Duration DEFAULT_ATTEMPT_TIMEOUT = Duration.ofSeconds(20);
  private static final Duration MIN_ATTEMPT_TIMEOUT = Duration.ofSeconds(1);
  private static final Duration MAX_ATTEMPT_TIMEOUT = Duration.ofSeconds(45);

  private static final int DEFAULT_MAX_DNS_QUERIES = 16;
  private static final int MIN_MAX_DNS_QUERIES = 1;
  private static final int MAX_MAX_DNS_QUERIES = 256;

  public static final Duration LEASE_MARGIN = Duration.ofSeconds(5);

  public DeliveryHttpProperties {
    dnsTimeout = dnsTimeout == null ? DEFAULT_DNS_TIMEOUT : dnsTimeout;
    connectTimeout = connectTimeout == null ? DEFAULT_CONNECT_TIMEOUT : connectTimeout;
    responseTimeout = responseTimeout == null ? DEFAULT_RESPONSE_TIMEOUT : responseTimeout;
    attemptTimeout = attemptTimeout == null ? DEFAULT_ATTEMPT_TIMEOUT : attemptTimeout;
    maxConcurrentDnsQueries =
        maxConcurrentDnsQueries == null ? DEFAULT_MAX_DNS_QUERIES : maxConcurrentDnsQueries;

    requireWithin("dnsTimeout", dnsTimeout, MIN_DNS_TIMEOUT, MAX_DNS_TIMEOUT);
    requireWithin("connectTimeout", connectTimeout, MIN_CONNECT_TIMEOUT, MAX_CONNECT_TIMEOUT);
    requireWithin("responseTimeout", responseTimeout, MIN_RESPONSE_TIMEOUT, MAX_RESPONSE_TIMEOUT);
    requireWithin("attemptTimeout", attemptTimeout, MIN_ATTEMPT_TIMEOUT, MAX_ATTEMPT_TIMEOUT);
    if (maxConcurrentDnsQueries < MIN_MAX_DNS_QUERIES
        || maxConcurrentDnsQueries > MAX_MAX_DNS_QUERIES) {
      throw new IllegalArgumentException(
          "maxConcurrentDnsQueries must be between "
              + MIN_MAX_DNS_QUERIES
              + " and "
              + MAX_MAX_DNS_QUERIES
              + " but was "
              + maxConcurrentDnsQueries);
    }
    if (dnsTimeout.compareTo(attemptTimeout) > 0) {
      throw new IllegalArgumentException(
          "dnsTimeout ("
              + dnsTimeout
              + ") must not exceed attemptTimeout ("
              + attemptTimeout
              + ")");
    }
    if (connectTimeout.compareTo(attemptTimeout) > 0) {
      throw new IllegalArgumentException(
          "connectTimeout ("
              + connectTimeout
              + ") must not exceed attemptTimeout ("
              + attemptTimeout
              + ")");
    }
    if (responseTimeout.compareTo(attemptTimeout) > 0) {
      throw new IllegalArgumentException(
          "responseTimeout ("
              + responseTimeout
              + ") must not exceed attemptTimeout ("
              + attemptTimeout
              + ")");
    }
  }

  public void validateAgainstLease(Duration leaseDuration) {
    Duration maxAllowed = leaseDuration.minus(LEASE_MARGIN);
    if (attemptTimeout.compareTo(maxAllowed) > 0) {
      throw new IllegalArgumentException(
          "attemptTimeout ("
              + attemptTimeout
              + ") must leave at least "
              + LEASE_MARGIN
              + " margin below lease.duration ("
              + leaseDuration
              + ")");
    }
  }

  private static void requireWithin(String name, Duration value, Duration min, Duration max) {
    if (value.compareTo(min) < 0 || value.compareTo(max) > 0) {
      throw new IllegalArgumentException(
          name + " must be between " + min + " and " + max + " but was " + value);
    }
  }
}

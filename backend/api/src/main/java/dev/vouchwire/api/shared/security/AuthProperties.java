package dev.vouchwire.api.shared.security;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Browser-session policy from {@code vouchwire.auth}. {@code cookie-secure} defaults to true in
 * application.yml; only the local profile may relax it, never shared or production config.
 */
@ConfigurationProperties(prefix = "vouchwire.auth")
public record AuthProperties(
    String cookieName,
    boolean cookieSecure,
    int sessionIdleMinutes,
    int sessionAbsoluteHours,
    int bcryptStrength,
    Duration sessionActivityUpdateInterval) {

  private static final Duration DEFAULT_ACTIVITY_INTERVAL = Duration.ofSeconds(60);

  public AuthProperties {
    if (bcryptStrength < 10 || bcryptStrength > 15) {
      throw new IllegalStateException(
          "vouchwire.auth.bcrypt-strength must be between 10 and 15 (got " + bcryptStrength + ")");
    }
    if (sessionIdleMinutes < 1) {
      throw new IllegalStateException("vouchwire.auth.session-idle-minutes must be >= 1");
    }
    if (sessionAbsoluteHours < 1) {
      throw new IllegalStateException("vouchwire.auth.session-absolute-hours must be >= 1");
    }
    sessionActivityUpdateInterval =
        sessionActivityUpdateInterval == null
            ? DEFAULT_ACTIVITY_INTERVAL
            : sessionActivityUpdateInterval;
    if (sessionActivityUpdateInterval.isNegative()) {
      throw new IllegalStateException(
          "vouchwire.auth.session-activity-update-interval must not be negative");
    }
    if (sessionActivityUpdateInterval.compareTo(Duration.ofMinutes(sessionIdleMinutes)) >= 0) {
      throw new IllegalStateException(
          "vouchwire.auth.session-activity-update-interval must be less than session-idle-minutes");
    }
  }
}

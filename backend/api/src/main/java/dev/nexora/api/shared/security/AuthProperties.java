package dev.nexora.api.shared.security;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Browser-session policy from {@code nexora.auth}. {@code cookie-secure} defaults to true in
 * application.yml; only the local profile may relax it, never shared or production config.
 */
@ConfigurationProperties(prefix = "nexora.auth")
public record AuthProperties(
    String cookieName,
    boolean cookieSecure,
    int sessionIdleMinutes,
    int sessionAbsoluteHours,
    int bcryptStrength) {

  public AuthProperties {
    if (bcryptStrength < 10 || bcryptStrength > 15) {
      throw new IllegalStateException(
          "nexora.auth.bcrypt-strength must be between 10 and 15 (got " + bcryptStrength + ")");
    }
  }
}

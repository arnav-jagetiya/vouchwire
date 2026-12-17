package dev.vouchwire.api.shared.security;

import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Trusted reverse-proxy ingress configuration (NX-DEF-007). Both {@code trustedCidrs} and {@code
 * allowedHosts} default to empty so forwarded headers are stripped and ignored unless operators opt
 * in with explicit proxy CIDRs.
 */
@ConfigurationProperties(prefix = "vouchwire.proxy")
public record TrustedProxyProperties(List<String> trustedCidrs, List<String> allowedHosts) {

  public TrustedProxyProperties {
    trustedCidrs = trustedCidrs == null ? List.of() : List.copyOf(trustedCidrs);
    allowedHosts = allowedHosts == null ? List.of() : List.copyOf(allowedHosts);
  }
}

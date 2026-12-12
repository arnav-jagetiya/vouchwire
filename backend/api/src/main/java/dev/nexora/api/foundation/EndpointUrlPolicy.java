package dev.nexora.api.foundation;

import dev.nexora.api.shared.api.ApiException;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.util.List;
import java.util.Locale;
import org.springframework.stereotype.Component;

/**
 * Validates endpoint URLs at configuration time. Private, loopback, link-local and metadata hosts
 * are rejected; DNS pinning at connection time is the delivery engine's responsibility (B0.3).
 */
@Component
public class EndpointUrlPolicy {

  public String validate(String rawUrl) {
    if (rawUrl == null || rawUrl.isBlank()) {
      throw invalid("ENDPOINT_URL_REQUIRED", "Endpoint URL is required.");
    }
    URI uri;
    try {
      uri = URI.create(rawUrl.trim());
    } catch (IllegalArgumentException e) {
      throw invalid("ENDPOINT_URL_INVALID", "Endpoint URL is not a valid absolute URI.");
    }
    if (!"https".equalsIgnoreCase(uri.getScheme())) {
      throw invalid("ENDPOINT_URL_HTTPS_REQUIRED", "Endpoint URLs must use https.");
    }
    if (uri.getUserInfo() != null) {
      throw invalid("ENDPOINT_URL_CREDENTIALS", "Endpoint URLs must not contain credentials.");
    }
    String host = uri.getHost();
    if (host == null || host.isBlank()) {
      throw invalid("ENDPOINT_URL_HOST_REQUIRED", "Endpoint URL must include a host.");
    }
    String normalized = host.toLowerCase(Locale.ROOT);
    if (normalized.equals("localhost")
        || normalized.endsWith(".localhost")
        || normalized.endsWith(".local")
        || normalized.endsWith(".internal")
        || normalized.equals("metadata.google.internal")) {
      throw blocked();
    }
    try {
      for (InetAddress address : InetAddress.getAllByName(normalized)) {
        if (isBlocked(address)) {
          throw blocked();
        }
      }
    } catch (UnknownHostException e) {
      throw invalid("ENDPOINT_HOST_UNRESOLVED", "Endpoint host could not be resolved.");
    }
    return uri.toString();
  }

  private static boolean isBlocked(InetAddress address) {
    return address.isAnyLocalAddress()
        || address.isLoopbackAddress()
        || address.isLinkLocalAddress()
        || address.isSiteLocalAddress()
        || address.isMulticastAddress();
  }

  private static ApiException blocked() {
    return invalid(
        "ENDPOINT_URL_BLOCKED",
        "Endpoint URLs must not target private, loopback or metadata network addresses.");
  }

  private static ApiException invalid(String code, String message) {
    return ApiException.badRequest(code, message, List.of());
  }
}

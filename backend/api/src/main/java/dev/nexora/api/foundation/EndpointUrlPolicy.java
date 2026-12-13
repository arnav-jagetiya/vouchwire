package dev.nexora.api.foundation;

import dev.nexora.api.shared.api.ApiException;
import dev.nexora.core.network.DestinationUrlPolicy;
import java.net.InetAddress;
import java.util.List;
import org.springframework.stereotype.Component;

/**
 * Spring adapter for {@link DestinationUrlPolicy} mapping core violations to API canonical errors.
 * Destination eligibility uses the bundled IANA registries plus DNS lookup at endpoint creation.
 */
@Component
public class EndpointUrlPolicy {

  private final DestinationUrlPolicy delegate = new DestinationUrlPolicy();

  public String validate(String rawUrl) {
    try {
      return delegate.validateWithDns(rawUrl, InetAddress::getAllByName);
    } catch (DestinationUrlPolicy.ViolationException ex) {
      throw mapViolation(ex);
    }
  }

  private static ApiException mapViolation(DestinationUrlPolicy.ViolationException ex) {
    return switch (ex.code()) {
      case URL_REQUIRED -> invalid("ENDPOINT_URL_REQUIRED", "Endpoint URL is required.");
      case HTTPS_REQUIRED ->
          invalid("ENDPOINT_URL_HTTPS_REQUIRED", "Endpoint URLs must use https.");
      case CREDENTIALS_FORBIDDEN ->
          invalid("ENDPOINT_URL_CREDENTIALS", "Endpoint URLs must not contain credentials.");
      case HOST_REQUIRED ->
          invalid("ENDPOINT_URL_HOST_REQUIRED", "Endpoint URL must include a host.");
      case HOST_UNRESOLVED ->
          invalid("ENDPOINT_HOST_UNRESOLVED", "Endpoint host could not be resolved.");
      case DESTINATION_BLOCKED ->
          invalid(
              "ENDPOINT_URL_BLOCKED",
              "Endpoint URLs must not target private, loopback, unallocated, reserved or metadata network addresses.");
      case URL_INVALID, FRAGMENT_FORBIDDEN, PORT_FORBIDDEN ->
          invalid("ENDPOINT_URL_INVALID", ex.getMessage());
    };
  }

  private static ApiException invalid(String code, String message) {
    return ApiException.badRequest(code, message, List.of());
  }
}

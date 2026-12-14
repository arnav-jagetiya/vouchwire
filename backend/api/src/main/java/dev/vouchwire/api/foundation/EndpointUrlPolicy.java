package dev.vouchwire.api.foundation;

import dev.vouchwire.api.shared.api.ApiException;
import dev.vouchwire.core.network.BoundedNettyDnsResolver;
import dev.vouchwire.core.network.DestinationUrlPolicy;
import dev.vouchwire.core.network.IpAddressPolicy;
import jakarta.annotation.PreDestroy;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.time.Duration;
import java.util.List;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Spring adapter for {@link DestinationUrlPolicy} mapping core violations to API canonical errors.
 * Reuses the shared {@link BoundedNettyDnsResolver} so endpoint creation and SECURITY reactivation
 * enforce bounded NIO DNS and two-stage IANA IP eligibility without duplicate resolvers.
 */
@Component
public class EndpointUrlPolicy {

  private final DestinationUrlPolicy delegate;
  private final BoundedNettyDnsResolver ownedResolver;
  private final DestinationUrlPolicy.DnsResolver dnsResolver;

  @Autowired
  public EndpointUrlPolicy() {
    IpAddressPolicy ipPolicy = IpAddressPolicy.defaultPolicy();
    this.delegate = new DestinationUrlPolicy(ipPolicy);
    this.ownedResolver = new BoundedNettyDnsResolver(ipPolicy, Duration.ofSeconds(2), 16);
    this.dnsResolver = ownedResolver::resolve;
  }

  public EndpointUrlPolicy(DestinationUrlPolicy.DnsResolver dnsResolver) {
    this.delegate = new DestinationUrlPolicy();
    this.ownedResolver = null;
    this.dnsResolver = dnsResolver;
  }

  public String validate(String rawUrl) {
    try {
      return delegate.validateWithDns(rawUrl, dnsResolver);
    } catch (DestinationUrlPolicy.ViolationException ex) {
      throw mapViolation(ex);
    }
  }

  public DestinationUrlPolicy.ParsedDestination validateSyntax(String rawUrl) {
    try {
      return delegate.validateDestinationSyntax(rawUrl);
    } catch (DestinationUrlPolicy.ViolationException ex) {
      throw mapViolation(ex);
    }
  }

  public InetAddress[] resolvePinned(String asciiHost) throws UnknownHostException {
    return dnsResolver.resolveAll(asciiHost);
  }

  @PreDestroy
  public void close() {
    if (ownedResolver != null) {
      ownedResolver.close();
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

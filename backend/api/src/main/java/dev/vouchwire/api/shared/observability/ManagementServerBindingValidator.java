package dev.vouchwire.api.shared.observability;

import dev.vouchwire.core.network.CidrBlock;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Arrays;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;

/**
 * Fails fast in {@code prod} (or whenever {@code management.server.address} is configured) if the
 * management listener is missing or bound to a wildcard address ({@code 0.0.0.0} / {@code ::}).
 */
@Configuration(proxyBeanMethods = false)
public class ManagementServerBindingValidator {

  public ManagementServerBindingValidator(Environment environment) {
    boolean isProd = Arrays.asList(environment.getActiveProfiles()).contains("prod");
    String rawAddress = environment.getProperty("management.server.address", "").trim();
    if (!isProd && rawAddress.isEmpty()) {
      return;
    }
    validateBindAddress(rawAddress);
  }

  static InetAddress validateBindAddress(String rawAddress) {
    if (rawAddress == null || rawAddress.isBlank()) {
      throw new IllegalStateException(
          "management.server.address must be explicitly configured to an internal ops-network IP in prod");
    }
    String trimmed = rawAddress.trim();
    byte[] bytes;
    InetAddress address;
    try {
      bytes = CidrBlock.parseIpLiteralBytes(trimmed);
      address = InetAddress.getByAddress(bytes);
    } catch (IllegalArgumentException | UnknownHostException ex) {
      throw new IllegalStateException(
          "management.server.address must be a valid IP literal: " + trimmed, ex);
    }
    if (address.isAnyLocalAddress()) {
      throw new IllegalStateException(
          "management.server.address must not be a wildcard address (0.0.0.0 or ::): " + trimmed);
    }
    return address;
  }
}

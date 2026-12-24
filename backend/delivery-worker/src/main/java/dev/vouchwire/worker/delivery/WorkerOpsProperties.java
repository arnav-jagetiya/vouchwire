package dev.vouchwire.worker.delivery;

import dev.vouchwire.core.network.CidrBlock;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.ConstructorBinding;

/** Configuration for the internal-only worker operations HTTP server ({@code :8081}). */
@ConfigurationProperties(prefix = "vouchwire.delivery.ops")
public record WorkerOpsProperties(
    Boolean enabled, Integer port, Duration staleThreshold, String bindAddress) {

  private static final int DEFAULT_PORT = 8081;
  private static final Duration DEFAULT_STALE_THRESHOLD = Duration.ofSeconds(30);
  private static final String DEFAULT_LOCAL_BIND_ADDRESS = "127.0.0.1";

  @ConstructorBinding
  public WorkerOpsProperties {
    enabled = Boolean.TRUE.equals(enabled);
    port = port == null ? DEFAULT_PORT : port;
    staleThreshold = staleThreshold == null ? DEFAULT_STALE_THRESHOLD : staleThreshold;
    bindAddress = bindAddress == null ? "" : bindAddress.trim();
    if (port < 0 || port > 65535) {
      throw new IllegalArgumentException("vouchwire.delivery.ops.port must be 0..65535");
    }
    if (staleThreshold.isZero() || staleThreshold.isNegative()) {
      throw new IllegalArgumentException("vouchwire.delivery.ops.stale-threshold must be positive");
    }
    if (enabled) {
      validateBindAddress(bindAddress);
    }
  }

  public WorkerOpsProperties(Boolean enabled, Integer port, Duration staleThreshold) {
    this(enabled, port, staleThreshold, DEFAULT_LOCAL_BIND_ADDRESS);
  }

  public InetAddress resolvedBindAddress() {
    return validateBindAddress(bindAddress);
  }

  private static InetAddress validateBindAddress(String rawAddress) {
    if (rawAddress == null || rawAddress.isBlank()) {
      throw new IllegalArgumentException(
          "vouchwire.delivery.ops.bind-address must be explicitly set when ops server is enabled");
    }
    byte[] bytes;
    InetAddress address;
    try {
      bytes = CidrBlock.parseIpLiteralBytes(rawAddress);
      address = InetAddress.getByAddress(bytes);
    } catch (IllegalArgumentException | UnknownHostException ex) {
      throw new IllegalArgumentException(
          "vouchwire.delivery.ops.bind-address must be a valid IP literal: " + rawAddress, ex);
    }
    if (address.isAnyLocalAddress()) {
      throw new IllegalArgumentException(
          "vouchwire.delivery.ops.bind-address must not be a wildcard address (0.0.0.0 or ::): "
              + rawAddress);
    }
    return address;
  }
}

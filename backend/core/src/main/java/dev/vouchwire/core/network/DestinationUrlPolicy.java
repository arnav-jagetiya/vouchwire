package dev.vouchwire.core.network;

import java.net.IDN;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.util.Locale;
import java.util.Objects;
import java.util.regex.Pattern;

/**
 * Pure-Java destination URL policy shared between API endpoint registration and outbound delivery.
 *
 * <p>Rejects non-HTTPS schemes, embedded credentials, URL fragments, non-443 ports, local/internal
 * host labels, single-label hostnames, ambiguous numeric IPv4 forms, and destinations whose IPs
 * fail {@link IpAddressPolicy}.
 */
public final class DestinationUrlPolicy {

  public enum ViolationCode {
    URL_REQUIRED,
    URL_INVALID,
    HTTPS_REQUIRED,
    CREDENTIALS_FORBIDDEN,
    FRAGMENT_FORBIDDEN,
    PORT_FORBIDDEN,
    HOST_REQUIRED,
    HOST_UNRESOLVED,
    DESTINATION_BLOCKED
  }

  public static final class ViolationException extends RuntimeException {
    private final ViolationCode code;

    public ViolationException(ViolationCode code, String message) {
      super(message);
      this.code = Objects.requireNonNull(code, "code");
    }

    public ViolationCode code() {
      return code;
    }
  }

  @FunctionalInterface
  public interface DnsResolver {
    InetAddress[] resolveAll(String asciiHost) throws UnknownHostException;
  }

  public record ParsedDestination(String normalizedUrl, String asciiHost, boolean ipLiteral) {}

  private static final Pattern STRICT_IPV4 = Pattern.compile("^\\d{1,3}(\\.\\d{1,3}){3}$");
  private static final Pattern OBFUSCATED_NUMERIC_HOST =
      Pattern.compile("^(0x[0-9a-f]+|0[0-7]+|\\d+)(\\.(0x[0-9a-f]+|0[0-7]+|\\d+)){0,3}$");

  private final IpAddressPolicy ipPolicy;

  public DestinationUrlPolicy(IpAddressPolicy ipPolicy) {
    this.ipPolicy = Objects.requireNonNull(ipPolicy, "ipPolicy");
  }

  public DestinationUrlPolicy() {
    this(IpAddressPolicy.defaultPolicy());
  }

  /** Validates URL syntax, port, host rules, and IP literals without performing DNS I/O. */
  public ParsedDestination validateDestinationSyntax(String rawUrl) {
    if (rawUrl == null || rawUrl.isBlank()) {
      throw new ViolationException(ViolationCode.URL_REQUIRED, "Endpoint URL is required.");
    }
    String trimmed = rawUrl.trim();
    if (containsControlOrBackslash(trimmed)) {
      throw new ViolationException(
          ViolationCode.URL_INVALID, "Endpoint URL contains forbidden characters.");
    }
    URI uri;
    try {
      uri = URI.create(trimmed);
    } catch (IllegalArgumentException ex) {
      throw new ViolationException(
          ViolationCode.URL_INVALID, "Endpoint URL is not a valid absolute URI.");
    }
    if (!"https".equalsIgnoreCase(uri.getScheme())) {
      throw new ViolationException(ViolationCode.HTTPS_REQUIRED, "Endpoint URLs must use https.");
    }
    if (uri.getRawUserInfo() != null) {
      throw new ViolationException(
          ViolationCode.CREDENTIALS_FORBIDDEN, "Endpoint URLs must not contain credentials.");
    }
    if (uri.getRawFragment() != null) {
      throw new ViolationException(
          ViolationCode.FRAGMENT_FORBIDDEN, "Endpoint URLs must not contain fragments.");
    }
    int port = uri.getPort();
    if (port != -1 && port != 443) {
      throw new ViolationException(
          ViolationCode.PORT_FORBIDDEN, "Endpoint URLs may target only default HTTPS port 443.");
    }
    String rawHost = uri.getHost();
    if (rawHost == null || rawHost.isBlank()) {
      throw new ViolationException(
          ViolationCode.HOST_REQUIRED, "Endpoint URL must include a host.");
    }

    if (rawHost.startsWith("[") && rawHost.endsWith("]")) {
      return validateIpLiteral(uri.toString(), rawHost);
    }

    String normalized = normalizeHost(rawHost);
    if (isForbiddenHostname(normalized)) {
      throw blocked();
    }
    if (STRICT_IPV4.matcher(normalized).matches()) {
      return validateIpLiteral(uri.toString(), normalized);
    }
    if (OBFUSCATED_NUMERIC_HOST.matcher(normalized).matches()) {
      throw new ViolationException(
          ViolationCode.URL_INVALID, "Ambiguous numeric host notation is not allowed.");
    }
    if (normalized.indexOf('.') < 0) {
      throw blocked();
    }
    return new ParsedDestination(uri.toString(), normalized, false);
  }

  /** Validates URL syntax and resolves DNS through {@code resolver}, blocking ineligible IPs. */
  public String validateWithDns(String rawUrl, DnsResolver resolver) {
    ParsedDestination parsed = validateDestinationSyntax(rawUrl);
    if (parsed.ipLiteral()) {
      return parsed.normalizedUrl();
    }
    InetAddress[] addresses;
    try {
      addresses = resolver.resolveAll(parsed.asciiHost());
    } catch (BoundedNettyDnsResolver.DestinationBlockedException blockedEx) {
      throw blocked();
    } catch (UnknownHostException ex) {
      throw new ViolationException(
          ViolationCode.HOST_UNRESOLVED, "Endpoint host could not be resolved.");
    }
    if (!ipPolicy.evaluateAll(addresses).eligible()) {
      throw blocked();
    }
    return parsed.normalizedUrl();
  }

  private ParsedDestination validateIpLiteral(String normalizedUrl, String literal) {
    byte[] bytes;
    try {
      bytes = CidrBlock.parseIpLiteralBytes(literal);
      if (isIpv4MappedIpv6(bytes)) {
        throw blocked();
      }
      InetAddress addr = InetAddress.getByAddress(bytes);
      if (!ipPolicy.isEligibleDestination(addr)) {
        throw blocked();
      }
    } catch (IllegalArgumentException | UnknownHostException ex) {
      throw new ViolationException(ViolationCode.URL_INVALID, "Invalid endpoint IP literal.");
    }
    return new ParsedDestination(normalizedUrl, literal, true);
  }

  private static boolean isIpv4MappedIpv6(byte[] bytes) {
    if (bytes.length != 16) {
      return false;
    }
    for (int i = 0; i < 10; i++) {
      if (bytes[i] != 0) {
        return false;
      }
    }
    return bytes[10] == (byte) 0xFF && bytes[11] == (byte) 0xFF;
  }

  private static String normalizeHost(String rawHost) {
    String stripped = rawHost.endsWith(".") ? rawHost.substring(0, rawHost.length() - 1) : rawHost;
    if (stripped.isEmpty()) {
      throw new ViolationException(
          ViolationCode.HOST_REQUIRED, "Endpoint URL must include a host.");
    }
    try {
      return IDN.toASCII(stripped, IDN.USE_STD3_ASCII_RULES).toLowerCase(Locale.ROOT);
    } catch (IllegalArgumentException ex) {
      throw new ViolationException(ViolationCode.URL_INVALID, "Endpoint host is invalid.");
    }
  }

  private static boolean isForbiddenHostname(String host) {
    return host.equals("localhost")
        || host.endsWith(".localhost")
        || host.endsWith(".local")
        || host.endsWith(".internal")
        || host.equals("metadata.google.internal");
  }

  private static boolean containsControlOrBackslash(String raw) {
    for (int i = 0; i < raw.length(); i++) {
      char c = raw.charAt(i);
      if (c <= 0x20 || c == 0x7F || c == '\\') {
        return true;
      }
    }
    return false;
  }

  private static ViolationException blocked() {
    return new ViolationException(
        ViolationCode.DESTINATION_BLOCKED,
        "Endpoint URLs must not target private, loopback, unallocated or reserved network addresses.");
  }
}

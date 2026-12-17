package dev.vouchwire.api.shared.security;

import dev.vouchwire.api.shared.api.CanonicalErrorWriter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Fail-closed ingress boundary for reverse-proxy headers (NX-DEF-007).
 *
 * <p>Runs after {@code RequestCorrelationFilter} and {@code SecurityHeadersFilter} so any rejected
 * request carries correlation and security headers, and strictly before {@code RateLimitFilter} and
 * Spring Security. When the direct socket peer is not inside {@code vouchwire.proxy.trusted-cidrs},
 * forwarded headers are ignored and stripped downstream. From trusted proxies, resolves client IP
 * via right-to-left untrusted-hop stripping, validates host and scheme fail-closed, rejects
 * conflicting {@code Forwarded}/{@code X-Forwarded-*} metadata with {@code 400
 * INVALID_FORWARDED_HEADERS}, and removes raw forwarded headers from the downstream request
 * wrapper.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 2)
public final class TrustedProxyFilter extends OncePerRequestFilter {

  static final int MAX_HEADER_BYTES = 4096;
  static final int MAX_HOPS = 16;

  private static final Set<String> FORWARDED_HEADER_NAMES =
      Set.of(
          "forwarded",
          "x-forwarded-for",
          "x-forwarded-proto",
          "x-forwarded-host",
          "x-forwarded-port",
          "x-real-ip");

  private static final Pattern IPV4_LITERAL =
      Pattern.compile(
          "^((25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\.){3}(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)$");
  private static final Pattern SAFE_HOST =
      Pattern.compile("^(\\[[0-9A-Fa-f:.]+]|[A-Za-z0-9.-]+)(:([1-9]\\d{0,4}))?$");

  private final List<Cidr> trustedCidrs;
  private final List<AllowedHost> allowedHosts;
  private final CanonicalErrorWriter errorWriter;

  public TrustedProxyFilter(TrustedProxyProperties properties, CanonicalErrorWriter errorWriter) {
    this.errorWriter = errorWriter;
    this.trustedCidrs = parseCidrs(properties.trustedCidrs());
    this.allowedHosts = parseAllowedHosts(properties.allowedHosts());
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
      throws ServletException, IOException {
    HostPort rawHost;
    try {
      rawHost = validateIncomingHost(request);
    } catch (RejectedRequest rejected) {
      errorWriter.write(
          request, response, HttpStatus.BAD_REQUEST, rejected.code(), rejected.getMessage());
      return;
    }

    InetAddress socketAddr = parseIpLiteralOrNull(request.getRemoteAddr());
    if (socketAddr == null) {
      errorWriter.write(
          request,
          response,
          HttpStatus.BAD_REQUEST,
          "INVALID_FORWARDED_HEADERS",
          "Client socket address is not a valid IP literal.");
      return;
    }

    if (trustedCidrs.isEmpty() || !isTrustedProxy(socketAddr)) {
      if (!allowedHosts.isEmpty() && !isHostAllowed(rawHost)) {
        errorWriter.write(
            request,
            response,
            HttpStatus.BAD_REQUEST,
            "INVALID_HOST",
            "Request Host header is not in the configured allowlist.");
        return;
      }
      HttpServletRequest wrapped =
          new SanitizedForwardedRequestWrapper(
              request,
              canonicalHostAddress(socketAddr),
              request.getScheme(),
              request.isSecure(),
              rawHost.host(),
              rawHost.effectivePort(request.getScheme(), request.getServerPort()));
      filterChain.doFilter(wrapped, response);
      return;
    }

    try {
      ResolvedContext resolved = resolveTrustedHeaders(request, socketAddr, rawHost);
      HttpServletRequest wrapped =
          new SanitizedForwardedRequestWrapper(
              request,
              resolved.clientIp(),
              resolved.scheme(),
              "https".equals(resolved.scheme()),
              resolved.serverName(),
              resolved.serverPort());
      filterChain.doFilter(wrapped, response);
    } catch (RejectedRequest rejected) {
      errorWriter.write(
          request, response, HttpStatus.BAD_REQUEST, rejected.code(), rejected.getMessage());
    }
  }

  private ResolvedContext resolveTrustedHeaders(
      HttpServletRequest request, InetAddress socketAddr, HostPort rawHost) {
    List<String> xffValues = headerValues(request, "X-Forwarded-For");
    List<String> xfpValues = headerValues(request, "X-Forwarded-Proto");
    List<String> xfhValues = headerValues(request, "X-Forwarded-Host");
    List<String> xfPortValues = headerValues(request, "X-Forwarded-Port");
    List<String> fwdValues = headerValues(request, "Forwarded");

    enforceHeaderBounds(xffValues);
    enforceHeaderBounds(xfpValues);
    enforceHeaderBounds(xfhValues);
    enforceHeaderBounds(xfPortValues);
    enforceHeaderBounds(fwdValues);

    List<InetAddress> xffHops = parseXForwardedFor(xffValues);
    String xfpScheme = parseSingleProto(xfpValues);
    HostPort xfHost = parseSingleForwardedHost(xfhValues);
    Integer xfPort = parseSinglePort(xfPortValues);

    ParsedForwarded forwarded = parseForwardedHeader(fwdValues);
    if (xffHops.size() > MAX_HOPS || forwarded.hops().size() > MAX_HOPS) {
      throw new RejectedRequest(
          "INVALID_FORWARDED_HEADERS", "Forwarded header chain exceeds allowed hop limit.");
    }

    InetAddress xffClient = xffHops.isEmpty() ? null : selectRightToLeftClient(xffHops);
    InetAddress fwdClient =
        forwarded.hops().isEmpty() ? null : selectRightToLeftClient(forwarded.hops());
    if (xffClient != null
        && fwdClient != null
        && !java.security.MessageDigest.isEqual(
            normalizeIpBytes(xffClient), normalizeIpBytes(fwdClient))) {
      throw new RejectedRequest(
          "INVALID_FORWARDED_HEADERS",
          "Conflicting client IP representations in Forwarded and X-Forwarded-For.");
    }
    InetAddress resolvedClient =
        fwdClient != null ? fwdClient : (xffClient != null ? xffClient : socketAddr);

    if (forwarded.proto() != null
        && xfpScheme != null
        && !forwarded.proto().equalsIgnoreCase(xfpScheme)) {
      throw new RejectedRequest(
          "INVALID_FORWARDED_HEADERS",
          "Conflicting scheme representations in Forwarded and X-Forwarded-Proto.");
    }
    String scheme =
        forwarded.proto() != null
            ? forwarded.proto()
            : (xfpScheme != null ? xfpScheme : request.getScheme().toLowerCase(Locale.ROOT));

    HostPort effectiveHost = rawHost;
    if (!allowedHosts.isEmpty()) {
      if (forwarded.host() != null
          && xfHost != null
          && !forwarded.host().normalized().equals(xfHost.normalized())) {
        throw new RejectedRequest(
            "INVALID_FORWARDED_HEADERS",
            "Conflicting host representations in Forwarded and X-Forwarded-Host.");
      }
      HostPort candidate =
          forwarded.host() != null ? forwarded.host() : (xfHost != null ? xfHost : rawHost);
      if (!isHostAllowed(candidate) || !isHostAllowed(rawHost)) {
        throw new RejectedRequest(
            "INVALID_FORWARDED_HEADERS", "Effective host is not in the configured allowlist.");
      }
      effectiveHost = candidate;
    }

    int port =
        xfPort != null ? xfPort : effectiveHost.effectivePort(scheme, request.getServerPort());
    return new ResolvedContext(
        canonicalHostAddress(resolvedClient), scheme, effectiveHost.host(), port);
  }

  private InetAddress selectRightToLeftClient(List<InetAddress> hops) {
    for (int i = hops.size() - 1; i >= 0; i--) {
      InetAddress hop = hops.get(i);
      if (!isTrustedProxy(hop)) {
        return hop;
      }
    }
    return hops.get(0);
  }

  private boolean isTrustedProxy(InetAddress address) {
    byte[] normalized = normalizeIpBytes(address);
    for (Cidr cidr : trustedCidrs) {
      if (cidr.matches(normalized)) {
        return true;
      }
    }
    return false;
  }

  private static void enforceHeaderBounds(List<String> values) {
    int totalBytes = 0;
    for (String value : values) {
      totalBytes += value.length();
      if (totalBytes > MAX_HEADER_BYTES) {
        throw new RejectedRequest(
            "INVALID_FORWARDED_HEADERS", "Forwarded header exceeds maximum permitted size.");
      }
    }
  }

  private static List<InetAddress> parseXForwardedFor(List<String> values) {
    List<InetAddress> hops = new ArrayList<>();
    for (String header : values) {
      String[] parts = header.split(",", -1);
      for (String raw : parts) {
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) {
          throw new RejectedRequest(
              "INVALID_FORWARDED_HEADERS", "Empty hop in X-Forwarded-For header.");
        }
        InetAddress addr = parseIpLiteralOrNull(trimmed);
        if (addr == null) {
          throw new RejectedRequest(
              "INVALID_FORWARDED_HEADERS", "Invalid IP literal in X-Forwarded-For header.");
        }
        hops.add(addr);
        if (hops.size() > MAX_HOPS) {
          throw new RejectedRequest(
              "INVALID_FORWARDED_HEADERS", "X-Forwarded-For exceeds maximum hop limit.");
        }
      }
    }
    return hops;
  }

  private static String parseSingleProto(List<String> values) {
    String selected = null;
    for (String header : values) {
      for (String raw : header.split(",", -1)) {
        String proto = raw.trim().toLowerCase(Locale.ROOT);
        if (!"http".equals(proto) && !"https".equals(proto)) {
          throw new RejectedRequest(
              "INVALID_FORWARDED_HEADERS", "Unsupported X-Forwarded-Proto value.");
        }
        if (selected != null && !selected.equals(proto)) {
          throw new RejectedRequest(
              "INVALID_FORWARDED_HEADERS", "Conflicting X-Forwarded-Proto values.");
        }
        selected = proto;
      }
    }
    return selected;
  }

  private static HostPort parseSingleForwardedHost(List<String> values) {
    HostPort selected = null;
    for (String header : values) {
      HostPort parsed = parseHostSyntax(header, "INVALID_FORWARDED_HEADERS");
      if (selected != null && !selected.normalized().equals(parsed.normalized())) {
        throw new RejectedRequest(
            "INVALID_FORWARDED_HEADERS", "Conflicting X-Forwarded-Host values.");
      }
      selected = parsed;
    }
    return selected;
  }

  private static Integer parseSinglePort(List<String> values) {
    Integer selected = null;
    for (String header : values) {
      int port;
      try {
        port = Integer.parseInt(header.trim());
      } catch (NumberFormatException ex) {
        throw new RejectedRequest("INVALID_FORWARDED_HEADERS", "Invalid X-Forwarded-Port value.");
      }
      if (port < 1 || port > 65535) {
        throw new RejectedRequest("INVALID_FORWARDED_HEADERS", "Invalid X-Forwarded-Port range.");
      }
      if (selected != null && !selected.equals(port)) {
        throw new RejectedRequest(
            "INVALID_FORWARDED_HEADERS", "Conflicting X-Forwarded-Port values.");
      }
      selected = port;
    }
    return selected;
  }

  private static ParsedForwarded parseForwardedHeader(List<String> values) {
    List<InetAddress> hops = new ArrayList<>();
    String proto = null;
    HostPort host = null;
    for (String header : values) {
      for (String element : splitOutsideQuotes(header, ',')) {
        String trimmed = element.trim();
        if (trimmed.isEmpty()) {
          throw new RejectedRequest(
              "INVALID_FORWARDED_HEADERS", "Empty element in Forwarded header.");
        }
        for (String param : splitOutsideQuotes(trimmed, ';')) {
          String p = param.trim();
          if (p.isEmpty()) {
            throw new RejectedRequest(
                "INVALID_FORWARDED_HEADERS", "Malformed parameter in Forwarded header.");
          }
          int eq = p.indexOf('=');
          if (eq <= 0 || eq == p.length() - 1) {
            throw new RejectedRequest(
                "INVALID_FORWARDED_HEADERS", "Malformed key=value in Forwarded header.");
          }
          String k = p.substring(0, eq).trim().toLowerCase(Locale.ROOT);
          String v = unquoteForwardedValue(p.substring(eq + 1).trim());
          switch (k) {
            case "for" -> {
              InetAddress addr = parseForwardedForToken(v);
              if (addr == null) {
                throw new RejectedRequest(
                    "INVALID_FORWARDED_HEADERS", "Invalid IP literal in Forwarded for= parameter.");
              }
              hops.add(addr);
              if (hops.size() > MAX_HOPS) {
                throw new RejectedRequest(
                    "INVALID_FORWARDED_HEADERS", "Forwarded header exceeds maximum hop limit.");
              }
            }
            case "proto" -> {
              String normProto = v.toLowerCase(Locale.ROOT);
              if (!"http".equals(normProto) && !"https".equals(normProto)) {
                throw new RejectedRequest(
                    "INVALID_FORWARDED_HEADERS", "Unsupported Forwarded proto= value.");
              }
              if (proto != null && !proto.equals(normProto)) {
                throw new RejectedRequest(
                    "INVALID_FORWARDED_HEADERS", "Conflicting Forwarded proto= values.");
              }
              proto = normProto;
            }
            case "host" -> {
              HostPort parsedHost = parseHostSyntax(v, "INVALID_FORWARDED_HEADERS");
              if (host != null && !host.normalized().equals(parsedHost.normalized())) {
                throw new RejectedRequest(
                    "INVALID_FORWARDED_HEADERS", "Conflicting Forwarded host= values.");
              }
              host = parsedHost;
            }
            case "by" -> {
              // Recognized RFC 7239 parameter; syntax checked only if valid string.
            }
            default ->
                throw new RejectedRequest(
                    "INVALID_FORWARDED_HEADERS", "Unsupported parameter in Forwarded header.");
          }
        }
      }
    }
    return new ParsedForwarded(hops, proto, host);
  }

  private static List<String> splitOutsideQuotes(String input, char delimiter) {
    List<String> parts = new ArrayList<>();
    StringBuilder current = new StringBuilder();
    boolean inQuotes = false;
    for (int i = 0; i < input.length(); i++) {
      char c = input.charAt(i);
      if (c == '"') {
        inQuotes = !inQuotes;
        current.append(c);
      } else if (c == '\\' && inQuotes && i + 1 < input.length()) {
        current.append(c).append(input.charAt(++i));
      } else if (c == delimiter && !inQuotes) {
        parts.add(current.toString());
        current.setLength(0);
      } else {
        current.append(c);
      }
    }
    if (inQuotes) {
      throw new RejectedRequest(
          "INVALID_FORWARDED_HEADERS", "Unterminated quoted string in Forwarded header.");
    }
    parts.add(current.toString());
    return parts;
  }

  private static String unquoteForwardedValue(String value) {
    if (value.startsWith("\"") && value.endsWith("\"") && value.length() >= 2) {
      String inner = value.substring(1, value.length() - 1);
      return inner.replace("\\\"", "\"").replace("\\\\", "\\");
    }
    if (value.contains("\"")) {
      throw new RejectedRequest(
          "INVALID_FORWARDED_HEADERS", "Malformed quote in Forwarded header.");
    }
    return value;
  }

  private static InetAddress parseForwardedForToken(String token) {
    String candidate = token.trim();
    if (candidate.startsWith("[")) {
      int close = candidate.indexOf(']');
      if (close <= 1) {
        return null;
      }
      String after = candidate.substring(close + 1);
      if (!after.isEmpty() && (!after.startsWith(":") || !isValidPort(after.substring(1)))) {
        return null;
      }
      candidate = candidate.substring(1, close);
      return parseIpLiteralOrNull(candidate);
    }
    int colon = candidate.indexOf(':');
    int lastColon = candidate.lastIndexOf(':');
    if (colon > 0 && colon == lastColon) {
      // Single colon -> must be IPv4:port, validate port explicitly.
      if (!isValidPort(candidate.substring(colon + 1))) {
        return null;
      }
      candidate = candidate.substring(0, colon);
      return IPV4_LITERAL.matcher(candidate).matches() ? parseIpLiteralOrNull(candidate) : null;
    }
    return parseIpLiteralOrNull(candidate);
  }

  private static HostPort validateIncomingHost(HttpServletRequest request) {
    List<String> hostHeaders = headerValues(request, "Host");
    if (hostHeaders.isEmpty()) {
      String serverName = request.getServerName();
      if (serverName == null || serverName.isBlank()) {
        throw new RejectedRequest("INVALID_HOST", "Missing HTTP Host header.");
      }
      int p = request.getServerPort();
      return parseHostSyntax(p > 0 ? serverName + ":" + p : serverName, "INVALID_HOST");
    }
    if (hostHeaders.size() > 1) {
      throw new RejectedRequest("INVALID_HOST", "Multiple Host headers are not permitted.");
    }
    return parseHostSyntax(hostHeaders.get(0), "INVALID_HOST");
  }

  private static HostPort parseHostSyntax(String raw, String code) {
    String trimmed = raw == null ? "" : raw.trim();
    if (trimmed.isEmpty() || trimmed.length() > 255) {
      throw new RejectedRequest(code, "Host header has invalid length.");
    }
    var m = SAFE_HOST.matcher(trimmed);
    if (!m.matches()) {
      throw new RejectedRequest(code, "Host header contains invalid characters or syntax.");
    }
    String host = m.group(1).toLowerCase(Locale.ROOT);
    Integer port = null;
    if (m.group(3) != null) {
      if (!isValidPort(m.group(3))) {
        throw new RejectedRequest(code, "Host header port is out of range.");
      }
      port = Integer.parseInt(m.group(3));
    }
    if (host.startsWith("[")) {
      String inner = host.substring(1, host.length() - 1);
      if (parseIpLiteralOrNull(inner) == null) {
        throw new RejectedRequest(code, "Host IPv6 literal is malformed.");
      }
    }
    return new HostPort(host, port);
  }

  private boolean isHostAllowed(HostPort hostPort) {
    for (AllowedHost allowed : allowedHosts) {
      if (allowed.port() == null) {
        if (allowed.host().equals(hostPort.host())) {
          return true;
        }
      } else if (allowed.host().equals(hostPort.host()) && allowed.port().equals(hostPort.port())) {
        return true;
      }
    }
    return false;
  }

  private static List<AllowedHost> parseAllowedHosts(List<String> entries) {
    List<AllowedHost> parsed = new ArrayList<>();
    for (String entry : entries) {
      if (entry == null || entry.isBlank()) {
        continue;
      }
      HostPort hp = parseHostSyntax(entry, "INVALID_HOST");
      parsed.add(new AllowedHost(hp.host(), hp.port()));
    }
    return List.copyOf(parsed);
  }

  private static List<Cidr> parseCidrs(List<String> entries) {
    List<Cidr> parsed = new ArrayList<>();
    for (String raw : entries) {
      if (raw == null || raw.isBlank()) {
        continue;
      }
      String trimmed = raw.trim();
      int slash = trimmed.indexOf('/');
      String ipPart = slash < 0 ? trimmed : trimmed.substring(0, slash);
      InetAddress addr = parseIpLiteralOrNull(ipPart);
      if (addr == null) {
        throw new IllegalStateException(
            "vouchwire.proxy.trusted-cidrs entry is not a valid IP/CIDR literal: " + trimmed);
      }
      byte[] bytes = normalizeIpBytes(addr);
      int maxPrefix = bytes.length * 8;
      int prefix = maxPrefix;
      if (slash >= 0) {
        try {
          prefix = Integer.parseInt(trimmed.substring(slash + 1));
        } catch (NumberFormatException ex) {
          throw new IllegalStateException(
              "vouchwire.proxy.trusted-cidrs entry has invalid prefix: " + trimmed, ex);
        }
        if (prefix < 0 || prefix > maxPrefix) {
          throw new IllegalStateException(
              "vouchwire.proxy.trusted-cidrs prefix out of range: " + trimmed);
        }
      }
      parsed.add(new Cidr(bytes, prefix));
    }
    return List.copyOf(parsed);
  }

  private static boolean isValidPort(String raw) {
    try {
      int port = Integer.parseInt(raw);
      return port >= 1 && port <= 65535;
    } catch (NumberFormatException ex) {
      return false;
    }
  }

  /** Parses IPv4/IPv6 literals strictly without ever performing DNS resolution. */
  static InetAddress parseIpLiteralOrNull(String raw) {
    if (raw == null || raw.isBlank()) {
      return null;
    }
    String s = raw.trim();
    if (s.startsWith("[") && s.endsWith("]") && s.length() > 2) {
      s = s.substring(1, s.length() - 1);
    }
    boolean isIpv4 = IPV4_LITERAL.matcher(s).matches();
    boolean isIpv6Syntax = s.contains(":") && s.matches("^[0-9A-Fa-f:.%]+$");
    if (!isIpv4 && !isIpv6Syntax) {
      return null;
    }
    int zoneIdx = s.indexOf('%');
    if (zoneIdx > 0) {
      s = s.substring(0, zoneIdx);
    }
    try {
      return InetAddress.getByName(s);
    } catch (UnknownHostException ex) {
      return null;
    }
  }

  private static byte[] normalizeIpBytes(InetAddress address) {
    byte[] raw = address.getAddress();
    if (raw.length == 16) {
      boolean mapped = true;
      for (int i = 0; i < 10; i++) {
        if (raw[i] != 0) {
          mapped = false;
          break;
        }
      }
      if (mapped && raw[10] == (byte) 0xff && raw[11] == (byte) 0xff) {
        return new byte[] {raw[12], raw[13], raw[14], raw[15]};
      }
    }
    return raw;
  }

  private static String canonicalHostAddress(InetAddress address) {
    byte[] normalized = normalizeIpBytes(address);
    try {
      return InetAddress.getByAddress(normalized).getHostAddress();
    } catch (UnknownHostException ex) {
      return address.getHostAddress();
    }
  }

  private static List<String> headerValues(HttpServletRequest request, String name) {
    Enumeration<String> e = request.getHeaders(name);
    if (e == null) {
      return List.of();
    }
    List<String> list = new ArrayList<>();
    while (e.hasMoreElements()) {
      String val = e.nextElement();
      if (val != null) {
        list.add(val);
      }
    }
    return list;
  }

  private record Cidr(byte[] networkBytes, int prefixBits) {
    boolean matches(byte[] candidate) {
      if (candidate.length != networkBytes.length) {
        return false;
      }
      int fullBytes = prefixBits / 8;
      for (int i = 0; i < fullBytes; i++) {
        if (candidate[i] != networkBytes[i]) {
          return false;
        }
      }
      int remBits = prefixBits % 8;
      if (remBits == 0) {
        return true;
      }
      int mask = (0xFF << (8 - remBits)) & 0xFF;
      return (candidate[fullBytes] & mask) == (networkBytes[fullBytes] & mask);
    }
  }

  private record AllowedHost(String host, Integer port) {}

  private record HostPort(String host, Integer port) {
    String normalized() {
      return port == null ? host : host + ":" + port;
    }

    int effectivePort(String scheme, int fallbackPort) {
      if (port != null) {
        return port;
      }
      if ("https".equalsIgnoreCase(scheme)) {
        return 443;
      }
      if ("http".equalsIgnoreCase(scheme)) {
        return 80;
      }
      return fallbackPort;
    }
  }

  private record ParsedForwarded(List<InetAddress> hops, String proto, HostPort host) {}

  private record ResolvedContext(
      String clientIp, String scheme, String serverName, int serverPort) {}

  private static final class RejectedRequest extends RuntimeException {
    private final String code;

    RejectedRequest(String code, String message) {
      super(message);
      this.code = code;
    }

    String code() {
      return code;
    }
  }

  private static final class SanitizedForwardedRequestWrapper extends HttpServletRequestWrapper {
    private final String remoteAddr;
    private final String scheme;
    private final boolean secure;
    private final String serverName;
    private final int serverPort;

    SanitizedForwardedRequestWrapper(
        HttpServletRequest request,
        String remoteAddr,
        String scheme,
        boolean secure,
        String serverName,
        int serverPort) {
      super(request);
      this.remoteAddr = remoteAddr;
      this.scheme = scheme;
      this.secure = secure;
      this.serverName = serverName;
      this.serverPort = serverPort;
    }

    @Override
    public String getRemoteAddr() {
      return remoteAddr;
    }

    @Override
    public String getRemoteHost() {
      return remoteAddr;
    }

    @Override
    public String getScheme() {
      return scheme;
    }

    @Override
    public boolean isSecure() {
      return secure;
    }

    @Override
    public String getServerName() {
      return serverName;
    }

    @Override
    public int getServerPort() {
      return serverPort;
    }

    @Override
    public String getHeader(String name) {
      if (name != null && FORWARDED_HEADER_NAMES.contains(name.toLowerCase(Locale.ROOT))) {
        return null;
      }
      return super.getHeader(name);
    }

    @Override
    public Enumeration<String> getHeaders(String name) {
      if (name != null && FORWARDED_HEADER_NAMES.contains(name.toLowerCase(Locale.ROOT))) {
        return Collections.emptyEnumeration();
      }
      return super.getHeaders(name);
    }

    @Override
    public Enumeration<String> getHeaderNames() {
      Enumeration<String> upstream = super.getHeaderNames();
      Set<String> filtered = new LinkedHashSet<>();
      while (upstream != null && upstream.hasMoreElements()) {
        String name = upstream.nextElement();
        if (name != null && !FORWARDED_HEADER_NAMES.contains(name.toLowerCase(Locale.ROOT))) {
          filtered.add(name);
        }
      }
      return Collections.enumeration(filtered);
    }
  }
}

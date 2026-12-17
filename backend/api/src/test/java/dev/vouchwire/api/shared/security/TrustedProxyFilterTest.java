package dev.vouchwire.api.shared.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.vouchwire.api.shared.api.CanonicalErrorWriter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class TrustedProxyFilterTest {

  private final CanonicalErrorWriter errorWriter = new CanonicalErrorWriter(new ObjectMapper());

  @Test
  void untrustedPeerForwardedHeadersAreIgnoredAndStrippedDownstream() throws Exception {
    TrustedProxyFilter filter =
        new TrustedProxyFilter(
            new TrustedProxyProperties(List.of("192.0.2.0/24"), List.of()), errorWriter);
    MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/auth/login");
    req.setRemoteAddr("198.51.100.42");
    req.setScheme("http");
    req.setSecure(false);
    req.addHeader("Host", "api.example.com");
    req.addHeader("X-Forwarded-For", "127.0.0.1");
    req.addHeader("X-Forwarded-Proto", "https");
    req.addHeader("X-Forwarded-Host", "evil.example");
    req.addHeader("Forwarded", "for=127.0.0.1;proto=https;host=evil.example");

    AtomicReference<HttpServletRequest> seen = new AtomicReference<>();
    FilterChain chain = (request, response) -> seen.set((HttpServletRequest) request);
    MockHttpServletResponse res = new MockHttpServletResponse();

    filter.doFilter(req, res, chain);

    assertThat(res.getStatus()).isEqualTo(200);
    HttpServletRequest downstream = seen.get();
    assertThat(downstream.getRemoteAddr()).isEqualTo("198.51.100.42");
    assertThat(downstream.getScheme()).isEqualTo("http");
    assertThat(downstream.isSecure()).isFalse();
    assertThat(downstream.getServerName()).isEqualTo("api.example.com");
    assertThat(downstream.getHeader("X-Forwarded-For")).isNull();
    assertThat(downstream.getHeader("X-Forwarded-Proto")).isNull();
    assertThat(downstream.getHeader("Forwarded")).isNull();
    assertThat(Collections.list(downstream.getHeaderNames()))
        .noneMatch(
            name -> name.toLowerCase().contains("forward") || name.equalsIgnoreCase("x-real-ip"));
  }

  @Test
  void emptyAllowedHostsIgnoresForwardedHostWhileAllowlistEnforcesIt() throws Exception {
    TrustedProxyFilter emptyAllowlist =
        new TrustedProxyFilter(
            new TrustedProxyProperties(List.of("192.0.2.10/32"), List.of()), errorWriter);
    MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/v1/workspaces");
    req.setRemoteAddr("192.0.2.10");
    req.addHeader("Host", "internal.vouchwire.local");
    req.addHeader("X-Forwarded-Host", "spoofed.attacker.test");
    req.addHeader("Forwarded", "for=203.0.113.9;proto=https;host=spoofed.attacker.test");

    AtomicReference<HttpServletRequest> seen = new AtomicReference<>();
    MockHttpServletResponse res = new MockHttpServletResponse();
    emptyAllowlist.doFilter(req, res, (r, w) -> seen.set((HttpServletRequest) r));
    assertThat(res.getStatus()).isEqualTo(200);
    assertThat(seen.get().getServerName()).isEqualTo("internal.vouchwire.local");
    assertThat(seen.get().isSecure()).isTrue();
    assertThat(seen.get().getHeader("Forwarded")).isNull();

    // Explicit allowlist allows listed X-Forwarded-Host and rejects unlisted hosts.
    TrustedProxyFilter strictAllowlist =
        new TrustedProxyFilter(
            new TrustedProxyProperties(List.of("192.0.2.10/32"), List.of("app.vouchwire.dev")),
            errorWriter);
    MockHttpServletRequest badReq = new MockHttpServletRequest("GET", "/api/v1/workspaces");
    badReq.setRemoteAddr("192.0.2.10");
    badReq.addHeader("Host", "app.vouchwire.dev");
    badReq.addHeader("X-Forwarded-Host", "untrusted.other.test");
    MockHttpServletResponse badRes = new MockHttpServletResponse();
    strictAllowlist.doFilter(badReq, badRes, (r, w) -> {});
    assertThat(badRes.getStatus()).isEqualTo(400);
    assertThat(badRes.getContentAsString()).contains("INVALID_FORWARDED_HEADERS");
  }

  @Test
  void rightToLeftWalkResolvesIpv4AndIpv6ChainsAndRejectsConflictsAndMalformedHeaders()
      throws Exception {
    TrustedProxyFilter filter =
        new TrustedProxyFilter(
            new TrustedProxyProperties(List.of("192.0.2.0/24", "2001:db8:1::/48"), List.of()),
            errorWriter);

    // Dual-stack IPv4-mapped IPv6 peer matches IPv4 CIDR; leftmost spoofed 198.51.100.1 ignored.
    MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/auth/login");
    req.setRemoteAddr("::ffff:192.0.2.10");
    req.addHeader("Host", "api.vouchwire.test");
    req.addHeader("X-Forwarded-For", "198.51.100.1, 203.0.113.5, 2001:db8:1::55, 192.0.2.20");
    req.addHeader("X-Forwarded-Proto", "https");

    AtomicReference<HttpServletRequest> seen = new AtomicReference<>();
    MockHttpServletResponse res = new MockHttpServletResponse();
    filter.doFilter(req, res, (r, w) -> seen.set((HttpServletRequest) r));
    assertThat(res.getStatus()).isEqualTo(200);
    assertThat(seen.get().getRemoteAddr()).isEqualTo("203.0.113.5");
    assertThat(seen.get().getScheme()).isEqualTo("https");

    // Conflicting Forwarded vs X-Forwarded-For client IPs fail closed with 400.
    MockHttpServletRequest conflictReq = new MockHttpServletRequest("GET", "/api/v1/auth/csrf");
    conflictReq.setRemoteAddr("192.0.2.10");
    conflictReq.addHeader("Host", "api.vouchwire.test");
    conflictReq.addHeader("X-Forwarded-For", "203.0.113.5");
    conflictReq.addHeader("Forwarded", "for=203.0.113.99;proto=https");
    MockHttpServletResponse conflictRes = new MockHttpServletResponse();
    filter.doFilter(conflictReq, conflictRes, (r, w) -> {});
    assertThat(conflictRes.getStatus()).isEqualTo(400);
    assertThat(conflictRes.getContentAsString()).contains("INVALID_FORWARDED_HEADERS");

    // Excessive hops (>16) fail closed with 400.
    MockHttpServletRequest hopReq = new MockHttpServletRequest("GET", "/api/v1/auth/csrf");
    hopReq.setRemoteAddr("192.0.2.10");
    hopReq.addHeader("Host", "api.vouchwire.test");
    hopReq.addHeader("X-Forwarded-For", String.join(", ", Collections.nCopies(17, "203.0.113.7")));
    MockHttpServletResponse hopRes = new MockHttpServletResponse();
    filter.doFilter(hopReq, hopRes, (r, w) -> {});
    assertThat(hopRes.getStatus()).isEqualTo(400);
    assertThat(hopRes.getContentAsString()).contains("INVALID_FORWARDED_HEADERS");
  }

  @Test
  void rejectsHostnameInTrustedCidrsAtStartupWithoutDns() {
    assertThatThrownBy(
            () ->
                new TrustedProxyFilter(
                    new TrustedProxyProperties(List.of("proxy.internal"), List.of()), errorWriter))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("trusted-cidrs");
  }
}

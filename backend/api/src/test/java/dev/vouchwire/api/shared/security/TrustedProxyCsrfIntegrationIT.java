package dev.vouchwire.api.shared.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Full-stack verification of {@link TrustedProxyFilter}, explicit {@code XSRF-TOKEN} {@code Secure}
 * attribute behind external TLS offload, filter ordering with {@link RateLimitFilter}, and
 * fail-closed header conflict rejection (NX-DEF-007).
 */
@SpringBootTest(
    properties = {
      "vouchwire.auth.cookie-secure=true",
      "vouchwire.proxy.trusted-cidrs=127.0.0.1/32,192.0.2.0/24",
      "vouchwire.proxy.allowed-hosts=app.vouchwire.dev",
      "vouchwire.rate-limit.enabled=true",
      "vouchwire.rate-limit.ip-max-requests=2",
      "vouchwire.rate-limit.ip-window-seconds=60",
      "vouchwire.rate-limit.account-max-requests=100",
      "vouchwire.auth.bcrypt-strength=10"
    })
@AutoConfigureMockMvc
@Testcontainers
class TrustedProxyCsrfIntegrationIT {

  @Container
  private static final PostgreSQLContainer<?> POSTGRES =
      new PostgreSQLContainer<>("postgres:17-alpine");

  @DynamicPropertySource
  static void dbProperties(DynamicPropertyRegistry registry) {
    registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
    registry.add("spring.datasource.username", POSTGRES::getUsername);
    registry.add("spring.datasource.password", POSTGRES::getPassword);
  }

  @Autowired private MockMvc mockMvc;

  @Test
  void setsSecureXsrfCookieAndIsolatesRateLimitByRightmostUntrustedClientIp() throws Exception {
    MvcResult csrfResult =
        mockMvc
            .perform(
                get("/api/v1/auth/csrf")
                    .header("Host", "app.vouchwire.dev")
                    .header("X-Forwarded-For", "198.51.100.1, 203.0.113.77, 192.0.2.5")
                    .header("X-Forwarded-Proto", "https")
                    .with(
                        req -> {
                          req.setScheme("http");
                          req.setSecure(false);
                          return req;
                        }))
            .andExpect(status().isOk())
            .andReturn();

    String setCookie =
        String.join("; ", csrfResult.getResponse().getHeaders(HttpHeaders.SET_COOKIE));
    assertThat(setCookie).contains("XSRF-TOKEN=");
    assertThat(setCookie).contains("Secure");
    jakarta.servlet.http.Cookie xsrfCookie = csrfResult.getResponse().getCookie("XSRF-TOKEN");
    assertThat(xsrfCookie).isNotNull();
    assertThat(xsrfCookie.getSecure()).isTrue();
    assertThat(xsrfCookie.getAttribute("SameSite")).isEqualTo("Lax");

    // Two failed login attempts for real client 203.0.113.77 exhaust the ip-max-requests=2 budget.
    for (int i = 0; i < 2; i++) {
      mockMvc
          .perform(
              post("/api/v1/auth/login")
                  .with(csrf())
                  .header("Host", "app.vouchwire.dev")
                  .header("X-Forwarded-For", "198.51.100.1, 203.0.113.77, 192.0.2.5")
                  .header("X-Forwarded-Proto", "https")
                  .contentType(MediaType.APPLICATION_JSON)
                  .content("{\"username\":\"no_such_user\",\"password\":\"wrong-password-12345\"}"))
          .andExpect(status().isUnauthorized());
    }

    // 3rd attempt from 203.0.113.77 (even with different spoofed leftmost IP) is rate limited
    // (429).
    mockMvc
        .perform(
            post("/api/v1/auth/login")
                .with(csrf())
                .header("Host", "app.vouchwire.dev")
                .header("X-Forwarded-For", "198.51.100.99, 203.0.113.77, 192.0.2.5")
                .header("X-Forwarded-Proto", "https")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"no_such_user\",\"password\":\"wrong-password-12345\"}"))
        .andExpect(status().isTooManyRequests())
        .andExpect(jsonPath("$.error.code").value("RATE_LIMITED"));

    // A distinct upstream client IP (203.0.113.88) via the same proxy still has fresh quota.
    mockMvc
        .perform(
            post("/api/v1/auth/login")
                .with(csrf())
                .header("Host", "app.vouchwire.dev")
                .header("X-Forwarded-For", "203.0.113.88, 192.0.2.5")
                .header("X-Forwarded-Proto", "https")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"no_such_user\",\"password\":\"wrong-password-12345\"}"))
        .andExpect(status().isUnauthorized());
  }

  @Test
  void conflictingForwardedHeadersFailClosedWithCanonical400AndSecurityHeaders() throws Exception {
    mockMvc
        .perform(
            get("/api/v1/auth/csrf")
                .header("Host", "app.vouchwire.dev")
                .header("X-Forwarded-For", "203.0.113.10")
                .header("X-Forwarded-Proto", "https")
                .header("Forwarded", "for=203.0.113.10;proto=http"))
        .andExpect(status().isBadRequest())
        .andExpect(header().exists("X-Request-ID"))
        .andExpect(header().exists("Content-Security-Policy"))
        .andExpect(jsonPath("$.error.code").value("INVALID_FORWARDED_HEADERS"))
        .andExpect(jsonPath("$.error.correlationId").isNotEmpty());
  }
}

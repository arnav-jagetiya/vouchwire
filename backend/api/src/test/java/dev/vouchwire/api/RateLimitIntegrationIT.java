package dev.vouchwire.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Request-boundary hardening (audit D-6): per-address auth budget with canonical 429 and
 * Retry-After, per-account failed-login budget that decays instead of locking accounts, and the
 * JSON body cap on both the Content-Length and the chunked read path.
 */
@SpringBootTest(
    properties = {
      "vouchwire.rate-limit.enabled=true",
      "vouchwire.rate-limit.ip-max-requests=10",
      "vouchwire.rate-limit.ip-window-seconds=3",
      "vouchwire.rate-limit.account-max-requests=3",
      "vouchwire.rate-limit.account-window-seconds=120",
      "vouchwire.rate-limit.json-max-bytes=512",
      // Keep the dummy bcrypt cheap so the per-address window can't expire mid-loop.
      "vouchwire.auth.bcrypt-strength=10"
    })
@AutoConfigureMockMvc
@Testcontainers
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class RateLimitIntegrationIT {

  @Container
  private static final PostgreSQLContainer<?> POSTGRES =
      new PostgreSQLContainer<>("postgres:17-alpine");

  @DynamicPropertySource
  static void databaseProperties(DynamicPropertyRegistry registry) {
    registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
    registry.add("spring.datasource.username", POSTGRES::getUsername);
    registry.add("spring.datasource.password", POSTGRES::getPassword);
  }

  @Autowired private MockMvc mockMvc;
  @Autowired private JdbcTemplate jdbcTemplate;
  @Autowired private dev.vouchwire.api.shared.security.SlidingWindowRateLimiter limiter;

  @BeforeEach
  void resetAddressBudget() {
    limiter.reset("auth-ip:127.0.0.1");
  }

  @Test
  @Order(1)
  void failedLoginBudgetIsPerAccountDecaysAndCannotRedeemCredentials() throws Exception {
    register("rl_account", "RL Account");
    for (int i = 0; i < 3; i++) {
      mockMvc
          .perform(
              post("/api/v1/auth/login")
                  .with(csrf())
                  .contentType(MediaType.APPLICATION_JSON)
                  .content("{\"username\":\"rl_account\",\"password\":\"wrong-password-12345\"}"))
          .andExpect(status().isUnauthorized())
          .andExpect(jsonPath("$.error.code").value("INVALID_CREDENTIALS"));
    }
    mockMvc
        .perform(
            post("/api/v1/auth/login")
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"rl_account\",\"password\":\"wrong-password-12345\"}"))
        .andExpect(status().isTooManyRequests())
        .andExpect(jsonPath("$.error.code").value("RATE_LIMITED"))
        .andExpect(jsonPath("$.error.correlationId").isNotEmpty())
        .andExpect(header().exists("Retry-After"));
    // Fail-closed budget: correct credentials are refused while the account window is open...
    mockMvc
        .perform(
            post("/api/v1/auth/login")
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"rl_account\",\"password\":\"correct-horse-battery\"}"))
        .andExpect(status().isTooManyRequests());
    // ...while an unrelated username is unaffected: the limit is not a global lockout.
    mockMvc
        .perform(
            post("/api/v1/auth/login")
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"rl_spare\",\"password\":\"wrong-password-12345\"}"))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.error.code").value("INVALID_CREDENTIALS"));
  }

  @Test
  @Order(2)
  void addressBudgetBlocksAuthAttemptsAndRecoversAfterWindow() throws Exception {
    for (int i = 1; i <= 10; i++) {
      mockMvc
          .perform(
              post("/api/v1/auth/login")
                  .with(csrf())
                  .contentType(MediaType.APPLICATION_JSON)
                  .content(
                      "{\"username\":\"rl_probe-"
                          + i
                          + "\",\"password\":\"wrong-password-12345\"}"))
          .andExpect(status().isUnauthorized());
    }
    mockMvc
        .perform(
            post("/api/v1/auth/login")
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"rl_probe-11\",\"password\":\"wrong-password-12345\"}"))
        .andExpect(status().isTooManyRequests())
        .andExpect(jsonPath("$.error.code").value("RATE_LIMITED"))
        .andExpect(jsonPath("$.error.message").isNotEmpty())
        .andExpect(jsonPath("$.error.correlationId").isNotEmpty());
    long retryAfter =
        Long.parseLong(
            mockMvc
                .perform(
                    post("/api/v1/auth/login")
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                            "{\"username\":\"rl_probe-12\",\"password\":\"wrong-password-12345\"}"))
                .andReturn()
                .getResponse()
                .getHeaderValue("Retry-After")
                .toString());
    assertThat(retryAfter).isBetween(1L, 3L);
    Thread.sleep(3100);
    mockMvc
        .perform(
            post("/api/v1/auth/login")
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"rl_probe-13\",\"password\":\"wrong-password-12345\"}"))
        .andExpect(status().isUnauthorized());
  }

  @Test
  @Order(3)
  void oversizedJsonBodiesAreRejectedOnBothLengthPaths() throws Exception {
    String padding = "x".repeat(1024);
    // Chunked path: no Content-Length, so the reading wrapper trips the cap mid-body.
    mockMvc
        .perform(
            post("/api/v1/auth/register")
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    "{\"username\":\"rl_oversize\",\"displayName\":\"RL Oversize\",\"password\":\""
                        + padding
                        + "\"}")
                .with(
                    request -> {
                      // Drop the derived Content-Length so the request looks chunked.
                      request.removeHeader("Content-Length");
                      return request;
                    }))
        .andExpect(status().isPayloadTooLarge())
        .andExpect(jsonPath("$.error.code").value("PAYLOAD_TOO_LARGE"))
        .andExpect(jsonPath("$.error.correlationId").isNotEmpty());
    // Content-Length path: rejected before the body is read.
    mockMvc
        .perform(
            post("/api/v1/auth/register")
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    "{\"username\":\"rl_oversize\",\"displayName\":\"RL Oversize\",\"password\":\""
                        + padding
                        + "\"}"))
        .andExpect(status().isPayloadTooLarge())
        .andExpect(jsonPath("$.error.code").value("PAYLOAD_TOO_LARGE"));
    assertThat(
            jdbcTemplate.queryForObject(
                "SELECT count(*) FROM nexora.user_account WHERE username = 'rl_oversize'",
                Integer.class))
        .isZero();
    // DELETE mutations also pass through the body cap so smuggled payloads cannot bypass it.
    mockMvc
        .perform(
            org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(
                    "/api/v1/workspaces/" + java.util.UUID.randomUUID())
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"padding\":\"" + padding + "\"}"))
        .andExpect(status().isPayloadTooLarge())
        .andExpect(jsonPath("$.error.code").value("PAYLOAD_TOO_LARGE"));
    // Ordinary payloads still pass through the capped wrapper untouched.
    register("rl_small", "RL Small");
  }

  private void register(String username, String displayName) throws Exception {
    mockMvc
        .perform(
            post("/api/v1/auth/register")
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    "{\"username\":\""
                        + username
                        + "\",\"displayName\":\""
                        + displayName
                        + "\",\"password\":\"correct-horse-battery\"}"))
        .andExpect(status().isCreated());
  }
}

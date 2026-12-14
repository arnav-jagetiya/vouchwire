package dev.vouchwire.api.shared.observability;

import static org.hamcrest.Matchers.matchesPattern;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.vouchwire.api.shared.security.SecurityHeadersFilter;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

class ApiBoundaryFilterTest {

  private MockMvc mockMvc;

  @BeforeEach
  void setUp() {
    mockMvc =
        MockMvcBuilders.standaloneSetup(new ProbeController())
            .addFilters(new RequestCorrelationFilter(), new SecurityHeadersFilter())
            .build();
  }

  @Test
  void safeIncomingCorrelationIdIsPreserved() throws Exception {
    mockMvc
        .perform(
            get("/api/v1/probe")
                .header(RequestCorrelationFilter.REQUEST_ID_HEADER, "req_01.test-1"))
        .andExpect(status().isOk())
        .andExpect(header().string(RequestCorrelationFilter.REQUEST_ID_HEADER, "req_01.test-1"));
  }

  @Test
  void unsafeIncomingCorrelationIdIsReplaced() throws Exception {
    mockMvc
        .perform(
            get("/api/v1/probe")
                .header(RequestCorrelationFilter.REQUEST_ID_HEADER, "bad id with spaces"))
        .andExpect(status().isOk())
        .andExpect(
            header().string(RequestCorrelationFilter.REQUEST_ID_HEADER, not("bad id with spaces")))
        .andExpect(
            header()
                .string(
                    RequestCorrelationFilter.REQUEST_ID_HEADER, matchesPattern("^[0-9a-f-]{36}$")));
  }

  @Test
  void baselineSecurityHeadersAreApplied() throws Exception {
    mockMvc
        .perform(get("/api/v1/probe"))
        .andExpect(status().isOk())
        .andExpect(header().string("X-Content-Type-Options", "nosniff"))
        .andExpect(header().string("X-Frame-Options", "DENY"))
        .andExpect(header().string("Referrer-Policy", "no-referrer"))
        .andExpect(header().string("Cache-Control", "no-store"))
        .andExpect(
            header()
                .string(
                    "Content-Security-Policy",
                    org.hamcrest.Matchers.containsString("frame-ancestors 'none'")));
  }

  @RestController
  static class ProbeController {
    @GetMapping("/api/v1/probe")
    String read() {
      return "ok";
    }
  }
}

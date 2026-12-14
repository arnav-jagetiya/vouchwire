package dev.vouchwire.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.vouchwire.api.shared.observability.RequestCorrelationFilter;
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
import org.springframework.test.web.servlet.MvcResult;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

@SpringBootTest(
    properties = {
      "management.endpoint.health.show-details=always",
      // Same rationale as CorePlatformIntegrationIT: lifecycle flows must not trip D-6 budgets.
      "vouchwire.rate-limit.ip-max-requests=10000",
      "vouchwire.rate-limit.account-max-requests=10000"
    })
@AutoConfigureMockMvc
@Testcontainers
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class FoundationIntegrationIT {

  @Container
  private static final PostgreSQLContainer<?> POSTGRES =
      new PostgreSQLContainer<>("postgres:17-alpine")
          .withDatabaseName("vouchwire")
          .withUsername("vouchwire")
          .withPassword("test-only-password");

  @DynamicPropertySource
  static void databaseProperties(DynamicPropertyRegistry registry) {
    registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
    registry.add("spring.datasource.username", POSTGRES::getUsername);
    registry.add("spring.datasource.password", POSTGRES::getPassword);
    registry.add("spring.datasource.hikari.connection-timeout", () -> 500);
  }

  @Autowired private JdbcTemplate jdbcTemplate;
  @Autowired private MockMvc mockMvc;
  @Autowired private ObjectMapper objectMapper;

  @Test
  @Order(1)
  void flywayAppliesCorePlatformMigrationsToRealPostgres() {
    Integer successfulMigrations =
        jdbcTemplate.queryForObject(
            "SELECT count(*) FROM nexora.flyway_schema_history"
                + " WHERE version IN ('1', '2') AND success = true",
            Integer.class);

    assertThat(successfulMigrations).isEqualTo(2);
    assertThat(
            jdbcTemplate.queryForObject(
                "SELECT schema_name FROM information_schema.schemata WHERE schema_name = 'nexora'",
                String.class))
        .isEqualTo("nexora");
    assertThat(
            jdbcTemplate.queryForObject(
                "SELECT count(*) FROM information_schema.tables"
                    + " WHERE table_schema = 'nexora'"
                    + " AND table_name IN"
                    + " ('user_account', 'workspace', 'workspace_member', 'user_session',"
                    + " 'application')",
                Integer.class))
        .isEqualTo(5);
  }

  @Test
  @Order(2)
  void readinessIncludesAHealthyDatabaseAndSecurityHeaders() throws Exception {
    mockMvc
        .perform(get("/actuator/health/readiness"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("UP"))
        .andExpect(jsonPath("$.components.db.status").value("UP"))
        .andExpect(header().string("X-Content-Type-Options", "nosniff"))
        .andExpect(header().exists(RequestCorrelationFilter.REQUEST_ID_HEADER));
  }

  @Test
  @Order(3)
  void unknownApiResourceUsesTheSameCorrelationIdInBodyAndHeader() throws Exception {
    String password = "foundation-passphrase";
    mockMvc
        .perform(
            post("/api/v1/auth/register")
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    "{\"username\":\"foundation_it\",\"displayName\":\"Foundation IT\","
                        + "\"password\":\""
                        + password
                        + "\"}"))
        .andExpect(status().isCreated());
    MvcResult login =
        mockMvc
            .perform(
                post("/api/v1/auth/login")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"username\":\"foundation_it\",\"password\":\"" + password + "\"}"))
            .andExpect(status().isOk())
            .andReturn();

    MvcResult result =
        mockMvc
            .perform(get("/api/v1/does-not-exist").cookie(login.getResponse().getCookies()[0]))
            .andExpect(status().isNotFound())
            .andExpect(jsonPath("$.error.code").value("NOT_FOUND"))
            .andExpect(jsonPath("$.error.message").value("The requested resource was not found."))
            .andReturn();

    String bodyCorrelationId =
        objectMapper
            .readTree(result.getResponse().getContentAsString())
            .at("/error/correlationId")
            .asText();
    assertThat(bodyCorrelationId).isNotBlank();
    assertThat(result.getResponse().getHeader(RequestCorrelationFilter.REQUEST_ID_HEADER))
        .isEqualTo(bodyCorrelationId);
  }

  @Test
  @Order(4)
  void readinessFailsWhenPostgresIsUnavailable() throws Exception {
    POSTGRES.stop();

    mockMvc
        .perform(get("/actuator/health/readiness"))
        .andExpect(status().isServiceUnavailable())
        .andExpect(jsonPath("$.status").value("DOWN"))
        .andExpect(jsonPath("$.components.db.status").value("DOWN"));
  }
}

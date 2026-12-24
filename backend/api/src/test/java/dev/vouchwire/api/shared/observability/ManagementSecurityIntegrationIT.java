package dev.vouchwire.api.shared.observability;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.actuate.observability.AutoConfigureObservability;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.boot.test.web.server.LocalManagementPort;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Verifies DEF-M8B-01 & DEF-M8B-02:
 *
 * <ul>
 *   <li>{@code /actuator/prometheus} is permitted unauthenticated ONLY on the separate management
 *       port, never on the main API port.
 *   <li>{@code /actuator/health/readiness} and {@code /actuator/health/liveness} remain accessible.
 *   <li>Main API endpoints remain authenticated.
 *   <li>{@link ManagementServerBindingValidator} rejects wildcard, blank, and invalid bind IPs.
 * </ul>
 */
@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = {
      "management.server.port=0",
      "management.server.address=127.0.0.1",
      "management.endpoints.web.exposure.include=health,prometheus",
      "management.endpoint.health.probes.enabled=true",
      "vouchwire.auth.bcrypt-strength=10"
    })
@AutoConfigureObservability
@Testcontainers
class ManagementSecurityIntegrationIT {

  @Container
  private static final PostgreSQLContainer<?> POSTGRES =
      new PostgreSQLContainer<>("postgres:17-alpine");

  @DynamicPropertySource
  static void dbProperties(DynamicPropertyRegistry registry) {
    registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
    registry.add("spring.datasource.username", POSTGRES::getUsername);
    registry.add("spring.datasource.password", POSTGRES::getPassword);
  }

  @LocalServerPort private int mainPort;
  @LocalManagementPort private int managementPort;
  @Autowired private TestRestTemplate restTemplate;

  @Test
  void permitsPrometheusOnlyOnSeparateManagementPortAndPreservesMainApiAuth() {
    assertThat(managementPort).isNotEqualTo(mainPort);

    ResponseEntity<String> mgmtProm =
        restTemplate.getForEntity(
            "http://127.0.0.1:" + managementPort + "/actuator/prometheus", String.class);
    assertThat(mgmtProm.getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(mgmtProm.getBody()).contains("vouchwire_deliveries_pending");

    ResponseEntity<String> mgmtReady =
        restTemplate.getForEntity(
            "http://127.0.0.1:" + managementPort + "/actuator/health/readiness", String.class);
    assertThat(mgmtReady.getStatusCode()).isEqualTo(HttpStatus.OK);

    ResponseEntity<String> mainProm =
        restTemplate.getForEntity(
            "http://127.0.0.1:" + mainPort + "/actuator/prometheus", String.class);
    assertThat(mainProm.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);

    ResponseEntity<String> mainApi =
        restTemplate.getForEntity(
            "http://127.0.0.1:" + mainPort + "/api/v1/workspaces", String.class);
    assertThat(mainApi.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
  }

  @Test
  void bindingValidatorRejectsWildcardBlankAndNonIpValues() {
    assertThrows(
        IllegalStateException.class,
        () -> ManagementServerBindingValidator.validateBindAddress(""));
    assertThrows(
        IllegalStateException.class,
        () -> ManagementServerBindingValidator.validateBindAddress("0.0.0.0"));
    assertThrows(
        IllegalStateException.class,
        () -> ManagementServerBindingValidator.validateBindAddress("::"));
    assertThrows(
        IllegalStateException.class,
        () -> ManagementServerBindingValidator.validateBindAddress("localhost"));
    assertThat(
            ManagementServerBindingValidator.validateBindAddress("172.30.10.10").getHostAddress())
        .isEqualTo("172.30.10.10");
  }
}

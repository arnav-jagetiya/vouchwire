package dev.vouchwire.worker.delivery;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import io.micrometer.prometheusmetrics.PrometheusConfig;
import io.micrometer.prometheusmetrics.PrometheusMeterRegistry;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;

class WorkerOpsHttpServerTest {

  private final HttpClient httpClient = HttpClient.newHttpClient();

  @Test
  void servesLiveReadyAndPrometheusMetricsEndpoints() throws Exception {
    DeliveryWorkerCoordinator coordinator = mock(DeliveryWorkerCoordinator.class);
    when(coordinator.isDispatcherHealthy(Duration.ofSeconds(30))).thenReturn(true);

    JdbcTemplate jdbc = mock(JdbcTemplate.class);
    when(jdbc.queryForObject("SELECT 1", Integer.class)).thenReturn(1);

    PrometheusMeterRegistry registry = new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
    registry.counter("vouchwire_worker_test_counter").increment();

    WorkerOpsHttpServer server =
        new WorkerOpsHttpServer(
            coordinator, jdbc, registry, new WorkerOpsProperties(true, 0, Duration.ofSeconds(30)));
    server.start();
    try {
      int port = server.boundPort();
      assertTrue(port > 0);
      assertTrue(server.isRunning());

      HttpResponse<String> live = get(port, "/healthz/live");
      assertEquals(200, live.statusCode());
      assertTrue(live.body().contains("\"status\":\"UP\""));

      HttpResponse<String> ready = get(port, "/healthz/ready");
      assertEquals(200, ready.statusCode());
      assertTrue(ready.body().contains("\"status\":\"UP\""));

      HttpResponse<String> metrics = get(port, "/metrics");
      assertEquals(200, metrics.statusCode());
      assertTrue(metrics.body().contains("vouchwire_worker_test_counter"));
    } finally {
      server.stop();
      assertFalse(server.isRunning());
    }
  }

  @Test
  void returns503WhenDatabaseUnavailableOrWorkerStalled() throws Exception {
    DeliveryWorkerCoordinator coordinator = mock(DeliveryWorkerCoordinator.class);
    when(coordinator.isDispatcherHealthy(Duration.ofSeconds(30))).thenReturn(true);

    JdbcTemplate jdbc = mock(JdbcTemplate.class);
    when(jdbc.queryForObject("SELECT 1", Integer.class))
        .thenThrow(new DataAccessResourceFailureException("db down"));

    PrometheusMeterRegistry registry = new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
    WorkerOpsHttpServer server =
        new WorkerOpsHttpServer(
            coordinator, jdbc, registry, new WorkerOpsProperties(true, 0, Duration.ofSeconds(30)));
    server.start();
    try {
      int port = server.boundPort();
      HttpResponse<String> readyDown = get(port, "/healthz/ready");
      assertEquals(503, readyDown.statusCode());
      assertTrue(readyDown.body().contains("DB_UNAVAILABLE"));

      doReturn(1).when(jdbc).queryForObject("SELECT 1", Integer.class);
      when(coordinator.isDispatcherHealthy(Duration.ofSeconds(30))).thenReturn(false);
      HttpResponse<String> readyStalled = get(port, "/healthz/ready");
      assertEquals(503, readyStalled.statusCode());
      assertTrue(readyStalled.body().contains("WORKER_STALLED"));
    } finally {
      server.stop();
    }
  }

  @Test
  void failsFastWhenPortAlreadyInUse() {
    DeliveryWorkerCoordinator coordinator = mock(DeliveryWorkerCoordinator.class);
    JdbcTemplate jdbc = mock(JdbcTemplate.class);
    PrometheusMeterRegistry registry = new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);

    WorkerOpsHttpServer first =
        new WorkerOpsHttpServer(
            coordinator, jdbc, registry, new WorkerOpsProperties(true, 0, Duration.ofSeconds(30)));
    first.start();
    try {
      WorkerOpsHttpServer second =
          new WorkerOpsHttpServer(
              coordinator,
              jdbc,
              registry,
              new WorkerOpsProperties(true, first.boundPort(), Duration.ofSeconds(30)));
      assertThrows(IllegalStateException.class, second::start);
    } finally {
      first.stop();
    }
  }

  @Test
  void rejectsWildcardBlankAndInvalidBindAddresses() {
    assertThrows(
        IllegalArgumentException.class,
        () -> new WorkerOpsProperties(true, 8081, Duration.ofSeconds(30), ""));
    assertThrows(
        IllegalArgumentException.class,
        () -> new WorkerOpsProperties(true, 8081, Duration.ofSeconds(30), "0.0.0.0"));
    assertThrows(
        IllegalArgumentException.class,
        () -> new WorkerOpsProperties(true, 8081, Duration.ofSeconds(30), "::"));
    assertThrows(
        IllegalArgumentException.class,
        () -> new WorkerOpsProperties(true, 8081, Duration.ofSeconds(30), "worker.internal"));
    assertEquals(
        "172.30.20.10",
        new WorkerOpsProperties(true, 8081, Duration.ofSeconds(30), "172.30.20.10")
            .resolvedBindAddress()
            .getHostAddress());
  }

  private HttpResponse<String> get(int port, String path) throws IOException, InterruptedException {
    HttpRequest request =
        HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path)).GET().build();
    return httpClient.send(request, HttpResponse.BodyHandlers.ofString());
  }
}

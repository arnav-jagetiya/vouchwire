package dev.vouchwire.worker.delivery;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import io.micrometer.prometheusmetrics.PrometheusMeterRegistry;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Objects;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.SmartLifecycle;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Lightweight internal-only HTTP server using JDK {@link HttpServer} so {@code delivery-worker}
 * keeps {@code spring.main.web-application-type=none} (zero Tomcat/Spring MVC surface) while
 * exposing {@code /healthz/live}, {@code /healthz/ready}, and {@code /metrics} on {@code
 * worker-ops-net}. Fails fast if the port cannot bind.
 */
public final class WorkerOpsHttpServer implements SmartLifecycle {

  private static final Logger log = LoggerFactory.getLogger(WorkerOpsHttpServer.class);

  private final DeliveryWorkerCoordinator coordinator;
  private final JdbcTemplate jdbc;
  private final PrometheusMeterRegistry prometheusRegistry;
  private final WorkerOpsProperties properties;
  private final AtomicBoolean running = new AtomicBoolean(false);
  private HttpServer server;

  public WorkerOpsHttpServer(
      DeliveryWorkerCoordinator coordinator,
      JdbcTemplate jdbc,
      PrometheusMeterRegistry prometheusRegistry,
      WorkerOpsProperties properties) {
    this.coordinator = Objects.requireNonNull(coordinator, "coordinator");
    this.jdbc = Objects.requireNonNull(jdbc, "jdbc");
    this.prometheusRegistry = Objects.requireNonNull(prometheusRegistry, "prometheusRegistry");
    this.properties = Objects.requireNonNull(properties, "properties");
  }

  @Override
  public void start() {
    if (!running.compareAndSet(false, true)) {
      return;
    }
    try {
      HttpServer http =
          HttpServer.create(
              new InetSocketAddress(properties.resolvedBindAddress(), properties.port()), 0);
      http.createContext("/healthz/live", this::handleLive);
      http.createContext("/healthz/ready", this::handleReady);
      http.createContext("/metrics", this::handleMetrics);
      http.setExecutor(
          Executors.newFixedThreadPool(
              2,
              r -> {
                Thread t = new Thread(r, "vouchwire-worker-ops");
                t.setDaemon(true);
                return t;
              }));
      http.start();
      this.server = http;
      log.info(
          "worker.ops.started bindAddress={} port={}",
          http.getAddress().getAddress().getHostAddress(),
          http.getAddress().getPort());
    } catch (IOException ex) {
      running.set(false);
      throw new IllegalStateException(
          "Failed to bind WorkerOpsHttpServer on port " + properties.port(), ex);
    }
  }

  @Override
  public void stop() {
    if (!running.compareAndSet(true, false)) {
      return;
    }
    if (server != null) {
      server.stop(1);
      server = null;
      log.info("worker.ops.stopped");
    }
  }

  @Override
  public boolean isRunning() {
    return running.get();
  }

  @Override
  public int getPhase() {
    return Integer.MAX_VALUE - 50;
  }

  public int boundPort() {
    return server != null ? server.getAddress().getPort() : -1;
  }

  private void handleLive(HttpExchange exchange) throws IOException {
    if (!"GET".equals(exchange.getRequestMethod())) {
      send(exchange, 405, "application/json", "{\"error\":\"METHOD_NOT_ALLOWED\"}");
      return;
    }
    if (running.get()) {
      send(exchange, 200, "application/json", "{\"status\":\"UP\"}");
    } else {
      send(exchange, 503, "application/json", "{\"status\":\"DOWN\"}");
    }
  }

  private void handleReady(HttpExchange exchange) throws IOException {
    if (!"GET".equals(exchange.getRequestMethod())) {
      send(exchange, 405, "application/json", "{\"error\":\"METHOD_NOT_ALLOWED\"}");
      return;
    }
    if (!coordinator.isDispatcherHealthy(properties.staleThreshold())) {
      send(
          exchange, 503, "application/json", "{\"status\":\"DOWN\",\"reason\":\"WORKER_STALLED\"}");
      return;
    }
    try {
      Integer one = jdbc.queryForObject("SELECT 1", Integer.class);
      if (one != null && one == 1) {
        send(exchange, 200, "application/json", "{\"status\":\"UP\"}");
      } else {
        send(
            exchange,
            503,
            "application/json",
            "{\"status\":\"DOWN\",\"reason\":\"DB_UNAVAILABLE\"}");
      }
    } catch (Exception ex) {
      send(
          exchange, 503, "application/json", "{\"status\":\"DOWN\",\"reason\":\"DB_UNAVAILABLE\"}");
    }
  }

  private void handleMetrics(HttpExchange exchange) throws IOException {
    if (!"GET".equals(exchange.getRequestMethod())) {
      send(exchange, 405, "application/json", "{\"error\":\"METHOD_NOT_ALLOWED\"}");
      return;
    }
    send(exchange, 200, "text/plain; version=0.0.4; charset=utf-8", prometheusRegistry.scrape());
  }

  private static void send(HttpExchange exchange, int status, String contentType, String body)
      throws IOException {
    byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
    exchange.getResponseHeaders().set("Content-Type", contentType);
    exchange.sendResponseHeaders(status, bytes.length);
    try (OutputStream os = exchange.getResponseBody()) {
      os.write(bytes);
    }
  }
}

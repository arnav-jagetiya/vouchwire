package dev.vouchwire.demo.runtime;

import dev.vouchwire.api.VouchwireApiApplication;
import dev.vouchwire.demo.seeder.DemoSeederApplication;
import dev.vouchwire.worker.DeliveryWorkerApplication;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ApplicationListener;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.event.ContextClosedEvent;

/**
 * Isolated Docker demo launcher that runs real Vouchwire API, Delivery Worker, or Seeder
 * components inside the isolated {@code demo-internal} bridge network without adding any demo
 * classes or SSRF/TLS bypasses to production {@code backend/} artifacts.
 */
public final class DemoRuntimeEntrypoint {

  private DemoRuntimeEntrypoint() {}

  public static void main(String[] args) throws InterruptedException {
    String role = resolveRole(args);
    switch (role) {
      case "seeder" ->
          new SpringApplicationBuilder(DemoSeederApplication.class)
              .web(WebApplicationType.NONE)
              .properties(Map.of("spring.config.name", "demo-seeder"))
              .run(args);
      case "api" ->
          new SpringApplicationBuilder(VouchwireApiApplication.class, DemoApiConfiguration.class)
              .web(WebApplicationType.SERVLET)
              .properties(Map.of("spring.config.name", "demo-api"))
              .run(args);
      case "worker" -> {
        ConfigurableApplicationContext ctx =
            new SpringApplicationBuilder(
                    DeliveryWorkerApplication.class, DemoWorkerConfiguration.class)
                .web(WebApplicationType.NONE)
                .properties(Map.of("spring.config.name", "demo-worker"))
                .run(args);
        awaitClose(ctx);
      }
      default ->
          throw new IllegalStateException(
              "Unsupported DEMO_ROLE '" + role + "'; expected 'seeder', 'api', or 'worker'.");
    }
  }

  private static String resolveRole(String[] args) {
    for (String arg : args) {
      if (arg.startsWith("--demo.role=")) {
        return arg.substring("--demo.role=".length()).trim().toLowerCase(Locale.ROOT);
      }
    }
    String envRole = System.getenv("DEMO_ROLE");
    return envRole == null ? "seeder" : envRole.trim().toLowerCase(Locale.ROOT);
  }

  private static void awaitClose(ConfigurableApplicationContext context)
      throws InterruptedException {
    CountDownLatch closed = new CountDownLatch(1);
    context.addApplicationListener(
        (ApplicationListener<ContextClosedEvent>) event -> closed.countDown());
    if (context.isActive()) {
      closed.await();
    }
  }
}

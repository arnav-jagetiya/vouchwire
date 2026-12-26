package dev.vouchwire.api.retention;

import jakarta.annotation.PreDestroy;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;

/**
 * Configures opt-in scheduled execution for {@link PayloadRetentionService}. When {@code
 * vouchwire.retention.enabled=false} (the default in all profiles), no background scheduler thread
 * is started.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(PayloadRetentionProperties.class)
public class PayloadRetentionConfiguration {

  private static final Logger log = LoggerFactory.getLogger(PayloadRetentionConfiguration.class);

  private final PayloadRetentionService retentionService;
  private final ScheduledExecutorService scheduler;

  public PayloadRetentionConfiguration(
      PayloadRetentionService retentionService, PayloadRetentionProperties properties) {
    this.retentionService = retentionService;
    if (!properties.enabled()) {
      this.scheduler = null;
      log.info(
          "Payload retention scheduler is disabled (vouchwire.retention.enabled=false, default payloadDays={})",
          properties.payloadDays());
      return;
    }

    this.scheduler =
        Executors.newSingleThreadScheduledExecutor(
            r -> {
              Thread t = new Thread(r, "vouchwire-payload-retention");
              t.setDaemon(true);
              return t;
            });
    this.scheduler.scheduleWithFixedDelay(
        this::runSafely,
        properties.initialDelay().toMillis(),
        properties.pollInterval().toMillis(),
        TimeUnit.MILLISECONDS);
    log.info(
        "Payload retention scheduler enabled: payloadDays={}, batchSize={}, pollInterval={}, initialDelay={}",
        properties.payloadDays(),
        properties.batchSize(),
        properties.pollInterval(),
        properties.initialDelay());
  }

  private void runSafely() {
    try {
      retentionService.purgeExpiredPayloads();
    } catch (Exception ex) {
      log.warn("Payload retention scheduled run failed: {}", ex.getMessage());
    }
  }

  @PreDestroy
  public void shutdown() {
    if (scheduler != null) {
      scheduler.shutdownNow();
    }
  }
}

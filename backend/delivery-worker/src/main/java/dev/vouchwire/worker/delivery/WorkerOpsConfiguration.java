package dev.vouchwire.worker.delivery;

import io.micrometer.prometheusmetrics.PrometheusConfig;
import io.micrometer.prometheusmetrics.PrometheusMeterRegistry;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(WorkerOpsProperties.class)
public class WorkerOpsConfiguration {

  @Bean
  @ConditionalOnMissingBean
  PrometheusMeterRegistry prometheusMeterRegistry() {
    return new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
  }

  @Bean
  @ConditionalOnProperty(prefix = "vouchwire.delivery.ops", name = "enabled", havingValue = "true")
  WorkerOpsHttpServer workerOpsHttpServer(
      DeliveryWorkerCoordinator coordinator,
      JdbcTemplate jdbc,
      PrometheusMeterRegistry prometheusRegistry,
      WorkerOpsProperties properties) {
    return new WorkerOpsHttpServer(coordinator, jdbc, prometheusRegistry, properties);
  }
}

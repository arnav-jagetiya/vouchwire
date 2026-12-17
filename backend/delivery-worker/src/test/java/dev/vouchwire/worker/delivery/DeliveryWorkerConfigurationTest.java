package dev.vouchwire.worker.delivery;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;

class DeliveryWorkerConfigurationTest {

  private final ApplicationContextRunner contextRunner =
      new ApplicationContextRunner().withUserConfiguration(PropertiesConfig.class);

  private final ApplicationContextRunner workerWiringRunner =
      new ApplicationContextRunner()
          .withInitializer(new ConfigDataApplicationContextInitializer())
          .withUserConfiguration(
              PropertiesConfig.class, InfrastructureStubs.class, DeliveryWorkerConfiguration.class)
          .withPropertyValues(
              "DATABASE_URL=jdbc:postgresql://localhost:5432/vouchwire",
              "DATABASE_USERNAME=vouchwire",
              "DATABASE_PASSWORD=test-only");

  @Test
  void bindsAllWorkerRetryAndLeasePropertiesFromConfig() {
    contextRunner
        .withPropertyValues(
            "vouchwire.delivery.retry.base-delay=10s",
            "vouchwire.delivery.retry.cap=10m",
            "vouchwire.delivery.lease.duration=30s",
            "vouchwire.delivery.worker.enabled=true",
            "vouchwire.delivery.worker.concurrency=8",
            "vouchwire.delivery.worker.poll-interval=100ms",
            "vouchwire.delivery.worker.reap-interval=2s",
            "vouchwire.delivery.worker.reap-batch-size=25",
            "vouchwire.delivery.worker.shutdown-timeout=5s")
        .run(
            context -> {
              assertThat(context).hasNotFailed();
              DeliveryRetryProperties retry = context.getBean(DeliveryRetryProperties.class);
              DeliveryLeaseProperties lease = context.getBean(DeliveryLeaseProperties.class);
              DeliveryWorkerProperties worker = context.getBean(DeliveryWorkerProperties.class);

              assertThat(retry.baseDelay()).isEqualTo(Duration.ofSeconds(10));
              assertThat(retry.cap()).isEqualTo(Duration.ofMinutes(10));
              assertThat(lease.duration()).isEqualTo(Duration.ofSeconds(30));
              assertThat(worker.enabled()).isTrue();
              assertThat(worker.concurrency()).isEqualTo(8);
              assertThat(worker.pollInterval()).isEqualTo(Duration.ofMillis(100));
              assertThat(worker.reapInterval()).isEqualTo(Duration.ofSeconds(2));
              assertThat(worker.reapBatchSize()).isEqualTo(25);
              assertThat(worker.shutdownTimeout()).isEqualTo(Duration.ofSeconds(5));
            });
  }

  @Test
  void failsStartupWhenPropertiesViolateBounds() {
    contextRunner
        .withPropertyValues(
            "vouchwire.delivery.retry.base-delay=5m", "vouchwire.delivery.retry.cap=1m")
        .run(context -> assertThat(context).hasFailed());

    contextRunner
        .withPropertyValues("vouchwire.delivery.worker.concurrency=0")
        .run(context -> assertThat(context).hasFailed());
  }

  @Test
  void wiresRealOutboundHttpExecutorWhenEncryptionKeyIsConfigured() {
    String testKey =
        java.util.Base64.getEncoder().encodeToString("0123456789abcdef0123456789abcdef".getBytes());
    workerWiringRunner
        .withPropertyValues(
            "vouchwire.delivery.worker.enabled=true",
            "vouchwire.b0.secrets.encryption-key=" + testKey)
        .run(
            context -> {
              assertThat(context).hasNotFailed();
              assertThat(context.getBean(DeliveryExecutor.class))
                  .isInstanceOf(OutboundHttpDeliveryExecutor.class);
              assertThat(context.getBean(DeliveryWorkerCoordinator.class).isRunning()).isTrue();
            });
  }

  @Test
  void wiresRealOutboundHttpExecutorWhenMultiVersionKeyRingIsConfigured() {
    String k1 =
        java.util.Base64.getEncoder().encodeToString("0123456789abcdef0123456789abcdef".getBytes());
    String k2 =
        java.util.Base64.getEncoder().encodeToString("fedcba9876543210fedcba9876543210".getBytes());
    workerWiringRunner
        .withPropertyValues(
            "vouchwire.delivery.worker.enabled=true",
            "vouchwire.b0.secrets.keys-encoded=1=" + k1 + ",2=" + k2,
            "vouchwire.b0.secrets.active-key-version=2")
        .run(
            context -> {
              assertThat(context).hasNotFailed();
              assertThat(context.getBean(DeliveryExecutor.class))
                  .isInstanceOf(OutboundHttpDeliveryExecutor.class);
              assertThat(
                      context
                          .getBean(dev.vouchwire.core.security.EncryptionKeyRing.class)
                          .activeVersion())
                  .isEqualTo(2);
            });
  }

  @Test
  void failsStartupWhenAttemptTimeoutExceedsLeaseMargin() {
    workerWiringRunner
        .withUserConfiguration(StubExecutorConfig.class)
        .withPropertyValues(
            "vouchwire.delivery.lease.duration=15s", "vouchwire.delivery.http.attempt-timeout=11s")
        .run(
            context -> {
              assertThat(context).hasFailed();
              assertThat(context.getStartupFailure())
                  .hasRootCauseInstanceOf(IllegalArgumentException.class)
                  .hasMessageContaining("margin");
            });
  }

  @Test
  void defaultApplicationYamlDisablesWorkerSafelyWithoutAnExecutor() {
    workerWiringRunner.run(
        context -> {
          assertThat(context).hasNotFailed();
          assertThat(context.getBean(DeliveryWorkerProperties.class).enabled()).isFalse();
          assertThat(context.getBeanProvider(DeliveryExecutor.class).getIfAvailable()).isNull();
          DeliveryWorkerCoordinator coordinator = context.getBean(DeliveryWorkerCoordinator.class);
          assertThat(coordinator.isAutoStartup()).isFalse();
          assertThat(coordinator.isRunning()).isFalse();
        });
  }

  @Test
  void failsFastWhenExplicitlyEnabledWithoutADeliveryExecutor() {
    workerWiringRunner
        .withPropertyValues("vouchwire.delivery.worker.enabled=true")
        .run(
            context -> {
              assertThat(context).hasFailed();
              assertThat(context.getStartupFailure())
                  .hasRootCauseInstanceOf(IllegalStateException.class)
                  .hasMessageContaining("DeliveryExecutor");
            });
  }

  @Test
  void startsEnabledCoordinatorWhenRealExecutorIsRegistered() {
    workerWiringRunner
        .withUserConfiguration(StubExecutorConfig.class)
        .withPropertyValues("vouchwire.delivery.worker.enabled=true")
        .run(
            context -> {
              assertThat(context).hasNotFailed();
              DeliveryWorkerCoordinator coordinator =
                  context.getBean(DeliveryWorkerCoordinator.class);
              assertThat(coordinator.isAutoStartup()).isTrue();
              assertThat(coordinator.isRunning()).isTrue();
            });
  }

  @EnableConfigurationProperties({
    DeliveryRetryProperties.class,
    DeliveryLeaseProperties.class,
    DeliveryHttpProperties.class,
    DeliveryWorkerProperties.class
  })
  static class PropertiesConfig {}

  @Configuration(proxyBeanMethods = false)
  static class InfrastructureStubs {
    @Bean
    JdbcTemplate jdbcTemplate() {
      return mock(JdbcTemplate.class);
    }

    @Bean
    PlatformTransactionManager platformTransactionManager() {
      return mock(PlatformTransactionManager.class);
    }
  }

  @Configuration(proxyBeanMethods = false)
  static class StubExecutorConfig {
    @Bean
    DeliveryExecutor deliveryExecutor() {
      return delivery -> DeliveryResult.success(200, 1);
    }
  }
}

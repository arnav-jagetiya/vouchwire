package dev.nexora.worker.delivery;

import java.util.concurrent.ThreadLocalRandom;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Configuration(proxyBeanMethods = false)
public class DeliveryWorkerConfiguration {

  @Bean
  RetryPolicy retryPolicy(DeliveryRetryProperties properties) {
    return new RetryPolicy(
        properties.baseDelay(), properties.cap(), () -> ThreadLocalRandom.current().nextDouble());
  }

  @Bean
  DeliveryClaimService deliveryClaimService(
      JdbcTemplate jdbcTemplate,
      PlatformTransactionManager transactionManager,
      DeliveryLeaseProperties leaseProperties) {
    return new DeliveryClaimService(
        jdbcTemplate, new TransactionTemplate(transactionManager), leaseProperties.duration());
  }

  @Bean
  DeliveryFinaliser deliveryFinaliser(
      JdbcTemplate jdbcTemplate,
      PlatformTransactionManager transactionManager,
      RetryPolicy retryPolicy) {
    return new DeliveryFinaliser(
        jdbcTemplate, new TransactionTemplate(transactionManager), retryPolicy);
  }

  @Bean
  DeliveryReaper deliveryReaper(
      JdbcTemplate jdbcTemplate,
      PlatformTransactionManager transactionManager,
      RetryPolicy retryPolicy) {
    return new DeliveryReaper(
        jdbcTemplate, new TransactionTemplate(transactionManager), retryPolicy);
  }

  @Bean
  DeliveryWorkerCoordinator deliveryWorkerCoordinator(
      DeliveryClaimService claimService,
      ObjectProvider<DeliveryExecutor> executorProvider,
      DeliveryFinaliser finaliser,
      DeliveryReaper reaper,
      DeliveryWorkerProperties properties) {
    DeliveryExecutor executor = executorProvider.getIfAvailable();
    if (Boolean.TRUE.equals(properties.enabled()) && executor == null) {
      throw new IllegalStateException(
          "nexora.delivery.worker.enabled=true requires a DeliveryExecutor bean;"
              + " outbound transport is not configured.");
    }
    return new DeliveryWorkerCoordinator(claimService, executor, finaliser, reaper, properties);
  }
}

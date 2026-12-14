package dev.vouchwire.worker.delivery;

import dev.vouchwire.core.network.DestinationUrlPolicy;
import dev.vouchwire.core.network.IpAddressPolicy;
import dev.vouchwire.core.security.SecretCipher;
import dev.vouchwire.core.security.StandardWebhookSigner;
import java.util.concurrent.ThreadLocalRandom;
import javax.net.ssl.SSLContext;
import org.apache.hc.client5.http.DnsResolver;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Configuration(proxyBeanMethods = false)
public class DeliveryWorkerConfiguration {

  @Bean
  IpAddressPolicy ipAddressPolicy() {
    return IpAddressPolicy.defaultPolicy();
  }

  @Bean
  DestinationUrlPolicy destinationUrlPolicy(IpAddressPolicy ipAddressPolicy) {
    return new DestinationUrlPolicy(ipAddressPolicy);
  }

  @Bean
  StandardWebhookSigner standardWebhookSigner() {
    return new StandardWebhookSigner();
  }

  @Bean
  RetryPolicy retryPolicy(DeliveryRetryProperties properties) {
    return new RetryPolicy(
        properties.baseDelay(), properties.cap(), () -> ThreadLocalRandom.current().nextDouble());
  }

  @Bean
  DeliveryClaimService deliveryClaimService(
      JdbcTemplate jdbcTemplate,
      PlatformTransactionManager transactionManager,
      DeliveryLeaseProperties leaseProperties,
      DeliveryHttpProperties httpProperties) {
    httpProperties.validateAgainstLease(leaseProperties.duration());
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
          "vouchwire.delivery.worker.enabled=true requires a DeliveryExecutor bean"
              + " (set vouchwire.b0.secrets.encryption-key / B0_SECRET_ENCRYPTION_KEY or register one); "
              + "outbound transport is not configured.");
    }
    return new DeliveryWorkerCoordinator(claimService, executor, finaliser, reaper, properties);
  }

  @Configuration(proxyBeanMethods = false)
  @ConditionalOnExpression("!'${vouchwire.b0.secrets.encryption-key:}'.trim().isEmpty()")
  static class OutboundHttpConfiguration {

    @Bean
    SecretCipher deliverySecretCipher(
        @Value("${vouchwire.b0.secrets.encryption-key}") String encodedKey) {
      return new SecretCipher(encodedKey);
    }

    @Bean(destroyMethod = "close")
    @ConditionalOnMissingBean(DnsResolver.class)
    NettyBoundedDnsResolver nettyBoundedDnsResolver(
        IpAddressPolicy ipAddressPolicy, DeliveryHttpProperties httpProperties) {
      return new NettyBoundedDnsResolver(
          ipAddressPolicy, httpProperties.dnsTimeout(), httpProperties.maxConcurrentDnsQueries());
    }

    @Bean(destroyMethod = "close")
    @ConditionalOnMissingBean(DeliveryExecutor.class)
    OutboundHttpDeliveryExecutor outboundHttpDeliveryExecutor(
        JdbcTemplate jdbcTemplate,
        SecretCipher secretCipher,
        StandardWebhookSigner signer,
        DestinationUrlPolicy urlPolicy,
        DeliveryHttpProperties httpProperties,
        DeliveryWorkerProperties workerProperties,
        DnsResolver dnsResolver,
        ObjectProvider<SSLContext> customSslContext) {
      SSLContext sslContext = customSslContext.getIfAvailable();
      if (sslContext != null) {
        return new OutboundHttpDeliveryExecutor(
            jdbcTemplate,
            secretCipher,
            signer,
            urlPolicy,
            httpProperties,
            dnsResolver,
            sslContext,
            workerProperties.concurrency());
      }
      return new OutboundHttpDeliveryExecutor(
          jdbcTemplate,
          secretCipher,
          signer,
          urlPolicy,
          httpProperties,
          dnsResolver,
          workerProperties.concurrency());
    }
  }
}

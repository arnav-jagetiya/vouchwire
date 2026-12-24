package dev.vouchwire.worker.delivery;

import dev.vouchwire.core.network.DestinationUrlPolicy;
import dev.vouchwire.core.network.IpAddressPolicy;
import dev.vouchwire.core.security.EncryptionKeyRing;
import dev.vouchwire.core.security.SecretCipher;
import dev.vouchwire.core.security.StandardWebhookSigner;
import io.micrometer.core.instrument.MeterRegistry;
import io.netty.resolver.ResolvedAddressTypes;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ThreadLocalRandom;
import javax.net.ssl.SSLContext;
import org.apache.hc.client5.http.DnsResolver;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Condition;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.context.annotation.Conditional;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.type.AnnotatedTypeMetadata;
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
      DeliveryWorkerProperties properties,
      ObjectProvider<MeterRegistry> meterRegistryProvider) {
    DeliveryExecutor executor = executorProvider.getIfAvailable();
    if (Boolean.TRUE.equals(properties.enabled()) && executor == null) {
      throw new IllegalStateException(
          "vouchwire.delivery.worker.enabled=true requires a DeliveryExecutor bean"
              + " (set vouchwire.b0.secrets.encryption-key / B0_SECRET_ENCRYPTION_KEY or register one); "
              + "outbound transport is not configured.");
    }
    return new DeliveryWorkerCoordinator(
        claimService,
        executor,
        finaliser,
        reaper,
        properties,
        meterRegistryProvider.getIfAvailable());
  }

  @Configuration(proxyBeanMethods = false)
  @Conditional(HasEncryptionKeysCondition.class)
  @EnableConfigurationProperties(WorkerSecretKeyRingProperties.class)
  static class OutboundHttpConfiguration {

    private static final Logger log = LoggerFactory.getLogger(OutboundHttpConfiguration.class);

    @Bean
    EncryptionKeyRing deliveryEncryptionKeyRing(WorkerSecretKeyRingProperties properties) {
      return EncryptionKeyRing.fromConfig(
          properties.encryptionKey(),
          properties.keys(),
          properties.keysEncoded(),
          properties.activeKeyVersion());
    }

    @Bean
    SecretCipher deliverySecretCipher(EncryptionKeyRing keyRing) {
      return new SecretCipher(keyRing);
    }

    @Bean
    SmartInitializingSingleton workerSecretKeyRingValidator(
        EncryptionKeyRing keyRing,
        WorkerSecretKeyRingProperties properties,
        JdbcTemplate jdbcTemplate) {
      return () -> {
        List<Integer> activeVersions =
            jdbcTemplate.queryForList(
                "SELECT DISTINCT encryption_key_version FROM nexora.endpoint_secret WHERE retired_at IS NULL",
                Integer.class);
        List<Integer> retiredVersions =
            jdbcTemplate.queryForList(
                "SELECT DISTINCT encryption_key_version FROM nexora.endpoint_secret WHERE retired_at IS NOT NULL",
                Integer.class);
        boolean failRetired = Boolean.TRUE.equals(properties.failOnMissingRetiredKeys());
        List<Integer> missingRetired =
            keyRing.validateStoredVersions(activeVersions, retiredVersions, failRetired);
        if (!missingRetired.isEmpty()) {
          log.warn(
              "Retired endpoint_secret rows reference unloaded encryption_key_version(s)={};"
                  + " historical rows remain unreadable unless those keys stay configured.",
              missingRetired);
        }
      };
    }

    @Bean(destroyMethod = "close")
    @ConditionalOnMissingBean(DnsResolver.class)
    NettyBoundedDnsResolver nettyBoundedDnsResolver(
        IpAddressPolicy ipAddressPolicy, DeliveryHttpProperties httpProperties) {
      if (Boolean.TRUE.equals(httpProperties.requireExplicitDnsServers())
          || httpProperties.hasExplicitDnsServers()) {
        return new NettyBoundedDnsResolver(
            ipAddressPolicy,
            httpProperties.dnsTimeout(),
            httpProperties.maxConcurrentDnsQueries(),
            httpProperties.explicitDnsServerProvider(),
            ResolvedAddressTypes.IPV4_PREFERRED);
      }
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

  @ConfigurationProperties(prefix = "vouchwire.b0.secrets")
  record WorkerSecretKeyRingProperties(
      String encryptionKey,
      Map<Integer, String> keys,
      String keysEncoded,
      Integer activeKeyVersion,
      Boolean failOnMissingRetiredKeys) {}

  static final class HasEncryptionKeysCondition implements Condition {
    @Override
    public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
      String single =
          context.getEnvironment().getProperty("vouchwire.b0.secrets.encryption-key", "");
      if (!single.trim().isEmpty()) {
        return true;
      }
      String encoded =
          context.getEnvironment().getProperty("vouchwire.b0.secrets.keys-encoded", "");
      if (!encoded.trim().isEmpty()) {
        return true;
      }
      Map<?, ?> mapKeys =
          Binder.get(context.getEnvironment())
              .bind("vouchwire.b0.secrets.keys", Map.class)
              .orElse(null);
      return mapKeys != null && !mapKeys.isEmpty();
    }
  }
}

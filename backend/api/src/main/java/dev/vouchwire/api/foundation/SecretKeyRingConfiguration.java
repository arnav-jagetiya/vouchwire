package dev.vouchwire.api.foundation;

import dev.vouchwire.core.security.EncryptionKeyRing;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;

/** Configures the shared {@link EncryptionKeyRing} and enforces startup DB key compatibility. */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties({
  SecretKeyRingProperties.class,
  EndpointSecretReencryptionProperties.class
})
public class SecretKeyRingConfiguration {

  private static final Logger log = LoggerFactory.getLogger(SecretKeyRingConfiguration.class);

  @Bean
  EncryptionKeyRing encryptionKeyRing(SecretKeyRingProperties properties) {
    return EncryptionKeyRing.fromConfig(
        properties.encryptionKey(),
        properties.keys(),
        properties.keysEncoded(),
        properties.activeKeyVersion());
  }

  @Bean
  SmartInitializingSingleton endpointSecretKeyRingValidator(
      EncryptionKeyRing keyRing, SecretKeyRingProperties properties, JdbcTemplate jdbc) {
    return () -> {
      List<Integer> activeVersions =
          jdbc.queryForList(
              "SELECT DISTINCT encryption_key_version FROM nexora.endpoint_secret WHERE retired_at IS NULL",
              Integer.class);
      List<Integer> retiredVersions =
          jdbc.queryForList(
              "SELECT DISTINCT encryption_key_version FROM nexora.endpoint_secret WHERE retired_at IS NOT NULL",
              Integer.class);
      boolean failRetired = Boolean.TRUE.equals(properties.failOnMissingRetiredKeys());
      List<Integer> missingRetired =
          keyRing.validateStoredVersions(activeVersions, retiredVersions, failRetired);
      if (!missingRetired.isEmpty()) {
        log.warn(
            "Retired endpoint_secret rows reference unloaded encryption_key_version(s)={};"
                + " historical rows cannot be decrypted or re-encrypted unless those keys remain"
                + " configured.",
            missingRetired);
      }
    };
  }
}

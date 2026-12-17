package dev.vouchwire.api.foundation;

import org.springframework.boot.context.properties.ConfigurationProperties;

/** Operational controls for bounded, idempotent endpoint secret re-encryption. */
@ConfigurationProperties(prefix = "vouchwire.secrets.reencrypt")
public record EndpointSecretReencryptionProperties(
    Mode mode, Integer batchSize, Boolean includeRetired, Integer fromVersion) {

  public enum Mode {
    DISABLED,
    DRY_RUN,
    EXECUTE
  }

  public EndpointSecretReencryptionProperties {
    mode = mode == null ? Mode.DISABLED : mode;
    batchSize = batchSize == null ? 100 : batchSize;
    includeRetired = includeRetired == null ? Boolean.TRUE : includeRetired;
    if (batchSize < 1 || batchSize > 500) {
      throw new IllegalStateException(
          "vouchwire.secrets.reencrypt.batch-size must be between 1 and 500");
    }
    if (fromVersion != null && fromVersion < 1) {
      throw new IllegalStateException(
          "vouchwire.secrets.reencrypt.from-version must be >= 1 when specified");
    }
  }
}

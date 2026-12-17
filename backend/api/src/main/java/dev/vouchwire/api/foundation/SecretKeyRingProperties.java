package dev.vouchwire.api.foundation;

import java.util.Map;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** Multi-version AES-256-GCM key ring properties for endpoint signing secret storage. */
@ConfigurationProperties(prefix = "vouchwire.b0.secrets")
public record SecretKeyRingProperties(
    String encryptionKey,
    Map<Integer, String> keys,
    String keysEncoded,
    Integer activeKeyVersion,
    Boolean failOnMissingRetiredKeys) {}

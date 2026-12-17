package dev.vouchwire.core.security;

import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import javax.crypto.spec.SecretKeySpec;

/**
 * Immutable, versioned AES-256 key ring for endpoint signing secrets. Supports backward-compatible
 * single-key v1 configuration via {@code B0_SECRET_ENCRYPTION_KEY} alongside multi-version keys for
 * read-old / write-active rotation and clean key retirement.
 */
public final class EncryptionKeyRing {

  public static final int KEY_BYTES = 32;
  public static final int DEFAULT_KEY_VERSION = 1;

  private final int activeVersion;
  private final Map<Integer, SecretKeySpec> keys;

  private EncryptionKeyRing(int activeVersion, Map<Integer, SecretKeySpec> keys) {
    if (activeVersion < 1) {
      throw new IllegalStateException("Active secret encryption key version must be >= 1");
    }
    if (keys.isEmpty()) {
      throw new IllegalStateException(
          "At least one secret encryption key must be configured via "
              + "vouchwire.b0.secrets.encryption-key or vouchwire.b0.secrets.keys");
    }
    if (!keys.containsKey(activeVersion)) {
      throw new IllegalStateException(
          "Active secret encryption key version "
              + activeVersion
              + " is not present in configured encryption keys "
              + keys.keySet());
    }
    this.activeVersion = activeVersion;
    this.keys = Collections.unmodifiableMap(new LinkedHashMap<>(keys));
  }

  public static EncryptionKeyRing singleKey(String encodedKey) {
    byte[] raw = decodeKeyBytes(encodedKey, "vouchwire.b0.secrets.encryption-key");
    SecretKeySpec spec = new SecretKeySpec(raw, "AES");
    Arrays.fill(raw, (byte) 0);
    return new EncryptionKeyRing(DEFAULT_KEY_VERSION, Map.of(DEFAULT_KEY_VERSION, spec));
  }

  public static EncryptionKeyRing fromConfig(
      String legacySingleKey,
      Map<Integer, String> mapKeys,
      String encodedKeysList,
      Integer requestedActiveVersion) {
    int activeVersion =
        requestedActiveVersion == null ? DEFAULT_KEY_VERSION : requestedActiveVersion;
    Map<Integer, byte[]> decodedByVersion = new LinkedHashMap<>();

    if (encodedKeysList != null && !encodedKeysList.isBlank()) {
      for (String entry : encodedKeysList.split(",")) {
        String trimmed = entry.trim();
        if (trimmed.isEmpty()) {
          continue;
        }
        int sep = findVersionSeparator(trimmed);
        if (sep <= 0 || sep == trimmed.length() - 1) {
          throw new IllegalStateException(
              "vouchwire.b0.secrets.keys-encoded entries must use <version>=<base64> or <version>:<base64>");
        }
        int version = parseVersion(trimmed.substring(0, sep), "vouchwire.b0.secrets.keys-encoded");
        String b64 = trimmed.substring(sep + 1);
        mergeKey(decodedByVersion, version, decodeKeyBytes(b64, "key version " + version));
      }
    }

    if (mapKeys != null) {
      for (Map.Entry<Integer, String> entry : mapKeys.entrySet()) {
        Integer ver = entry.getKey();
        if (ver == null || ver < 1) {
          throw new IllegalStateException(
              "vouchwire.b0.secrets.keys versions must be positive integers (>= 1)");
        }
        String rawB64 = entry.getValue();
        if (rawB64 == null || rawB64.isBlank()) {
          throw new IllegalStateException(
              "vouchwire.b0.secrets.keys entry for version " + ver + " must not be blank");
        }
        mergeKey(decodedByVersion, ver, decodeKeyBytes(rawB64, "key version " + ver));
      }
    }

    if (legacySingleKey != null && !legacySingleKey.isBlank()) {
      byte[] legacyRaw = decodeKeyBytes(legacySingleKey, "vouchwire.b0.secrets.encryption-key");
      mergeKey(decodedByVersion, DEFAULT_KEY_VERSION, legacyRaw);
    }

    Map<Integer, SecretKeySpec> specs = new LinkedHashMap<>();
    for (Map.Entry<Integer, byte[]> entry : decodedByVersion.entrySet()) {
      byte[] raw = entry.getValue();
      specs.put(entry.getKey(), new SecretKeySpec(raw, "AES"));
      Arrays.fill(raw, (byte) 0);
    }
    return new EncryptionKeyRing(activeVersion, specs);
  }

  public int activeVersion() {
    return activeVersion;
  }

  public SecretKeySpec activeKey() {
    return keys.get(activeVersion);
  }

  public SecretKeySpec keyForVersion(int version) {
    SecretKeySpec key = keys.get(version);
    if (key == null) {
      throw new IllegalStateException("Unsupported secret key version " + version);
    }
    return key;
  }

  public boolean supportsVersion(int version) {
    return keys.containsKey(version);
  }

  public Set<Integer> configuredVersions() {
    return keys.keySet();
  }

  /**
   * Verifies that every encryption key version referenced by persisted rows is loaded according to
   * startup policy: missing active keys always fail fast; missing retired keys are returned for
   * structured warning unless {@code failOnMissingRetiredKeys} is {@code true}.
   */
  public List<Integer> validateStoredVersions(
      Collection<Integer> activeVersions,
      Collection<Integer> retiredVersions,
      boolean failOnMissingRetiredKeys) {
    TreeSet<Integer> missingActive = new TreeSet<>();
    if (activeVersions != null) {
      for (Integer version : activeVersions) {
        if (version == null || !supportsVersion(version)) {
          missingActive.add(version == null ? -1 : version);
        }
      }
    }
    if (!missingActive.isEmpty()) {
      throw new IllegalStateException(
          "Active endpoint_secret rows reference missing encryption key version(s): "
              + missingActive);
    }

    TreeSet<Integer> missingRetired = new TreeSet<>();
    if (retiredVersions != null) {
      for (Integer version : retiredVersions) {
        if (version == null || !supportsVersion(version)) {
          missingRetired.add(version == null ? -1 : version);
        }
      }
    }
    if (failOnMissingRetiredKeys && !missingRetired.isEmpty()) {
      throw new IllegalStateException(
          "Retired endpoint_secret rows reference missing encryption key version(s): "
              + missingRetired);
    }
    return List.copyOf(new ArrayList<>(missingRetired));
  }

  private static int findVersionSeparator(String entry) {
    int eq = entry.indexOf('=');
    int colon = entry.indexOf(':');
    if (eq < 0) {
      return colon;
    }
    if (colon < 0) {
      return eq;
    }
    return Math.min(eq, colon);
  }

  private static int parseVersion(String rawVersion, String source) {
    try {
      int version = Integer.parseInt(rawVersion.trim());
      if (version < 1) {
        throw new IllegalStateException(source + " version must be >= 1");
      }
      return version;
    } catch (NumberFormatException ex) {
      throw new IllegalStateException(source + " contains a non-numeric key version", ex);
    }
  }

  private static void mergeKey(Map<Integer, byte[]> target, int version, byte[] decoded) {
    Objects.requireNonNull(decoded, "decoded");
    byte[] existing = target.get(version);
    if (existing != null) {
      boolean same = MessageDigest.isEqual(existing, decoded);
      Arrays.fill(decoded, (byte) 0);
      if (!same) {
        throw new IllegalStateException(
            "Conflicting key material configured for encryption key version " + version);
      }
      return;
    }
    target.put(version, decoded);
  }

  private static byte[] decodeKeyBytes(String encodedKey, String label) {
    if (encodedKey == null || encodedKey.isBlank()) {
      throw new IllegalStateException(label + " must be configured with a base64 32-byte key");
    }
    byte[] raw;
    try {
      raw = Base64.getDecoder().decode(encodedKey.trim());
    } catch (IllegalArgumentException e) {
      throw new IllegalStateException(label + " is not valid base64", e);
    }
    if (raw.length != KEY_BYTES) {
      Arrays.fill(raw, (byte) 0);
      throw new IllegalStateException(label + " must decode to 32 bytes");
    }
    return raw;
  }
}

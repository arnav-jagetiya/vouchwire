package dev.vouchwire.core.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class EncryptionKeyRingTest {

  private static String key(int filler) {
    byte[] bytes = new byte[32];
    Arrays.fill(bytes, (byte) filler);
    return Base64.getEncoder().encodeToString(bytes);
  }

  @Test
  void readsLegacyV1AndWritesActiveV2WithoutAadChange() {
    SecretCipher legacyV1Writer = new SecretCipher(key(1));
    byte[] plain = "whsec_compatible_secret".getBytes(StandardCharsets.UTF_8);
    SecretCipher.Sealed legacyRecord = legacyV1Writer.seal(plain);
    assertThat(legacyRecord.keyVersion()).isEqualTo(1);

    EncryptionKeyRing ring = EncryptionKeyRing.fromConfig(key(1), Map.of(2, key(2)), null, 2);
    SecretCipher multiCipher = new SecretCipher(ring);

    assertThat(multiCipher.activeKeyVersion()).isEqualTo(2);
    assertThat(
            multiCipher.open(
                legacyRecord.nonce(), legacyRecord.ciphertext(), legacyRecord.keyVersion()))
        .isEqualTo(plain);

    SecretCipher.Sealed sealedV2 = multiCipher.seal(plain);
    assertThat(sealedV2.keyVersion()).isEqualTo(2);
    assertThat(multiCipher.open(sealedV2.nonce(), sealedV2.ciphertext(), 2)).isEqualTo(plain);
    assertThatThrownBy(() -> legacyV1Writer.open(sealedV2.nonce(), sealedV2.ciphertext(), 2))
        .isInstanceOf(IllegalStateException.class);
  }

  @Test
  void parsesEncodedCommaSeparatedKeysAndRejectsConflictsOrInvalidInputs() {
    EncryptionKeyRing ring =
        EncryptionKeyRing.fromConfig(null, null, "1=" + key(3) + ", 2:" + key(4), 2);
    assertThat(ring.configuredVersions()).containsExactly(1, 2);
    assertThat(ring.activeVersion()).isEqualTo(2);

    assertThatThrownBy(() -> EncryptionKeyRing.fromConfig(key(1), Map.of(1, key(2)), null, 1))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("Conflicting key material");

    assertThatThrownBy(() -> EncryptionKeyRing.fromConfig(key(1), Map.of(), null, 3))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("version 3 is not present");

    assertThatThrownBy(() -> EncryptionKeyRing.fromConfig(null, Map.of(), null, 1))
        .isInstanceOf(IllegalStateException.class);

    assertThatThrownBy(() -> EncryptionKeyRing.fromConfig(null, null, "0=" + key(1), 1))
        .isInstanceOf(IllegalStateException.class);
  }

  @Test
  void validatesStoredActiveVsRetiredVersionsPerPolicy() {
    EncryptionKeyRing ring = EncryptionKeyRing.fromConfig(null, Map.of(2, key(2)), null, 2);

    // Active secret still on v1 -> fail fast regardless of flag.
    assertThatThrownBy(() -> ring.validateStoredVersions(List.of(1, 2), List.of(), false))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("Active endpoint_secret");

    // Only retired secret on v1 -> returns warning list when non-strict, fails when strict.
    List<Integer> warnRetired = ring.validateStoredVersions(List.of(2), List.of(1), false);
    assertThat(warnRetired).containsExactly(1);

    assertThatThrownBy(() -> ring.validateStoredVersions(List.of(2), List.of(1), true))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("Retired endpoint_secret");
  }
}

package dev.vouchwire.api.foundation;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import org.junit.jupiter.api.Test;

class SecretCipherTest {

  private static String key(int filler) {
    byte[] bytes = new byte[32];
    Arrays.fill(bytes, (byte) filler);
    return Base64.getEncoder().encodeToString(bytes);
  }

  @Test
  void sealedSecretsRoundTrip() {
    SecretCipher cipher = new SecretCipher(key(7));
    byte[] plaintext = "whsec_plaintext-secret".getBytes(StandardCharsets.UTF_8);

    SecretCipher.Sealed sealed = cipher.seal(plaintext);

    assertArrayEquals(
        plaintext, cipher.open(sealed.nonce(), sealed.ciphertext(), sealed.keyVersion()));
    assertTrue(sealed.keyVersion() >= 1);
  }

  @Test
  void sealingTwiceUsesFreshNoncesAndCiphertexts() {
    SecretCipher cipher = new SecretCipher(key(7));
    byte[] plaintext = "same-input".getBytes(StandardCharsets.UTF_8);

    SecretCipher.Sealed a = cipher.seal(plaintext);
    SecretCipher.Sealed b = cipher.seal(plaintext);

    assertFalse(Arrays.equals(a.nonce(), b.nonce()));
    assertFalse(Arrays.equals(a.ciphertext(), b.ciphertext()));
  }

  @Test
  void ciphertextDoesNotContainThePlaintext() {
    SecretCipher cipher = new SecretCipher(key(7));
    byte[] plaintext = "super-secret".getBytes(StandardCharsets.UTF_8);

    SecretCipher.Sealed sealed = cipher.seal(plaintext);

    assertNotEquals(
        new String(plaintext, StandardCharsets.UTF_8),
        new String(sealed.ciphertext(), StandardCharsets.UTF_8));
  }

  @Test
  void aDifferentKeyCannotOpenTheSecret() {
    SecretCipher writer = new SecretCipher(key(7));
    SecretCipher reader = new SecretCipher(key(9));
    SecretCipher.Sealed sealed = writer.seal("whsec_rotate".getBytes(StandardCharsets.UTF_8));

    assertThrows(
        IllegalStateException.class,
        () -> reader.open(sealed.nonce(), sealed.ciphertext(), sealed.keyVersion()));
  }

  @Test
  void malformedOrBlankKeysAreRejectedFailFast() {
    String shortKey = Base64.getEncoder().encodeToString(new byte[16]);

    assertThrows(RuntimeException.class, () -> new SecretCipher(shortKey));
    assertThrows(IllegalStateException.class, () -> new SecretCipher(""));
    assertThrows(IllegalStateException.class, () -> new SecretCipher("   "));
  }
}

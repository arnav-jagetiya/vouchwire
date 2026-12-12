package dev.nexora.api.foundation;

import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Direct AES-256-GCM encryption for endpoint signing secrets (single versioned key). */
@Component
public class SecretCipher {
  public static final int CURRENT_KEY_VERSION = 1;

  private static final int KEY_BYTES = 32;
  private static final int NONCE_BYTES = 12;
  private static final int TAG_BITS = 128;

  private final SecureRandom random = new SecureRandom();
  private final SecretKeySpec key;

  public SecretCipher(@Value("${nexora.b0.secrets.encryption-key:}") String encodedKey) {
    this.key = new SecretKeySpec(decodeKey(encodedKey), "AES");
  }

  public record Sealed(byte[] nonce, byte[] ciphertext, int keyVersion) {}

  public Sealed seal(byte[] plaintext) {
    try {
      byte[] nonce = new byte[NONCE_BYTES];
      random.nextBytes(nonce);
      Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
      cipher.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, nonce));
      return new Sealed(nonce, cipher.doFinal(plaintext), CURRENT_KEY_VERSION);
    } catch (GeneralSecurityException e) {
      throw new IllegalStateException("Secret encryption failed", e);
    }
  }

  public byte[] open(byte[] nonce, byte[] ciphertext, int keyVersion) {
    if (keyVersion != CURRENT_KEY_VERSION) {
      throw new IllegalStateException("Unsupported secret key version " + keyVersion);
    }
    try {
      Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
      cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, nonce));
      return cipher.doFinal(ciphertext);
    } catch (GeneralSecurityException e) {
      throw new IllegalStateException("Secret decryption failed", e);
    }
  }

  private static byte[] decodeKey(String encodedKey) {
    if (encodedKey == null || encodedKey.isBlank()) {
      throw new IllegalStateException(
          "nexora.b0.secrets.encryption-key must be configured with a base64 32-byte key");
    }
    byte[] raw;
    try {
      raw = Base64.getDecoder().decode(encodedKey.trim());
    } catch (IllegalArgumentException e) {
      throw new IllegalStateException("nexora.b0.secrets.encryption-key is not valid base64", e);
    }
    if (raw.length != KEY_BYTES) {
      throw new IllegalStateException("nexora.b0.secrets.encryption-key must decode to 32 bytes");
    }
    return raw;
  }
}

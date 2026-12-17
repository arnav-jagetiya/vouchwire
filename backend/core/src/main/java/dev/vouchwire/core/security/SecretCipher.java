package dev.vouchwire.core.security;

import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Objects;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Direct AES-256-GCM encryption for endpoint signing secrets backed by an {@link
 * EncryptionKeyRing}. Preserves exact 12-byte nonce, 128-bit GCM tag, zero-AAD wire format across
 * key versions.
 */
public class SecretCipher {
  public static final int CURRENT_KEY_VERSION = EncryptionKeyRing.DEFAULT_KEY_VERSION;

  private static final int NONCE_BYTES = 12;
  private static final int TAG_BITS = 128;

  private final SecureRandom random = new SecureRandom();
  private final EncryptionKeyRing keyRing;

  public SecretCipher(String encodedKey) {
    this(EncryptionKeyRing.singleKey(encodedKey));
  }

  public SecretCipher(EncryptionKeyRing keyRing) {
    this.keyRing = Objects.requireNonNull(keyRing, "keyRing");
  }

  public record Sealed(byte[] nonce, byte[] ciphertext, int keyVersion) {}

  public int activeKeyVersion() {
    return keyRing.activeVersion();
  }

  public EncryptionKeyRing keyRing() {
    return keyRing;
  }

  public Sealed seal(byte[] plaintext) {
    try {
      byte[] nonce = new byte[NONCE_BYTES];
      random.nextBytes(nonce);
      Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
      cipher.init(Cipher.ENCRYPT_MODE, keyRing.activeKey(), new GCMParameterSpec(TAG_BITS, nonce));
      return new Sealed(nonce, cipher.doFinal(plaintext), keyRing.activeVersion());
    } catch (GeneralSecurityException e) {
      throw new IllegalStateException("Secret encryption failed", e);
    }
  }

  public byte[] open(byte[] nonce, byte[] ciphertext, int keyVersion) {
    SecretKeySpec key = keyRing.keyForVersion(keyVersion);
    try {
      Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
      cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, nonce));
      return cipher.doFinal(ciphertext);
    } catch (GeneralSecurityException e) {
      throw new IllegalStateException("Secret decryption failed", e);
    }
  }
}

package dev.vouchwire.api.foundation;

import dev.vouchwire.core.security.EncryptionKeyRing;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/** Spring-managed adapter delegating endpoint secret encryption to {@code vouchwire-core}. */
@Component
public class SecretCipher {
  public static final int CURRENT_KEY_VERSION =
      dev.vouchwire.core.security.SecretCipher.CURRENT_KEY_VERSION;

  private final dev.vouchwire.core.security.SecretCipher delegate;

  @Autowired
  public SecretCipher(EncryptionKeyRing keyRing) {
    this.delegate = new dev.vouchwire.core.security.SecretCipher(keyRing);
  }

  public SecretCipher(String encodedKey) {
    this.delegate = new dev.vouchwire.core.security.SecretCipher(encodedKey);
  }

  public record Sealed(byte[] nonce, byte[] ciphertext, int keyVersion) {}

  public int activeKeyVersion() {
    return delegate.activeKeyVersion();
  }

  public Sealed seal(byte[] plaintext) {
    dev.vouchwire.core.security.SecretCipher.Sealed sealed = delegate.seal(plaintext);
    return new Sealed(sealed.nonce(), sealed.ciphertext(), sealed.keyVersion());
  }

  public byte[] open(byte[] nonce, byte[] ciphertext, int keyVersion) {
    return delegate.open(nonce, ciphertext, keyVersion);
  }
}

package dev.nexora.api.foundation;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Spring-managed adapter delegating endpoint secret encryption to {@code nexora-core}. */
@Component
public class SecretCipher {
  public static final int CURRENT_KEY_VERSION =
      dev.nexora.core.security.SecretCipher.CURRENT_KEY_VERSION;

  private final dev.nexora.core.security.SecretCipher delegate;

  public SecretCipher(@Value("${nexora.b0.secrets.encryption-key:}") String encodedKey) {
    this.delegate = new dev.nexora.core.security.SecretCipher(encodedKey);
  }

  public record Sealed(byte[] nonce, byte[] ciphertext, int keyVersion) {}

  public Sealed seal(byte[] plaintext) {
    dev.nexora.core.security.SecretCipher.Sealed sealed = delegate.seal(plaintext);
    return new Sealed(sealed.nonce(), sealed.ciphertext(), sealed.keyVersion());
  }

  public byte[] open(byte[] nonce, byte[] ciphertext, int keyVersion) {
    return delegate.open(nonce, ciphertext, keyVersion);
  }
}

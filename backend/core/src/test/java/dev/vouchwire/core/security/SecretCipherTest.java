package dev.vouchwire.core.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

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
  void roundTripsAndRejectsWrongKeysOrBadEncoding() {
    SecretCipher writer = new SecretCipher(key(7));
    SecretCipher reader = new SecretCipher(key(9));
    byte[] plaintext = "whsec_secret-value".getBytes(StandardCharsets.UTF_8);

    SecretCipher.Sealed sealed = writer.seal(plaintext);
    assertThat(writer.open(sealed.nonce(), sealed.ciphertext(), sealed.keyVersion()))
        .isEqualTo(plaintext);
    assertThatThrownBy(() -> reader.open(sealed.nonce(), sealed.ciphertext(), sealed.keyVersion()))
        .isInstanceOf(IllegalStateException.class);
    assertThatThrownBy(() -> new SecretCipher("not-base64!"))
        .isInstanceOf(IllegalStateException.class);
    assertThatThrownBy(() -> new SecretCipher(Base64.getEncoder().encodeToString(new byte[16])))
        .isInstanceOf(IllegalStateException.class);
    assertThatThrownBy(() -> new SecretCipher("   ")).isInstanceOf(IllegalStateException.class);
  }
}

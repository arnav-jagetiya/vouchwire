package dev.vouchwire.core.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.jupiter.api.Test;

class StandardWebhookSignerTest {

  private final StandardWebhookSigner signer = new StandardWebhookSigner();

  @Test
  void signsMultipleActiveSecretsSpaceDelimitedInOrder() {
    byte[] s1 = signer.decodeSecret(signer.generateSecret());
    byte[] s2 = signer.decodeSecret(signer.generateSecret());
    byte[] payload = "{\"ok\":true}".getBytes(StandardCharsets.UTF_8);

    StandardWebhookSigner.Signature single1 = signer.sign(s1, payload, "msg_1", 1_700_000_000L);
    StandardWebhookSigner.Signature single2 = signer.sign(s2, payload, "msg_1", 1_700_000_000L);
    StandardWebhookSigner.Signature multi =
        signer.signAll(List.of(s1, s2), payload, "msg_1", 1_700_000_000L);

    assertThat(multi.headerValue()).isEqualTo(single1.headerValue() + " " + single2.headerValue());
  }

  @Test
  void rejectsEmptySecretList() {
    assertThatThrownBy(() -> signer.signAll(List.of(), new byte[] {1}, "msg_1", 1L))
        .isInstanceOf(IllegalArgumentException.class);
  }
}

package dev.vouchwire.api.foundation;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;

class StandardWebhookSignerTest {
  private final StandardWebhookSigner signer = new StandardWebhookSigner();

  @Test
  void signaturesMatchAnIndependentV1Vector() throws Exception {
    byte[] secret = "b0-test-secret-key-material-000".getBytes(StandardCharsets.UTF_8);
    byte[] payload = "{\"type\":\"invoice.paid\",\"n\":1}".getBytes(StandardCharsets.UTF_8);
    String webhookId = "msg_01HTESTVECTOR";
    long timestamp = 1_700_000_000L;

    Mac mac = Mac.getInstance("HmacSHA256");
    mac.init(new SecretKeySpec(secret, "HmacSHA256"));
    mac.update((webhookId + "." + timestamp + ".").getBytes(StandardCharsets.UTF_8));
    String expected =
        "v1," + Base64.getEncoder().withoutPadding().encodeToString(mac.doFinal(payload));

    StandardWebhookSigner.Signature signature = signer.sign(secret, payload, webhookId, timestamp);

    assertEquals(webhookId, signature.webhookId());
    assertEquals(timestamp, signature.timestampSeconds());
    assertEquals(expected, signature.headerValue());
  }

  @Test
  void generatedSecretsCarryTheWhsecPrefixAndThirtyTwoBytes() {
    String secret = signer.generateSecret();

    assertTrue(secret.startsWith("whsec_"), secret);
    assertEquals(32, signer.decodeSecret(secret).length);
    assertEquals(32, signer.decodeSecret(secret.substring("whsec_".length())).length);
  }

  @Test
  void defaultSignatureUsesAFreshMessageIdAndTheCurrentTime() {
    byte[] secret = signer.decodeSecret(signer.generateSecret());
    byte[] payload = "{}".getBytes(StandardCharsets.UTF_8);

    StandardWebhookSigner.Signature first = signer.sign(secret, payload);
    StandardWebhookSigner.Signature second = signer.sign(secret, payload);

    assertTrue(first.webhookId().startsWith("msg_"));
    assertNotEquals(first.webhookId(), second.webhookId());
    assertTrue(Math.abs(Instant.now().getEpochSecond() - first.timestampSeconds()) <= 5);
    assertTrue(first.headerValue().startsWith("v1,"));
  }

  @Test
  void differingPayloadsProduceDifferingHeaders() {
    byte[] secret = signer.decodeSecret(signer.generateSecret());

    StandardWebhookSigner.Signature a =
        signer.sign(secret, "{\"a\":1}".getBytes(StandardCharsets.UTF_8), "msg_x", 1L);
    StandardWebhookSigner.Signature b =
        signer.sign(secret, "{\"a\":2}".getBytes(StandardCharsets.UTF_8), "msg_x", 1L);

    assertNotEquals(a.headerValue(), b.headerValue());
  }
}

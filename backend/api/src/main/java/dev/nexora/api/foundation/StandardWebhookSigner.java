package dev.nexora.api.foundation;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.stereotype.Component;

/** Standard Webhooks v1 signing: HMAC-SHA256 over {@code id.timestamp.payload}. */
@Component
public class StandardWebhookSigner {
  private static final String HMAC_SHA256 = "HmacSHA256";
  private static final String SECRET_PREFIX = "whsec_";

  private final SecureRandom random = new SecureRandom();

  public String generateSecret() {
    byte[] bytes = new byte[32];
    random.nextBytes(bytes);
    return SECRET_PREFIX + Base64.getEncoder().withoutPadding().encodeToString(bytes);
  }

  public byte[] decodeSecret(String secret) {
    String body =
        secret.startsWith(SECRET_PREFIX) ? secret.substring(SECRET_PREFIX.length()) : secret;
    return Base64.getDecoder().decode(body);
  }

  public record Signature(String webhookId, long timestampSeconds, String headerValue) {}

  public Signature sign(byte[] secretBytes, byte[] payload) {
    return sign(secretBytes, payload, "msg_" + UUID.randomUUID(), Instant.now().getEpochSecond());
  }

  public Signature sign(
      byte[] secretBytes, byte[] payload, String webhookId, long timestampSeconds) {
    try {
      Mac mac = Mac.getInstance(HMAC_SHA256);
      mac.init(new SecretKeySpec(secretBytes, HMAC_SHA256));
      mac.update((webhookId + "." + timestampSeconds + ".").getBytes(StandardCharsets.UTF_8));
      byte[] digest = mac.doFinal(payload);
      String value = "v1," + Base64.getEncoder().withoutPadding().encodeToString(digest);
      return new Signature(webhookId, timestampSeconds, value);
    } catch (GeneralSecurityException e) {
      throw new IllegalStateException("Webhook signing failed", e);
    }
  }
}

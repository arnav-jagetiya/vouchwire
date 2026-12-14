package dev.vouchwire.core.security;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** Standard Webhooks v1 signing: HMAC-SHA256 over {@code id.timestamp.payload}. */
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
    return signAll(List.of(secretBytes), payload, webhookId, timestampSeconds);
  }

  /**
   * Produces a space-delimited Standard Webhooks v1 signature header across all active secrets for
   * secret rotation overlap.
   */
  public Signature signAll(
      List<byte[]> activeSecrets, byte[] payload, String webhookId, long timestampSeconds) {
    Objects.requireNonNull(activeSecrets, "activeSecrets");
    Objects.requireNonNull(payload, "payload");
    Objects.requireNonNull(webhookId, "webhookId");
    if (activeSecrets.isEmpty()) {
      throw new IllegalArgumentException("At least one active secret is required for signing");
    }
    byte[] signedPrefix =
        (webhookId + "." + timestampSeconds + ".").getBytes(StandardCharsets.UTF_8);
    List<String> signatures = new ArrayList<>(activeSecrets.size());
    for (byte[] secretBytes : activeSecrets) {
      if (secretBytes == null || secretBytes.length == 0) {
        throw new IllegalArgumentException("Signing secret bytes must not be empty");
      }
      try {
        Mac mac = Mac.getInstance(HMAC_SHA256);
        mac.init(new SecretKeySpec(secretBytes, HMAC_SHA256));
        mac.update(signedPrefix);
        byte[] digest = mac.doFinal(payload);
        signatures.add("v1," + Base64.getEncoder().withoutPadding().encodeToString(digest));
      } catch (GeneralSecurityException e) {
        throw new IllegalStateException("Webhook signing failed", e);
      }
    }
    return new Signature(webhookId, timestampSeconds, String.join(" ", signatures));
  }
}

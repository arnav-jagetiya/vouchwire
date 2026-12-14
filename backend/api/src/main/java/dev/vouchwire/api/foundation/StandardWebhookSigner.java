package dev.vouchwire.api.foundation;

import org.springframework.stereotype.Component;

/** Spring-managed adapter delegating Standard Webhooks signing to {@code vouchwire-core}. */
@Component
public class StandardWebhookSigner {

  private final dev.vouchwire.core.security.StandardWebhookSigner delegate =
      new dev.vouchwire.core.security.StandardWebhookSigner();

  public String generateSecret() {
    return delegate.generateSecret();
  }

  public byte[] decodeSecret(String secret) {
    return delegate.decodeSecret(secret);
  }

  public record Signature(String webhookId, long timestampSeconds, String headerValue) {}

  public Signature sign(byte[] secretBytes, byte[] payload) {
    dev.vouchwire.core.security.StandardWebhookSigner.Signature sig =
        delegate.sign(secretBytes, payload);
    return new Signature(sig.webhookId(), sig.timestampSeconds(), sig.headerValue());
  }

  public Signature sign(
      byte[] secretBytes, byte[] payload, String webhookId, long timestampSeconds) {
    dev.vouchwire.core.security.StandardWebhookSigner.Signature sig =
        delegate.sign(secretBytes, payload, webhookId, timestampSeconds);
    return new Signature(sig.webhookId(), sig.timestampSeconds(), sig.headerValue());
  }

  public Signature signAll(
      java.util.List<byte[]> activeSecrets,
      byte[] payload,
      String webhookId,
      long timestampSeconds) {
    dev.vouchwire.core.security.StandardWebhookSigner.Signature sig =
        delegate.signAll(activeSecrets, payload, webhookId, timestampSeconds);
    return new Signature(sig.webhookId(), sig.timestampSeconds(), sig.headerValue());
  }
}

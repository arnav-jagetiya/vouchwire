package dev.vouchwire.api.foundation;

import dev.vouchwire.api.foundation.EndpointSecretReencryptionProperties.Mode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.stereotype.Component;

/**
 * Optional CLI/job runner triggered only when {@code vouchwire.secrets.reencrypt.mode} is set to
 * {@code DRY_RUN} or {@code EXECUTE}. Disabled by default in normal API operation.
 */
@Component
@ConditionalOnExpression(
    "!'${vouchwire.secrets.reencrypt.mode:DISABLED}'.equalsIgnoreCase('DISABLED')")
public class EndpointSecretReencryptionRunner implements ApplicationRunner {
  private static final Logger log = LoggerFactory.getLogger(EndpointSecretReencryptionRunner.class);

  private final EndpointSecretReencryptionService service;
  private final EndpointSecretReencryptionProperties properties;

  public EndpointSecretReencryptionRunner(
      EndpointSecretReencryptionService service, EndpointSecretReencryptionProperties properties) {
    this.service = service;
    this.properties = properties;
  }

  @Override
  public void run(ApplicationArguments args) {
    if (properties.mode() == Mode.DISABLED) {
      return;
    }
    EndpointSecretReencryptionService.Report report = service.run(properties);
    log.info(
        "endpoint_secret.reencryption.completed mode={} activeKeyVersion={} scannedEndpoints={}"
            + " candidateSecrets={} reencryptedSecrets={}",
        report.mode(),
        report.activeKeyVersion(),
        report.scannedEndpoints(),
        report.candidateSecrets(),
        report.reencryptedSecrets());
  }
}

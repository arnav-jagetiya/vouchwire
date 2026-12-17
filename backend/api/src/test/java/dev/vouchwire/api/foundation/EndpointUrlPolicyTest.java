package dev.vouchwire.api.foundation;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.vouchwire.api.shared.api.ApiException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class EndpointUrlPolicyTest {
  private final EndpointUrlPolicy policy = new EndpointUrlPolicy();

  @Test
  void publicHttpsEndpointsAreAccepted() {
    assertEquals(
        "https://93.184.216.34/hooks/vouchwire",
        policy.validate("https://93.184.216.34/hooks/vouchwire"));
    assertEquals(
        "https://93.184.216.34:443/hooks/vouchwire",
        policy.validate("https://93.184.216.34:443/hooks/vouchwire"));
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "http://93.184.216.34/hooks",
        "https://user:pass@93.184.216.34/hooks",
        "https://93.184.216.34:8443/hooks",
        "https://93.184.216.34:22/hooks",
        "https://localhost/hooks",
        "https://127.0.0.1/hooks",
        "https://10.1.2.3/hooks",
        "https://100.64.1.1/hooks",
        "https://192.168.0.10/hooks",
        "https://169.254.169.254/latest/meta-data",
        "https://[fd00:ec2::254]/latest/meta-data",
        "https://[::ffff:93.184.216.34]/hooks",
        "https://[2000::1]/hooks",
        "https://2130706433/hooks",
        "https://metadata.google.internal/computeMetadata",
        "https://hooks.internal/hooks",
        "   "
      })
  void unsafeOrNonHttpsEndpointsAreRejected(String url) {
    ApiException error = assertThrows(ApiException.class, () -> policy.validate(url));

    assertEquals(400, error.status().value());
    assertTrue(error.code().startsWith("ENDPOINT_"), error.code());
  }
}

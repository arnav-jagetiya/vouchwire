package dev.vouchwire.core.network;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.net.InetAddress;
import java.net.UnknownHostException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class DestinationUrlPolicyTest {

  private final DestinationUrlPolicy policy = new DestinationUrlPolicy();

  @Test
  void permitsValidPublicUrlsAndExplicitPort443() {
    assertThat(
            policy.validateWithDns(
                "https://hooks.example.com:443/vouchwire",
                host ->
                    new InetAddress[] {
                      InetAddress.getByAddress(CidrBlock.parseIpLiteralBytes("93.184.216.34"))
                    }))
        .isEqualTo("https://hooks.example.com:443/vouchwire");

    assertThat(
            policy
                .validateDestinationSyntax("https://[2606:2800:220:1:248:1893:25c8:1946]/h")
                .normalizedUrl())
        .isEqualTo("https://[2606:2800:220:1:248:1893:25c8:1946]/h");
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "http://93.184.216.34/hook",
        "https://user:pass@93.184.216.34/hook",
        "https://93.184.216.34:8443/hook",
        "https://93.184.216.34:22/hook",
        "https://93.184.216.34/hook#frag",
        "https://localhost./hook",
        "https://postgres/hook",
        "https://svc.internal/hook",
        "https://2130706433/hook",
        "https://0x7f.0.0.1/hook",
        "https://0177.0.0.1/hook",
        "https://127.1/hook",
        "https://[::ffff:93.184.216.34]/hook",
        "https://[fd00:ec2::254]/hook",
        "https://93.184.216.34\\admin",
        ""
      })
  void rejectsHostileSyntaxObfuscationPortsAndBlockedIpLiterals(String url) {
    assertThatThrownBy(() -> policy.validateDestinationSyntax(url))
        .isInstanceOf(DestinationUrlPolicy.ViolationException.class);
  }

  @Test
  void rejectsMixedDnsResultAndMapsUnresolvedHost() {
    assertThatThrownBy(
            () ->
                policy.validateWithDns(
                    "https://rebind.example.com/hook",
                    host ->
                        new InetAddress[] {
                          InetAddress.getByAddress(CidrBlock.parseIpLiteralBytes("93.184.216.34")),
                          InetAddress.getByAddress(CidrBlock.parseIpLiteralBytes("::1"))
                        }))
        .isInstanceOf(DestinationUrlPolicy.ViolationException.class)
        .extracting(e -> ((DestinationUrlPolicy.ViolationException) e).code())
        .isEqualTo(DestinationUrlPolicy.ViolationCode.DESTINATION_BLOCKED);

    assertThatThrownBy(
            () ->
                policy.validateWithDns(
                    "https://missing.example.com/hook",
                    host -> {
                      throw new UnknownHostException(host);
                    }))
        .isInstanceOf(DestinationUrlPolicy.ViolationException.class)
        .extracting(e -> ((DestinationUrlPolicy.ViolationException) e).code())
        .isEqualTo(DestinationUrlPolicy.ViolationCode.HOST_UNRESOLVED);
  }
}

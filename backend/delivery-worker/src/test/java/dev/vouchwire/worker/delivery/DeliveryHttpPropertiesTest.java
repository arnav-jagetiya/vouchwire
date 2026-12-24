package dev.vouchwire.worker.delivery;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.netty.resolver.dns.DnsServerAddressStream;
import java.net.InetSocketAddress;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;

class DeliveryHttpPropertiesTest {

  @Test
  void requireExplicitDnsServersFailsClosedWhenBothListsEmpty() {
    IllegalStateException ex =
        assertThrows(
            IllegalStateException.class,
            () ->
                new DeliveryHttpProperties(
                    Duration.ofSeconds(2),
                    Duration.ofSeconds(5),
                    Duration.ofSeconds(10),
                    Duration.ofSeconds(20),
                    16,
                    List.of(),
                    List.of(),
                    true));
    assertTrue(ex.getMessage().contains("require-explicit-dns-servers"));
  }

  @Test
  void publicDnsServersRejectsPrivateOrNonGlobalAddresses() {
    assertThrows(
        IllegalArgumentException.class,
        () ->
            new DeliveryHttpProperties(
                Duration.ofSeconds(2),
                Duration.ofSeconds(5),
                Duration.ofSeconds(10),
                Duration.ofSeconds(20),
                16,
                List.of("10.0.0.53"),
                List.of(),
                true));
  }

  @Test
  void explicitDnsServerProviderIncludesPublicAndPrivateResolversOnPort53() {
    DeliveryHttpProperties props =
        new DeliveryHttpProperties(
            Duration.ofSeconds(2),
            Duration.ofSeconds(5),
            Duration.ofSeconds(10),
            Duration.ofSeconds(20),
            16,
            List.of("1.1.1.1", "9.9.9.9"),
            List.of("10.20.0.2"),
            true);

    var provider = props.explicitDnsServerProvider();
    assertNotNull(provider);
    DnsServerAddressStream stream = provider.nameServerAddressStream("example.com");
    assertEquals(3, stream.size());
    assertEquals(new InetSocketAddress("1.1.1.1", 53), stream.next());
    assertEquals(new InetSocketAddress("9.9.9.9", 53), stream.next());
    assertEquals(new InetSocketAddress("10.20.0.2", 53), stream.next());
  }

  @Test
  void fiveArgLegacyConstructorAllowsUnrestrictedLocalDefaults() {
    DeliveryHttpProperties props =
        new DeliveryHttpProperties(
            Duration.ofSeconds(2),
            Duration.ofSeconds(5),
            Duration.ofSeconds(10),
            Duration.ofSeconds(20),
            16);
    assertFalse(props.hasExplicitDnsServers());
    assertThrows(IllegalStateException.class, props::explicitDnsServerProvider);
  }
}

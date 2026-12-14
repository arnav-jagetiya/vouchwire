package dev.vouchwire.core.network;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.InetAddress;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class IpAddressPolicyTest {

  private final IpAddressPolicy policy = IpAddressPolicy.defaultPolicy();

  @ParameterizedTest
  @ValueSource(
      strings = {
        // IANA IPv4 RESERVED / unallocated
        "0.0.0.0",
        "0.0.0.1",
        "0.255.255.255",
        "10.0.0.0",
        "10.255.255.255",
        "127.0.0.1",
        "127.255.255.254",
        "224.0.0.1",
        "239.255.255.255",
        "240.0.0.1",
        "255.255.255.255",
        // IPv4 Special-Purpose & conservative non-webhook exclusions inside ALLOCATED/LEGACY /8
        "100.64.0.0",
        "100.127.255.255",
        "169.254.0.1",
        "169.254.169.254",
        "172.16.0.0",
        "172.31.255.255",
        "192.0.0.1",
        "192.0.0.8",
        "192.0.0.9",
        "192.0.0.10",
        "192.0.0.170",
        "192.0.2.1",
        "192.31.196.1",
        "192.52.193.1",
        "192.88.99.1",
        "192.168.0.1",
        "192.175.48.1",
        "198.18.0.1",
        "198.19.255.255",
        "198.51.100.1",
        "203.0.113.1"
      })
  void blockedIpv4AddressesAreRejected(String ip) throws Exception {
    InetAddress address = InetAddress.getByAddress(CidrBlock.parseIpLiteralBytes(ip));
    assertThat(policy.isEligibleDestination(address))
        .as("expected IPv4 %s to be blocked", ip)
        .isFalse();
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "1.0.0.1",
        "9.255.255.255",
        "11.0.0.0",
        "93.184.216.34",
        "100.63.255.255",
        "100.128.0.0",
        "126.255.255.255",
        "169.253.255.255",
        "169.255.0.0",
        "192.0.1.1",
        "192.0.3.0",
        "192.31.195.255",
        "192.31.197.0",
        "192.167.255.255",
        "192.169.0.0",
        "198.17.255.255",
        "198.20.0.0",
        "203.0.112.255",
        "203.0.114.0",
        "223.255.255.254"
      })
  void eligibleAllocatedIpv4BoundariesArePermitted(String ip) throws Exception {
    InetAddress address = InetAddress.getByAddress(CidrBlock.parseIpLiteralBytes(ip));
    assertThat(policy.isEligibleDestination(address))
        .as("expected allocated IPv4 %s to be permitted", ip)
        .isTrue();
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        // Outside 2000::/3
        "::",
        "::1",
        "1fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
        "64:ff9b::10.0.0.1",
        "64:ff9b:1::1",
        "100::1",
        "4000::1",
        "5f00::1",
        "fbff:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
        "fc00::1",
        "fd00:ec2::254",
        "fe00::1",
        "fe80::1",
        "ff02::1",
        // Unallocated/RESERVED or non-RIR inside 2000::/3
        "2000::1",
        "2001::1",
        "2001:1::1",
        "2001:1ff:ffff:ffff:ffff:ffff:ffff:ffff",
        "2001:2::1",
        "2001:20::1",
        "2001:db8::1",
        "2002:7f00:0001::1",
        "2003:4000::1",
        "2620:4f:8000::1",
        "2c10::1",
        "2cff:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
        "2d00::1",
        "3000::1",
        "3ffe::1",
        "3fff::1",
        "3fff:1000::1"
      })
  void blockedIpv6AddressesAreRejected(String ip) throws Exception {
    InetAddress address = InetAddress.getByAddress(CidrBlock.parseIpLiteralBytes(ip));
    assertThat(policy.isEligibleDestination(address))
        .as("expected IPv6 %s to be blocked", ip)
        .isFalse();
  }

  @ParameterizedTest
  @ValueSource(
      strings = {
        "2001:0200::1",
        "2001:4000::1",
        "2003::1",
        "2003:3fff:ffff:ffff:ffff:ffff:ffff:ffff",
        "2400::1",
        "2410::1",
        "2606:2800:220:1:248:1893:25c8:1946",
        "2620:4f:7fff:ffff:ffff:ffff:ffff:ffff",
        "2620:4f:8001::1",
        "2630::1",
        "2800::1",
        "2a00::1",
        "2a10::1",
        "2c00::1",
        "2c0f:ffff:ffff:ffff:ffff:ffff:ffff:ffff"
      })
  void eligibleRirAllocatedIpv6BoundariesArePermitted(String ip) throws Exception {
    InetAddress address = InetAddress.getByAddress(CidrBlock.parseIpLiteralBytes(ip));
    assertThat(policy.isEligibleDestination(address))
        .as("expected RIR-allocated IPv6 %s to be permitted", ip)
        .isTrue();
  }

  @Test
  void mixedPublicAndBlockedRrsetIsRejectedAsAWhole() throws Exception {
    InetAddress publicIp = InetAddress.getByAddress(CidrBlock.parseIpLiteralBytes("93.184.216.34"));
    InetAddress loopbackV6 = InetAddress.getByAddress(CidrBlock.parseIpLiteralBytes("::1"));

    assertThat(policy.evaluateAll(new InetAddress[] {publicIp, loopbackV6}).eligible()).isFalse();
  }
}

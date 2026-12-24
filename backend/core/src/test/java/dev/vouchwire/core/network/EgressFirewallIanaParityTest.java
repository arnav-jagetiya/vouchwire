package dev.vouchwire.core.network;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

class EgressFirewallIanaParityTest {

  private static final Pattern QUOTED_CIDR = Pattern.compile("\"([^\"]+)\"");

  @Test
  void firewallScriptMatchesBundledIanaNonGlobalAndConservativeExclusions() throws IOException {
    Path scriptPath = resolveRepoRoot().resolve("infra/firewall/vouchwire-egress.sh");
    assertTrue(Files.isRegularFile(scriptPath), "Expected firewall script at " + scriptPath);
    String script = Files.readString(scriptPath, StandardCharsets.UTF_8);

    Set<String> scriptIpv4 =
        extractSectionCidrs(
            script,
            "# --- BEGIN IANA & CONSERVATIVE PROHIBITED IPV4 CIDRS ---",
            "# --- END IANA & CONSERVATIVE PROHIBITED IPV4 CIDRS ---");
    Set<String> scriptIpv6 =
        extractSectionCidrs(
            script,
            "# --- BEGIN IANA & CONSERVATIVE PROHIBITED IPV6 CIDRS ---",
            "# --- END IANA & CONSERVATIVE PROHIBITED IPV6 CIDRS ---");

    Set<String> expectedIpv4 = expectedProhibitedIpv4();
    Set<String> expectedIpv6 = expectedProhibitedIpv6();

    assertEquals(expectedIpv4, scriptIpv4, "IPv4 prohibited CIDR set must match IANA + exclusions");
    assertEquals(expectedIpv6, scriptIpv6, "IPv6 prohibited CIDR set must match IANA + exclusions");

    // Explicitly verify globally reachable anycast blocks without conservative exclusion are NOT
    // blocked by the firewall's static IANA list.
    assertFalse(scriptIpv4.contains("192.0.0.9/32"));
    assertFalse(scriptIpv4.contains("192.0.0.10/32"));
    assertFalse(scriptIpv6.contains("2001:1::1/128"));
    assertFalse(scriptIpv6.contains("2001:20::/28"));

    // Verify no generic outbound ESTABLISHED,RELATED bypass exists in EGRESS chain.
    assertFalse(
        script.contains("\"$EGRESS_CHAIN\" -m conntrack --ctstate ESTABLISHED,RELATED"),
        "Egress chain must not contain generic ESTABLISHED,RELATED bypass");
  }

  private static Set<String> expectedProhibitedIpv4() throws IOException {
    Set<String> cidrs = new LinkedHashSet<>();
    for (IanaCsvParser.SpecialPurposeEntry entry :
        parseSpecial(IpAddressPolicy.IPV4_SPECIAL_RESOURCE, true, "iana-ipv4-special-registry")) {
      if (!Boolean.TRUE.equals(entry.globallyReachable())) {
        entry.cidrs().forEach(c -> cidrs.add(c.canonical()));
      }
    }
    IpAddressPolicy.conservativeIpv4ExclusionCidrs().forEach(c -> cidrs.add(c.canonical()));
    cidrs.add("224.0.0.0/4");
    return cidrs;
  }

  private static Set<String> expectedProhibitedIpv6() throws IOException {
    Set<String> cidrs = new LinkedHashSet<>();
    for (IanaCsvParser.SpecialPurposeEntry entry :
        parseSpecial(IpAddressPolicy.IPV6_SPECIAL_RESOURCE, false, "iana-ipv6-special-registry")) {
      if (!Boolean.TRUE.equals(entry.globallyReachable())) {
        entry.cidrs().forEach(c -> cidrs.add(c.canonical()));
      }
    }
    IpAddressPolicy.conservativeIpv6ExclusionCidrs().forEach(c -> cidrs.add(c.canonical()));
    cidrs.add("fd00:ec2::254/128");
    cidrs.add("ff00::/8");
    return cidrs;
  }

  private static List<IanaCsvParser.SpecialPurposeEntry> parseSpecial(
      String resource, boolean expectIpv4, String registryName) throws IOException {
    try (var stream =
            Objects.requireNonNull(
                EgressFirewallIanaParityTest.class.getClassLoader().getResourceAsStream(resource),
                "Missing classpath resource: " + resource);
        var reader = new InputStreamReader(stream, StandardCharsets.UTF_8)) {
      return IanaCsvParser.parseSpecialPurpose(reader, expectIpv4, registryName);
    }
  }

  private static Set<String> extractSectionCidrs(
      String script, String startMarker, String endMarker) {
    int start = script.indexOf(startMarker);
    int end = script.indexOf(endMarker);
    assertTrue(start >= 0 && end > start, "Missing markers: " + startMarker);
    String section = script.substring(start, end);
    Set<String> cidrs = new LinkedHashSet<>();
    Matcher matcher = QUOTED_CIDR.matcher(section);
    while (matcher.find()) {
      cidrs.add(CidrBlock.parse(matcher.group(1)).canonical());
    }
    return cidrs;
  }

  private static Path resolveRepoRoot() {
    Path current = Path.of("").toAbsolutePath().normalize();
    while (current != null) {
      if (Files.isRegularFile(current.resolve("infra/firewall/vouchwire-egress.sh"))) {
        return current;
      }
      current = current.getParent();
    }
    throw new IllegalStateException(
        "Could not locate repository root from " + Path.of("").toAbsolutePath());
  }
}

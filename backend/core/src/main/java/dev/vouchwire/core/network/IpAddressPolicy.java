package dev.vouchwire.core.network;

import dev.vouchwire.core.network.IanaCsvParser.AllocationEntry;
import dev.vouchwire.core.network.IanaCsvParser.SpecialPurposeEntry;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.Reader;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;

/**
 * Authoritative two-stage destination IP eligibility policy derived from static IANA CSV snapshots.
 *
 * <p>Stage 1 requires positive allocation evidence (IPv4 {@code ALLOCATED}/{@code LEGACY} {@code
 * /8}; IPv6 {@code ALLOCATED} RIR prefix). Stage 2 denies all non-globally-reachable
 * special-purpose blocks plus documented conservative infrastructure/anycast sink exclusions.
 * Unrecognized, unallocated, or reserved space is denied by default.
 */
public final class IpAddressPolicy {

  public static final String IPV4_SPACE_RESOURCE = "iana/ipv4-address-space.csv";
  public static final String IPV4_SPECIAL_RESOURCE = "iana/iana-ipv4-special-registry-1.csv";
  public static final String IPV6_SPACE_RESOURCE = "iana/ipv6-unicast-address-assignments.csv";
  public static final String IPV6_SPECIAL_RESOURCE = "iana/iana-ipv6-special-registry-1.csv";

  /**
   * Documented conservative exclusions for IANA special-purpose blocks marked {@code Globally
   * Reachable = True} (or transition/protocol relays) that must never serve as webhook targets.
   */
  private static final List<ConservativeBlock> CONSERVATIVE_IPV4_EXCLUSIONS =
      List.of(
          new ConservativeBlock(
              CidrBlock.parse("192.0.0.0/24"),
              "IETF Protocol Assignments parent block (RFC 6890), conservatively blocking sub-allocations (PCP 192.0.0.9, TURN 192.0.0.10, NAT64 192.0.0.170-171)"),
          new ConservativeBlock(
              CidrBlock.parse("192.31.196.0/24"),
              "AS112-v4 reverse DNS sinkhole anycast (RFC 7535)"),
          new ConservativeBlock(
              CidrBlock.parse("192.52.193.0/24"), "AMT multicast relay anycast (RFC 7450)"),
          new ConservativeBlock(
              CidrBlock.parse("192.175.48.0/24"),
              "Direct Delegation AS112 DNS sinkhole (RFC 7534)"));

  private static final List<ConservativeBlock> CONSERVATIVE_IPV6_EXCLUSIONS =
      List.of(
          new ConservativeBlock(
              CidrBlock.parse("2001::/23"),
              "IANA-assigned non-RIR IETF protocol space (RFC 2928), conservatively blocking Teredo, Benchmarking, ORCHIDv2, PCP/TURN/AMT/AS112-v6/DETs"),
          new ConservativeBlock(
              CidrBlock.parse("2002::/16"),
              "IANA-assigned non-RIR 6to4 IPv4-embedded transition space (RFC 3056)"),
          new ConservativeBlock(
              CidrBlock.parse("2620:4f:8000::/48"),
              "Direct Delegation AS112-v6 reverse DNS sinkhole (RFC 7534)"),
          new ConservativeBlock(
              CidrBlock.parse("64:ff9b::/96"),
              "NAT64 well-known IPv4 translation prefix (RFC 6052)"),
          new ConservativeBlock(
              CidrBlock.parse("3fff::/20"), "IPv6 Documentation prefix (RFC 9637)"));

  private static final IpAddressPolicy DEFAULT_INSTANCE = loadFromClasspath();

  private final List<AllocationEntry> ipv4Allocations;
  private final List<AllocationEntry> ipv6Allocations;
  private final List<ExclusionRule> ipv4Exclusions;
  private final List<ExclusionRule> ipv6Exclusions;

  private IpAddressPolicy(
      List<AllocationEntry> ipv4Allocations,
      List<AllocationEntry> ipv6Allocations,
      List<ExclusionRule> ipv4Exclusions,
      List<ExclusionRule> ipv6Exclusions) {
    this.ipv4Allocations = ipv4Allocations;
    this.ipv6Allocations = ipv6Allocations;
    this.ipv4Exclusions = ipv4Exclusions;
    this.ipv6Exclusions = ipv6Exclusions;
  }

  public record Decision(boolean eligible, String reasonCode, String provenance) {}

  private record ConservativeBlock(CidrBlock cidr, String rationale) {}

  private record ExclusionRule(CidrBlock cidr, String provenance) {}

  public static IpAddressPolicy defaultPolicy() {
    return DEFAULT_INSTANCE;
  }

  static List<CidrBlock> conservativeIpv4ExclusionCidrs() {
    return CONSERVATIVE_IPV4_EXCLUSIONS.stream().map(ConservativeBlock::cidr).toList();
  }

  static List<CidrBlock> conservativeIpv6ExclusionCidrs() {
    return CONSERVATIVE_IPV6_EXCLUSIONS.stream().map(ConservativeBlock::cidr).toList();
  }

  public static IpAddressPolicy loadFromClasspath() {
    ClassLoader loader = IpAddressPolicy.class.getClassLoader();
    try (Reader v4Alloc = openResource(loader, IPV4_SPACE_RESOURCE);
        Reader v4Special = openResource(loader, IPV4_SPECIAL_RESOURCE);
        Reader v6Alloc = openResource(loader, IPV6_SPACE_RESOURCE);
        Reader v6Special = openResource(loader, IPV6_SPECIAL_RESOURCE)) {
      return load(v4Alloc, v4Special, v6Alloc, v6Special);
    } catch (Exception ex) {
      if (ex instanceof IllegalStateException ise) {
        throw ise;
      }
      throw new IllegalStateException("Failed loading IANA registry snapshots", ex);
    }
  }

  public static IpAddressPolicy load(
      Reader ipv4AllocReader,
      Reader ipv4SpecialReader,
      Reader ipv6AllocReader,
      Reader ipv6SpecialReader) {
    List<AllocationEntry> v4Alloc =
        sortAllocations(IanaCsvParser.parseIpv4Allocations(ipv4AllocReader));
    List<AllocationEntry> v6Alloc =
        sortAllocations(IanaCsvParser.parseIpv6Allocations(ipv6AllocReader));
    List<SpecialPurposeEntry> v4Special =
        IanaCsvParser.parseSpecialPurpose(ipv4SpecialReader, true, IPV4_SPECIAL_RESOURCE);
    List<SpecialPurposeEntry> v6Special =
        IanaCsvParser.parseSpecialPurpose(ipv6SpecialReader, false, IPV6_SPECIAL_RESOURCE);

    List<ExclusionRule> v4Excl = buildExclusions(v4Special, CONSERVATIVE_IPV4_EXCLUSIONS);
    List<ExclusionRule> v6Excl = buildExclusions(v6Special, CONSERVATIVE_IPV6_EXCLUSIONS);
    return new IpAddressPolicy(v4Alloc, v6Alloc, v4Excl, v6Excl);
  }

  public Decision evaluate(InetAddress address) {
    Objects.requireNonNull(address, "address");
    byte[] bytes = address.getAddress();
    if (address instanceof Inet4Address && bytes.length == 4) {
      return evaluateAddress(bytes, ipv4Allocations, ipv4Exclusions);
    }
    if (address instanceof Inet6Address && bytes.length == 16) {
      return evaluateAddress(bytes, ipv6Allocations, ipv6Exclusions);
    }
    return new Decision(false, "UNSUPPORTED_ADDRESS_FAMILY", "Unsupported InetAddress type");
  }

  public Decision evaluateAll(InetAddress[] addresses) {
    if (addresses == null || addresses.length == 0) {
      return new Decision(false, "NO_ADDRESSES_RESOLVED", "No IP addresses provided");
    }
    Decision first = null;
    for (InetAddress address : addresses) {
      Decision decision = evaluate(address);
      if (!decision.eligible()) {
        return decision;
      }
      if (first == null) {
        first = decision;
      }
    }
    return first;
  }

  public boolean isEligibleDestination(InetAddress address) {
    return evaluate(address).eligible();
  }

  private static Decision evaluateAddress(
      byte[] bytes, List<AllocationEntry> allocations, List<ExclusionRule> exclusions) {
    // Stage 1: Longest-prefix positive IANA allocation check (default deny).
    AllocationEntry matchedAllocation = null;
    for (AllocationEntry entry : allocations) {
      if (entry.cidr().matches(bytes)) {
        matchedAllocation = entry;
        break;
      }
    }
    if (matchedAllocation == null || !matchedAllocation.eligibleRirOrIpv4()) {
      String provenance =
          matchedAllocation == null
              ? "Not covered by any eligible allocated IANA prefix"
              : "Non-eligible IANA entry "
                  + matchedAllocation.cidr().canonical()
                  + " ("
                  + matchedAllocation.designation()
                  + " / "
                  + matchedAllocation.status()
                  + ")";
      return new Decision(false, "UNALLOCATED_OR_NON_RIR", provenance);
    }

    // Stage 2: Special-purpose and conservative non-webhook infrastructure exclusions.
    for (ExclusionRule exclusion : exclusions) {
      if (exclusion.cidr().matches(bytes)) {
        return new Decision(false, "SPECIAL_PURPOSE_OR_RESERVED", exclusion.provenance());
      }
    }

    return new Decision(
        true,
        "ELIGIBLE_PUBLIC_ALLOCATION",
        matchedAllocation.cidr().canonical()
            + " ("
            + matchedAllocation.designation()
            + " / "
            + matchedAllocation.status()
            + ")");
  }

  private static List<AllocationEntry> sortAllocations(List<AllocationEntry> entries) {
    return entries.stream()
        .sorted(
            Comparator.comparingInt((AllocationEntry e) -> e.cidr().prefixLength())
                .reversed()
                .thenComparing(e -> e.cidr().canonical()))
        .toList();
  }

  private static List<ExclusionRule> buildExclusions(
      List<SpecialPurposeEntry> registryEntries, List<ConservativeBlock> conservativeBlocks) {
    List<ExclusionRule> rules = new ArrayList<>();
    for (SpecialPurposeEntry entry : registryEntries) {
      if (!Boolean.TRUE.equals(entry.globallyReachable()) || entry.terminated()) {
        String provenance = entry.name() + " " + entry.rfc();
        for (CidrBlock cidr : entry.cidrs()) {
          rules.add(new ExclusionRule(cidr, provenance));
        }
      }
    }
    for (ConservativeBlock block : conservativeBlocks) {
      rules.add(new ExclusionRule(block.cidr(), block.rationale()));
    }
    return rules.stream()
        .sorted(
            Comparator.comparingInt((ExclusionRule r) -> r.cidr().prefixLength())
                .reversed()
                .thenComparing(r -> r.cidr().canonical()))
        .toList();
  }

  private static Reader openResource(ClassLoader loader, String path) {
    InputStream stream = loader.getResourceAsStream(path);
    if (stream == null) {
      throw new IllegalStateException("Missing IANA registry classpath resource: " + path);
    }
    return new InputStreamReader(stream, StandardCharsets.UTF_8);
  }
}

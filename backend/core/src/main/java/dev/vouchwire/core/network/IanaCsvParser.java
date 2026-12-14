package dev.vouchwire.core.network;

import java.io.IOException;
import java.io.Reader;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Strict RFC-4180 CSV parser and schema validator for IANA allocation and special-purpose address
 * registries. Rejects missing headers, malformed rows, unrecognized statuses/booleans, and empty
 * tables at startup/initialization rather than degrading silently.
 */
public final class IanaCsvParser {

  private static final List<String> IPV4_ALLOCATION_HEADER =
      List.of("Prefix", "Designation", "Date", "WHOIS", "RDAP", "Status [1]", "Note");
  private static final List<String> IPV6_ALLOCATION_HEADER =
      List.of("Prefix", "Designation", "Date", "WHOIS", "RDAP", "Status", "Note");
  private static final List<String> SPECIAL_PURPOSE_HEADER =
      List.of(
          "Address Block",
          "Name",
          "RFC",
          "Allocation Date",
          "Termination Date",
          "Source",
          "Destination",
          "Forwardable",
          "Globally Reachable",
          "Reserved-by-Protocol");

  private static final Set<String> KNOWN_IPV4_STATUSES = Set.of("ALLOCATED", "LEGACY", "RESERVED");
  private static final Set<String> KNOWN_IPV6_STATUSES = Set.of("ALLOCATED", "RESERVED");
  private static final Set<String> ELIGIBLE_RIR_DESIGNATIONS =
      Set.of("APNIC", "ARIN", "LACNIC", "RIPE NCC", "AFRINIC");
  private static final Set<String> KNOWN_NON_RIR_DESIGNATIONS =
      Set.of("IANA", "6to4", "Documentation");

  private static final Pattern TRAILING_FOOTNOTE = Pattern.compile("\\s*\\[\\d+]$");

  private IanaCsvParser() {}

  public record AllocationEntry(
      CidrBlock cidr, String designation, String status, boolean eligibleRirOrIpv4) {}

  public record SpecialPurposeEntry(
      List<CidrBlock> cidrs,
      String name,
      String rfc,
      Boolean globallyReachable,
      boolean terminated) {}

  public static List<AllocationEntry> parseIpv4Allocations(Reader reader) {
    List<List<String>> rows = readStrictCsv(reader, IPV4_ALLOCATION_HEADER, "ipv4-address-space");
    List<AllocationEntry> entries = new ArrayList<>(rows.size() - 1);
    for (int i = 1; i < rows.size(); i++) {
      List<String> row = rows.get(i);
      CidrBlock cidr = CidrBlock.parse(row.get(0));
      if (!cidr.isIpv4() || cidr.prefixLength() != 8) {
        throw new IllegalStateException("Expected IPv4 /8 allocation prefix, got: " + row.get(0));
      }
      String designation = row.get(1).trim();
      String status = row.get(5).trim();
      if (!KNOWN_IPV4_STATUSES.contains(status)) {
        throw new IllegalStateException("Unrecognized IANA IPv4 status: '" + status + "'");
      }
      if (designation.isEmpty()) {
        throw new IllegalStateException("Empty designation for IPv4 prefix: " + row.get(0));
      }
      boolean eligible = "ALLOCATED".equals(status) || "LEGACY".equals(status);
      entries.add(new AllocationEntry(cidr, designation, status, eligible));
    }
    if (entries.size() != 256) {
      throw new IllegalStateException(
          "Expected 256 /8 IPv4 blocks in IANA snapshot, found " + entries.size());
    }
    return List.copyOf(entries);
  }

  public static List<AllocationEntry> parseIpv6Allocations(Reader reader) {
    List<List<String>> rows =
        readStrictCsv(reader, IPV6_ALLOCATION_HEADER, "ipv6-unicast-address-assignments");
    List<AllocationEntry> entries = new ArrayList<>(rows.size() - 1);
    for (int i = 1; i < rows.size(); i++) {
      List<String> row = rows.get(i);
      CidrBlock cidr = CidrBlock.parse(row.get(0));
      if (cidr.isIpv4()) {
        throw new IllegalStateException("Expected IPv6 prefix, got IPv4: " + row.get(0));
      }
      String designation = row.get(1).trim();
      String status = row.get(5).trim();
      if (!KNOWN_IPV6_STATUSES.contains(status)) {
        throw new IllegalStateException("Unrecognized IANA IPv6 status: '" + status + "'");
      }
      boolean rir = ELIGIBLE_RIR_DESIGNATIONS.contains(designation);
      if (!rir && !KNOWN_NON_RIR_DESIGNATIONS.contains(designation)) {
        throw new IllegalStateException(
            "Unrecognized IANA IPv6 designation: '" + designation + "' for " + row.get(0));
      }
      boolean eligible = "ALLOCATED".equals(status) && rir;
      entries.add(new AllocationEntry(cidr, designation, status, eligible));
    }
    if (entries.isEmpty()) {
      throw new IllegalStateException("No IPv6 allocation rows found");
    }
    return List.copyOf(entries);
  }

  public static List<SpecialPurposeEntry> parseSpecialPurpose(
      Reader reader, boolean expectIpv4, String registryName) {
    List<List<String>> rows = readStrictCsv(reader, SPECIAL_PURPOSE_HEADER, registryName);
    List<SpecialPurposeEntry> entries = new ArrayList<>(rows.size() - 1);
    for (int i = 1; i < rows.size(); i++) {
      List<String> row = rows.get(i);
      String rawBlocks = stripFootnote(row.get(0));
      if (rawBlocks.isEmpty()) {
        throw new IllegalStateException("Empty Address Block in " + registryName + " row " + i);
      }
      String[] parts = rawBlocks.split(",");
      List<CidrBlock> cidrs = new ArrayList<>(parts.length);
      for (String part : parts) {
        CidrBlock block = CidrBlock.parse(stripFootnote(part));
        if (block.isIpv4() != expectIpv4) {
          throw new IllegalStateException(
              "Address family mismatch in " + registryName + ": " + part);
        }
        cidrs.add(block);
      }
      String name = row.get(1).trim();
      String rfc = row.get(2).trim();
      String termination = row.get(4).trim();
      boolean terminated = !termination.isEmpty() && !"N/A".equalsIgnoreCase(termination);
      Boolean globallyReachable =
          parseGloballyReachable(row.get(8), terminated, registryName, rawBlocks);
      entries.add(
          new SpecialPurposeEntry(List.copyOf(cidrs), name, rfc, globallyReachable, terminated));
    }
    if (entries.isEmpty()) {
      throw new IllegalStateException("No entries found in " + registryName);
    }
    return List.copyOf(entries);
  }

  private static Boolean parseGloballyReachable(
      String raw, boolean terminated, String registryName, String block) {
    String clean = stripFootnote(raw);
    if (clean.isEmpty()) {
      if (terminated) {
        return Boolean.FALSE;
      }
      throw new IllegalStateException(
          "Missing Globally Reachable attribute for active block " + block + " in " + registryName);
    }
    if ("True".equalsIgnoreCase(clean)) {
      return Boolean.TRUE;
    }
    if ("False".equalsIgnoreCase(clean)) {
      return Boolean.FALSE;
    }
    if ("N/A".equalsIgnoreCase(clean)) {
      return null;
    }
    throw new IllegalStateException(
        "Unrecognized Globally Reachable value '" + raw + "' for " + block + " in " + registryName);
  }

  private static String stripFootnote(String value) {
    String trimmed = value == null ? "" : value.trim();
    return TRAILING_FOOTNOTE.matcher(trimmed).replaceAll("").trim();
  }

  static List<List<String>> readStrictCsv(
      Reader reader, List<String> expectedHeader, String registryName) {
    Objects.requireNonNull(reader, "reader");
    List<List<String>> rows = new ArrayList<>();
    try {
      StringBuilder field = new StringBuilder();
      List<String> currentRow = new ArrayList<>();
      boolean inQuotes = false;
      boolean afterClosingQuote = false;
      boolean anyData = false;
      int ch;
      while ((ch = reader.read()) != -1) {
        anyData = true;
        char c = (char) ch;
        if (inQuotes) {
          if (c == '"') {
            int next = reader.read();
            if (next == '"') {
              field.append('"');
            } else {
              inQuotes = false;
              afterClosingQuote = true;
              if (next != -1) {
                handlePostChar((char) next, field, currentRow, rows);
                if (next == ',' || next == '\n' || next == '\r') {
                  afterClosingQuote = false;
                }
              }
            }
          } else {
            field.append(c);
          }
          continue;
        }
        if (afterClosingQuote) {
          if (c != ',' && c != '\n' && c != '\r') {
            throw new IllegalStateException(
                "Malformed CSV trailing data after closing quote in " + registryName);
          }
          afterClosingQuote = false;
        }
        if (c == '"' && field.isEmpty()) {
          inQuotes = true;
        } else if (c == ',') {
          currentRow.add(field.toString());
          field.setLength(0);
        } else if (c == '\r') {
          // Wait for optional \n; handle CR-only transparently on next step.
          int next = reader.read();
          finishRow(field, currentRow, rows);
          if (next != -1 && next != '\n') {
            if (next == '"') {
              inQuotes = true;
            } else if (next == ',') {
              currentRow.add("");
            } else {
              field.append((char) next);
            }
          }
        } else if (c == '\n') {
          finishRow(field, currentRow, rows);
        } else {
          field.append(c);
        }
      }
      if (inQuotes) {
        throw new IllegalStateException("Unterminated quoted CSV field in " + registryName);
      }
      if (!anyData) {
        throw new IllegalStateException("Empty CSV resource for " + registryName);
      }
      if (!field.isEmpty() || !currentRow.isEmpty()) {
        finishRow(field, currentRow, rows);
      }
    } catch (IOException ex) {
      throw new IllegalStateException("Failed reading CSV resource " + registryName, ex);
    }

    if (rows.size() < 2) {
      throw new IllegalStateException("Missing data rows in CSV resource " + registryName);
    }
    List<String> header = rows.get(0);
    if (!header.isEmpty() && header.get(0).startsWith("\uFEFF")) {
      header.set(0, header.get(0).substring(1));
    }
    if (!expectedHeader.equals(header)) {
      throw new IllegalStateException(
          "Unexpected CSV header for "
              + registryName
              + ": expected "
              + expectedHeader
              + " but was "
              + header);
    }
    int width = expectedHeader.size();
    for (int i = 1; i < rows.size(); i++) {
      if (rows.get(i).size() != width) {
        throw new IllegalStateException(
            "Malformed column count in "
                + registryName
                + " row "
                + (i + 1)
                + ": expected "
                + width
                + " but was "
                + rows.get(i).size());
      }
    }
    return rows;
  }

  private static void handlePostChar(
      char next, StringBuilder field, List<String> currentRow, List<List<String>> rows) {
    if (next == ',') {
      currentRow.add(field.toString());
      field.setLength(0);
    } else if (next == '\n') {
      finishRow(field, currentRow, rows);
    } else if (next != '\r') {
      throw new IllegalStateException("Malformed CSV character after quote: " + next);
    }
  }

  private static void finishRow(
      StringBuilder field, List<String> currentRow, List<List<String>> rows) {
    currentRow.add(field.toString());
    field.setLength(0);
    rows.add(new ArrayList<>(currentRow));
    currentRow.clear();
  }
}

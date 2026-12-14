package dev.vouchwire.core.network;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.StringReader;
import java.util.List;
import org.junit.jupiter.api.Test;

class IanaCsvParserTest {

  @Test
  void parsesValidSpecialPurposeWithQuotesCommasAndFootnotes() {
    String csv =
        """
        Address Block,Name,RFC,Allocation Date,Termination Date,Source,Destination,Forwardable,Globally Reachable,Reserved-by-Protocol
        192.0.0.0/24 [2],"IETF, Assignments","[RFC 6890]",2010-01,N/A,False,False,False,False [1],False
        "192.0.0.170/32, 192.0.0.171/32",NAT64 Discovery,[RFC 8880],2013-02,N/A,False,False,False,False,True
        192.88.99.0/24,Deprecated 6to4,[RFC 7526],2001-06,2015-03,,,,,
        """;
    List<IanaCsvParser.SpecialPurposeEntry> entries =
        IanaCsvParser.parseSpecialPurpose(new StringReader(csv), true, "test-v4");

    assertThat(entries).hasSize(3);
    assertThat(entries.get(0).cidrs().get(0).canonical()).isEqualTo("192.0.0.0/24");
    assertThat(entries.get(0).globallyReachable()).isFalse();
    assertThat(entries.get(1).cidrs()).hasSize(2);
    assertThat(entries.get(2).terminated()).isTrue();
    assertThat(entries.get(2).globallyReachable()).isFalse();
  }

  @Test
  void rejectsMissingOrWrongHeadersEmptyCsvAndMalformedRows() {
    assertThatThrownBy(
            () ->
                IanaCsvParser.parseIpv4Allocations(new StringReader("Prefix,WrongHeader\n001/8,a")))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("header");

    assertThatThrownBy(() -> IanaCsvParser.parseIpv4Allocations(new StringReader("")))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("Empty");

    assertThatThrownBy(
            () ->
                IanaCsvParser.parseIpv6Allocations(
                    new StringReader(
                        "Prefix,Designation,Date,WHOIS,RDAP,Status,Note\n\"unterminated")))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("Unterminated");
  }

  @Test
  void rejectsUnknownStatusesDesignationsAndBadBooleans() {
    String unknownV6Status =
        """
        Prefix,Designation,Date,WHOIS,RDAP,Status,Note
        2400::/12,APNIC,2006-10-03,,,AVAILABLE,
        """;
    assertThatThrownBy(() -> IanaCsvParser.parseIpv6Allocations(new StringReader(unknownV6Status)))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("Unrecognized IANA IPv6 status");

    String unknownDesignation =
        """
        Prefix,Designation,Date,WHOIS,RDAP,Status,Note
        2400::/12,UNKNOWN_ORG,2006-10-03,,,ALLOCATED,
        """;
    assertThatThrownBy(
            () -> IanaCsvParser.parseIpv6Allocations(new StringReader(unknownDesignation)))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("designation");

    String badBoolean =
        """
        Address Block,Name,RFC,Allocation Date,Termination Date,Source,Destination,Forwardable,Globally Reachable,Reserved-by-Protocol
        192.0.2.0/24,Doc,[RFC 5737],2010-01,N/A,False,False,False,MAYBE,False
        """;
    assertThatThrownBy(
            () ->
                IanaCsvParser.parseSpecialPurpose(
                    new StringReader(badBoolean), true, "test-special"))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("Globally Reachable");
  }
}

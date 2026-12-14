package dev.vouchwire.core.network;

import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Arrays;
import java.util.Objects;
import java.util.regex.Pattern;

/** Immutable IPv4 or IPv6 CIDR prefix matcher parsed strictly from IP literals without DNS I/O. */
public final class CidrBlock {

  private static final Pattern IPV4_DOTTED = Pattern.compile("^\\d{1,3}(\\.\\d{1,3}){3}$");
  private static final Pattern IPV4_SLASH8 = Pattern.compile("^\\d{3}/8$");
  private static final Pattern IPV6_LITERAL = Pattern.compile("^[0-9a-fA-F:.]+(%.*)?$");

  private final String canonical;
  private final byte[] networkBytes;
  private final int prefixLength;

  private CidrBlock(String canonical, byte[] networkBytes, int prefixLength) {
    this.canonical = canonical;
    this.networkBytes = networkBytes;
    this.prefixLength = prefixLength;
  }

  public static CidrBlock parse(String rawCidr) {
    Objects.requireNonNull(rawCidr, "rawCidr");
    String trimmed = rawCidr.trim();
    if (IPV4_SLASH8.matcher(trimmed).matches()) {
      int firstOctet = Integer.parseInt(trimmed.substring(0, 3));
      if (firstOctet < 0 || firstOctet > 255) {
        throw new IllegalArgumentException("Invalid IPv4 /8 prefix: " + trimmed);
      }
      byte[] bytes = new byte[] {(byte) firstOctet, 0, 0, 0};
      return new CidrBlock(firstOctet + ".0.0.0/8", bytes, 8);
    }

    int slash = trimmed.indexOf('/');
    if (slash <= 0 || slash == trimmed.length() - 1) {
      throw new IllegalArgumentException("CIDR must contain <ip>/<prefix>: " + trimmed);
    }
    String ipText = trimmed.substring(0, slash);
    int prefixLen;
    try {
      prefixLen = Integer.parseInt(trimmed.substring(slash + 1));
    } catch (NumberFormatException ex) {
      throw new IllegalArgumentException("Invalid CIDR prefix length: " + trimmed, ex);
    }

    byte[] rawBytes = parseIpLiteralBytes(ipText);
    int maxBits = rawBytes.length * 8;
    if (prefixLen < 0 || prefixLen > maxBits) {
      throw new IllegalArgumentException(
          "CIDR prefix length out of range 0.." + maxBits + ": " + trimmed);
    }
    byte[] masked = mask(rawBytes, prefixLen);
    return new CidrBlock(trimmed, masked, prefixLen);
  }

  public static byte[] parseIpLiteralBytes(String ipText) {
    if (ipText == null || ipText.isEmpty()) {
      throw new IllegalArgumentException("Empty IP literal");
    }
    String candidate = ipText;
    if (candidate.startsWith("[") && candidate.endsWith("]") && candidate.length() > 2) {
      candidate = candidate.substring(1, candidate.length() - 1);
    }
    boolean ipv4 = IPV4_DOTTED.matcher(candidate).matches();
    boolean ipv6 = candidate.indexOf(':') >= 0 && IPV6_LITERAL.matcher(candidate).matches();
    if (!ipv4 && !ipv6) {
      throw new IllegalArgumentException("Not a canonical IPv4 or IPv6 literal: " + ipText);
    }
    if (ipv4) {
      String[] parts = candidate.split("\\.", -1);
      byte[] out = new byte[4];
      for (int i = 0; i < 4; i++) {
        if (parts[i].length() > 1 && parts[i].startsWith("0")) {
          throw new IllegalArgumentException("Leading zero in IPv4 octet: " + ipText);
        }
        int octet = Integer.parseInt(parts[i]);
        if (octet < 0 || octet > 255) {
          throw new IllegalArgumentException("IPv4 octet out of range: " + ipText);
        }
        out[i] = (byte) octet;
      }
      return out;
    }
    int zone = candidate.indexOf('%');
    String bare = zone >= 0 ? candidate.substring(0, zone) : candidate;
    try {
      InetAddress parsed = InetAddress.getByName(bare);
      if (parsed instanceof Inet6Address) {
        return parsed.getAddress();
      }
      if (parsed instanceof Inet4Address) {
        byte[] v4 = parsed.getAddress();
        return new byte[] {
          0, 0, 0, 0, 0, 0, 0, 0, 0, 0, (byte) 0xFF, (byte) 0xFF, v4[0], v4[1], v4[2], v4[3]
        };
      }
    } catch (UnknownHostException ex) {
      throw new IllegalArgumentException("Invalid IPv6 literal: " + ipText, ex);
    }
    throw new IllegalArgumentException("Unsupported IP literal: " + ipText);
  }

  public boolean matches(byte[] addressBytes) {
    if (addressBytes.length != networkBytes.length) {
      return false;
    }
    int fullBytes = prefixLength / 8;
    for (int i = 0; i < fullBytes; i++) {
      if (addressBytes[i] != networkBytes[i]) {
        return false;
      }
    }
    int remainingBits = prefixLength % 8;
    if (remainingBits == 0) {
      return true;
    }
    int bitMask = 0xFF << (8 - remainingBits);
    return (addressBytes[fullBytes] & bitMask) == (networkBytes[fullBytes] & bitMask);
  }

  public boolean isIpv4() {
    return networkBytes.length == 4;
  }

  public int prefixLength() {
    return prefixLength;
  }

  public String canonical() {
    return canonical;
  }

  private static byte[] mask(byte[] bytes, int prefixLen) {
    byte[] copy = Arrays.copyOf(bytes, bytes.length);
    int fullBytes = prefixLen / 8;
    int remainingBits = prefixLen % 8;
    if (fullBytes < copy.length) {
      int bitMask = remainingBits == 0 ? 0 : (0xFF << (8 - remainingBits)) & 0xFF;
      copy[fullBytes] = (byte) (copy[fullBytes] & bitMask);
      for (int i = fullBytes + 1; i < copy.length; i++) {
        copy[i] = 0;
      }
    }
    return copy;
  }
}

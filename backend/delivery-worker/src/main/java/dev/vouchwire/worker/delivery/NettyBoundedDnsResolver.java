package dev.vouchwire.worker.delivery;

import dev.vouchwire.core.network.BoundedNettyDnsResolver;
import dev.vouchwire.core.network.IpAddressPolicy;
import io.netty.resolver.ResolvedAddressTypes;
import io.netty.resolver.dns.DnsServerAddressStreamProvider;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.time.Duration;
import org.apache.hc.client5.http.DnsResolver;

/**
 * Apache HttpClient {@link DnsResolver} adapter delegating to {@link BoundedNettyDnsResolver} so
 * API and delivery worker share one bounded NIO DNS implementation.
 */
public final class NettyBoundedDnsResolver implements DnsResolver, AutoCloseable {

  public static final class DestinationBlockedException extends UnknownHostException {
    public DestinationBlockedException(String message) {
      super(message);
    }
  }

  public static final class DnsTimeoutException extends UnknownHostException {
    public DnsTimeoutException(String message) {
      super(message);
    }
  }

  public static final class DnsCapacityExceededException extends UnknownHostException {
    public DnsCapacityExceededException(String message) {
      super(message);
    }
  }

  public static final class DnsInterruptedException extends UnknownHostException {
    public DnsInterruptedException(String message, InterruptedException cause) {
      super(message);
      initCause(cause);
    }
  }

  private final BoundedNettyDnsResolver delegate;

  public NettyBoundedDnsResolver(
      IpAddressPolicy ipPolicy, Duration queryTimeout, int maxInFlightQueries) {
    this.delegate = new BoundedNettyDnsResolver(ipPolicy, queryTimeout, maxInFlightQueries);
  }

  public NettyBoundedDnsResolver(
      IpAddressPolicy ipPolicy,
      Duration queryTimeout,
      int maxInFlightQueries,
      DnsServerAddressStreamProvider serverProvider,
      ResolvedAddressTypes addressTypes) {
    this.delegate =
        new BoundedNettyDnsResolver(
            ipPolicy, queryTimeout, maxInFlightQueries, serverProvider, addressTypes);
  }

  @Override
  public InetAddress[] resolve(String host) throws UnknownHostException {
    try {
      return delegate.resolve(host);
    } catch (BoundedNettyDnsResolver.DestinationBlockedException ex) {
      DestinationBlockedException mapped = new DestinationBlockedException(ex.getMessage());
      mapped.initCause(ex);
      throw mapped;
    } catch (BoundedNettyDnsResolver.DnsTimeoutException ex) {
      DnsTimeoutException mapped = new DnsTimeoutException(ex.getMessage());
      mapped.initCause(ex);
      throw mapped;
    } catch (BoundedNettyDnsResolver.DnsCapacityExceededException ex) {
      DnsCapacityExceededException mapped = new DnsCapacityExceededException(ex.getMessage());
      mapped.initCause(ex);
      throw mapped;
    } catch (BoundedNettyDnsResolver.DnsInterruptedException ex) {
      InterruptedException cause =
          ex.getCause() instanceof InterruptedException ie ? ie : new InterruptedException();
      throw new DnsInterruptedException(ex.getMessage(), cause);
    }
  }

  @Override
  public String resolveCanonicalHostname(String host) throws UnknownHostException {
    return host;
  }

  @Override
  public void close() {
    delegate.close();
  }
}

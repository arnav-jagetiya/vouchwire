package dev.nexora.worker.delivery;

import dev.nexora.core.network.IpAddressPolicy;
import io.netty.channel.nio.NioEventLoopGroup;
import io.netty.channel.socket.nio.NioDatagramChannel;
import io.netty.channel.socket.nio.NioSocketChannel;
import io.netty.resolver.ResolvedAddressTypes;
import io.netty.resolver.dns.DnsNameResolver;
import io.netty.resolver.dns.DnsNameResolverBuilder;
import io.netty.resolver.dns.DnsNameResolverTimeoutException;
import io.netty.resolver.dns.DnsServerAddressStreamProvider;
import io.netty.resolver.dns.DnsServerAddressStreamProviders;
import io.netty.resolver.dns.NoopDnsCache;
import io.netty.resolver.dns.NoopDnsCnameCache;
import io.netty.util.concurrent.Future;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.time.Duration;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.apache.hc.client5.http.DnsResolver;

/**
 * Genuinely bounded, cancellable asynchronous DNS resolver built on Netty NIO selectors.
 *
 * <p>Uses UDP queries with NIO TCP fallback and {@code completeOncePreferredResolved(false)} so
 * both IPv4 ({@code A}) and IPv6 ({@code AAAA}) responses are inspected before validation. Every
 * returned address must satisfy {@link IpAddressPolicy}; any blocked record rejects the entire
 * RRset before socket connection.
 */
public final class NettyBoundedDnsResolver implements DnsResolver, AutoCloseable {

  private static final int MAX_RETURNED_ADDRESSES = 2;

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

  private final IpAddressPolicy ipPolicy;
  private final Duration queryTimeout;
  private final Semaphore inFlightQueries;
  private final NioEventLoopGroup eventLoopGroup;
  private final DnsNameResolver resolver;
  private final AtomicBoolean closed = new AtomicBoolean(false);

  public NettyBoundedDnsResolver(
      IpAddressPolicy ipPolicy, Duration queryTimeout, int maxInFlightQueries) {
    this(
        ipPolicy,
        queryTimeout,
        maxInFlightQueries,
        DnsServerAddressStreamProviders.platformDefault(),
        ResolvedAddressTypes.IPV4_PREFERRED);
  }

  public NettyBoundedDnsResolver(
      IpAddressPolicy ipPolicy,
      Duration queryTimeout,
      int maxInFlightQueries,
      DnsServerAddressStreamProvider serverProvider,
      ResolvedAddressTypes addressTypes) {
    this.ipPolicy = Objects.requireNonNull(ipPolicy, "ipPolicy");
    this.queryTimeout = Objects.requireNonNull(queryTimeout, "queryTimeout");
    if (queryTimeout.isZero() || queryTimeout.isNegative()) {
      throw new IllegalArgumentException("queryTimeout must be positive");
    }
    if (maxInFlightQueries < 1) {
      throw new IllegalArgumentException("maxInFlightQueries must be at least 1");
    }
    Objects.requireNonNull(serverProvider, "serverProvider");
    Objects.requireNonNull(addressTypes, "addressTypes");
    this.inFlightQueries = new Semaphore(maxInFlightQueries);
    AtomicInteger threadSeq = new AtomicInteger(0);
    this.eventLoopGroup =
        new NioEventLoopGroup(
            2,
            task -> {
              Thread thread =
                  new Thread(task, "nexora-delivery-dns-" + threadSeq.incrementAndGet());
              thread.setDaemon(true);
              return thread;
            });
    this.resolver =
        new DnsNameResolverBuilder(eventLoopGroup.next())
            .channelType(NioDatagramChannel.class)
            .socketChannelFactory(NioSocketChannel::new, true)
            .queryTimeoutMillis(queryTimeout.toMillis())
            .resolveCache(NoopDnsCache.INSTANCE)
            .cnameCache(NoopDnsCnameCache.INSTANCE)
            .negativeTtl(0)
            .ndots(1)
            .searchDomains(List.of())
            .maxQueriesPerResolve(16)
            .resolvedAddressTypes(addressTypes)
            .completeOncePreferredResolved(false)
            .nameServerProvider(serverProvider)
            .build();
  }

  @Override
  public InetAddress[] resolve(String host) throws UnknownHostException {
    if (closed.get()) {
      throw new UnknownHostException("DNS resolver is closed");
    }
    if (Thread.currentThread().isInterrupted()) {
      throw new DnsInterruptedException(
          "DNS resolution interrupted before start", new InterruptedException());
    }
    if (!inFlightQueries.tryAcquire()) {
      throw new DnsCapacityExceededException("Concurrent DNS query capacity exhausted");
    }
    Future<List<InetAddress>> future = null;
    try {
      future = resolver.resolveAll(host);
      List<InetAddress> resolved = awaitFuture(future, host);
      if (resolved == null || resolved.isEmpty()) {
        throw new UnknownHostException("No addresses returned for " + host);
      }
      InetAddress[] all = resolved.toArray(InetAddress[]::new);
      IpAddressPolicy.Decision decision = ipPolicy.evaluateAll(all);
      if (!decision.eligible()) {
        throw new DestinationBlockedException(
            "Destination IP rejected by eligibility policy: " + decision.reasonCode());
      }
      int limit = Math.min(all.length, MAX_RETURNED_ADDRESSES);
      if (limit == all.length) {
        return all;
      }
      InetAddress[] capped = new InetAddress[limit];
      System.arraycopy(all, 0, capped, 0, limit);
      return capped;
    } finally {
      if (future != null && !future.isDone()) {
        future.cancel(true);
      }
      inFlightQueries.release();
    }
  }

  private List<InetAddress> awaitFuture(Future<List<InetAddress>> future, String host)
      throws UnknownHostException {
    CountDownLatch done = new CountDownLatch(1);
    future.addListener(ignored -> done.countDown());
    long timeoutNanos = queryTimeout.toNanos() + TimeUnit.MILLISECONDS.toNanos(150);
    boolean finished;
    try {
      finished = done.await(timeoutNanos, TimeUnit.NANOSECONDS);
    } catch (InterruptedException interrupted) {
      future.cancel(true);
      Thread.currentThread().interrupt();
      throw new DnsInterruptedException("DNS resolution interrupted", interrupted);
    }
    if (!finished) {
      future.cancel(true);
      throw new DnsTimeoutException("DNS query exceeded timeout for " + host);
    }
    if (!future.isSuccess()) {
      Throwable cause = future.cause();
      if (isTimeoutCause(cause)) {
        throw new DnsTimeoutException("DNS query timed out for " + host);
      }
      if (cause instanceof UnknownHostException uhe) {
        throw uhe;
      }
      UnknownHostException error =
          new UnknownHostException("DNS resolution failed for " + host + ": " + cause.getMessage());
      error.initCause(cause);
      throw error;
    }
    return future.getNow();
  }

  @Override
  public String resolveCanonicalHostname(String host) throws UnknownHostException {
    return host;
  }

  @Override
  public void close() {
    if (closed.compareAndSet(false, true)) {
      resolver.close();
      eventLoopGroup.shutdownGracefully(0, 2, TimeUnit.SECONDS).syncUninterruptibly();
    }
  }

  private static boolean isTimeoutCause(Throwable error) {
    for (Throwable current = error; current != null; current = current.getCause()) {
      if (current instanceof DnsNameResolverTimeoutException
          || current instanceof java.net.SocketTimeoutException
          || current instanceof java.util.concurrent.TimeoutException) {
        return true;
      }
    }
    return false;
  }
}

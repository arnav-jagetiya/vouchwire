package dev.vouchwire.worker.delivery;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.vouchwire.core.network.CidrBlock;
import dev.vouchwire.core.network.IpAddressPolicy;
import dev.vouchwire.worker.delivery.NettyBoundedDnsResolver.DestinationBlockedException;
import dev.vouchwire.worker.delivery.NettyBoundedDnsResolver.DnsCapacityExceededException;
import dev.vouchwire.worker.delivery.NettyBoundedDnsResolver.DnsInterruptedException;
import dev.vouchwire.worker.delivery.NettyBoundedDnsResolver.DnsTimeoutException;
import io.netty.resolver.ResolvedAddressTypes;
import io.netty.resolver.dns.DnsServerAddresses;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

/**
 * Verifies bounded Netty async DNS resolution across query timeouts, dual-stack evaluation, UDP/TCP
 * cancellation, capacity saturation, recovery, and leak-free shutdown.
 */
class NettyBoundedDnsResolverTest {

  private static final byte[] PUBLIC_V4 = CidrBlock.parseIpLiteralBytes("93.184.216.34");
  private static final byte[] LOOPBACK_V6 = CidrBlock.parseIpLiteralBytes("::1");

  @Test
  void queryTimeoutFailsFastAgainstSilentServer() throws Exception {
    try (TestDnsServer dns = TestDnsServer.start((qType, qName) -> DnsAction.drop());
        NettyBoundedDnsResolver resolver = newResolver(dns.address(), Duration.ofMillis(250), 4)) {
      long started = System.nanoTime();
      assertThatThrownBy(() -> resolver.resolve("timeout.example.com"))
          .isInstanceOf(DnsTimeoutException.class);
      long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
      assertThat(elapsedMs).isLessThan(1_500L);
    }
  }

  @Test
  void cancellationWhileAAndAaaaPendingAbortsPromptly() throws Exception {
    CountDownLatch twoQueriesArrived = new CountDownLatch(2);
    try (TestDnsServer dns =
            TestDnsServer.start(
                (qType, qName) -> {
                  twoQueriesArrived.countDown();
                  return DnsAction.drop();
                });
        NettyBoundedDnsResolver resolver = newResolver(dns.address(), Duration.ofSeconds(5), 4)) {
      CountDownLatch finished = new CountDownLatch(1);
      AtomicBoolean interruptedCaught = new AtomicBoolean(false);
      Thread caller =
          new Thread(
              () -> {
                try {
                  resolver.resolve("pending.example.com");
                } catch (DnsInterruptedException ex) {
                  interruptedCaught.set(true);
                } catch (Exception ignored) {
                  // Expected cancellation.
                } finally {
                  finished.countDown();
                }
              });
      caller.start();
      assertThat(twoQueriesArrived.await(2, TimeUnit.SECONDS)).isTrue();
      caller.interrupt();
      assertThat(finished.await(1, TimeUnit.SECONDS)).isTrue();
      assertThat(interruptedCaught.get()).isTrue();
    }
  }

  @Test
  void cancellationDuringTcpDnsFallbackClosesFallbackPromptly() throws Exception {
    CountDownLatch tcpAccepted = new CountDownLatch(1);
    try (TestDnsServer dns =
            TestDnsServer.start(
                (qType, qName) -> DnsAction.truncatedUdpOnly(), () -> tcpAccepted.countDown());
        NettyBoundedDnsResolver resolver = newResolver(dns.address(), Duration.ofSeconds(5), 4)) {
      CountDownLatch finished = new CountDownLatch(1);
      AtomicBoolean interruptedCaught = new AtomicBoolean(false);
      Thread caller =
          new Thread(
              () -> {
                try {
                  resolver.resolve("tcpfallback.example.com");
                } catch (DnsInterruptedException ex) {
                  interruptedCaught.set(true);
                } catch (Exception ignored) {
                  // Expected cancellation.
                } finally {
                  finished.countDown();
                }
              });
      caller.start();
      assertThat(tcpAccepted.await(2, TimeUnit.SECONDS)).isTrue();
      caller.interrupt();
      assertThat(finished.await(1, TimeUnit.SECONDS)).isTrue();
      assertThat(interruptedCaught.get()).isTrue();
    }
  }

  @Test
  void repeatedStalledRequestsDoNotExhaustThreadsOrPreventRecovery() throws Exception {
    AtomicBoolean silentMode = new AtomicBoolean(true);
    try (TestDnsServer dns =
            TestDnsServer.start(
                (qType, qName) ->
                    silentMode.get()
                        ? DnsAction.drop()
                        : DnsAction.reply(qType == 1 ? PUBLIC_V4 : null));
        NettyBoundedDnsResolver resolver = newResolver(dns.address(), Duration.ofMillis(200), 8)) {
      ExecutorService callers = Executors.newFixedThreadPool(4);
      try {
        for (int round = 0; round < 3; round++) {
          List<Future<?>> futures = new ArrayList<>();
          for (int i = 0; i < 4; i++) {
            final int id = i;
            futures.add(
                callers.submit(
                    () -> {
                      assertThatThrownBy(() -> resolver.resolve("stalled-" + id + ".example.com"))
                          .isInstanceOf(DnsTimeoutException.class);
                    }));
          }
          for (Future<?> f : futures) {
            f.get(3, TimeUnit.SECONDS);
          }
        }
        silentMode.set(false);
        InetAddress[] recovered = resolver.resolve("recovered.example.com");
        assertThat(recovered).hasSize(1);
        assertThat(recovered[0].getHostAddress()).isEqualTo("93.184.216.34");
      } finally {
        callers.shutdownNow();
      }
      assertThat(countDnsThreads()).isLessThanOrEqualTo(2);
    }
  }

  @Test
  void resolverCapacityExhaustionFailsClosedImmediately() throws Exception {
    CountDownLatch twoInFlight = new CountDownLatch(2);
    try (TestDnsServer dns =
            TestDnsServer.start(
                (qType, qName) -> {
                  twoInFlight.countDown();
                  return DnsAction.drop();
                });
        NettyBoundedDnsResolver resolver = newResolver(dns.address(), Duration.ofSeconds(3), 2)) {
      ExecutorService callers = Executors.newFixedThreadPool(2);
      try {
        Future<?> f1 =
            callers.submit(
                () ->
                    assertThatThrownBy(() -> resolver.resolve("cap1.example.com"))
                        .isInstanceOf(Exception.class));
        Future<?> f2 =
            callers.submit(
                () ->
                    assertThatThrownBy(() -> resolver.resolve("cap2.example.com"))
                        .isInstanceOf(Exception.class));
        assertThat(twoInFlight.await(2, TimeUnit.SECONDS)).isTrue();

        long startNanos = System.nanoTime();
        assertThatThrownBy(() -> resolver.resolve("cap3.example.com"))
            .isInstanceOf(DnsCapacityExceededException.class);
        assertThat(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startNanos)).isLessThan(150L);

        callers.shutdownNow();
        f1.cancel(true);
        f2.cancel(true);
      } finally {
        callers.shutdownNow();
      }
    }
  }

  @Test
  void closeShutsDownEventLoopWithoutLeakedThreads() throws Exception {
    try (TestDnsServer dns =
        TestDnsServer.start((qType, qName) -> DnsAction.reply(qType == 1 ? PUBLIC_V4 : null))) {
      NettyBoundedDnsResolver resolver = newResolver(dns.address(), Duration.ofSeconds(1), 4);
      InetAddress[] result = resolver.resolve("lifecycle.example.com");
      assertThat(result).hasSize(1);
      assertThat(countDnsThreads()).isGreaterThan(0);

      resolver.close();
      long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
      while (countDnsThreads() > 0 && System.nanoTime() < deadline) {
        Thread.sleep(20);
      }
      assertThat(countDnsThreads()).isZero();
    }
  }

  @Test
  void evaluatesBothFamiliesBeforeReturningAndRejectsDelayedLoopbackAaaa() throws Exception {
    AtomicInteger tcpCalls = new AtomicInteger(0);
    try (TestDnsServer dns =
            TestDnsServer.start(
                (qType, qName) -> {
                  if (qType == 1) {
                    return DnsAction.reply(PUBLIC_V4);
                  }
                  if (qType == 28) {
                    return DnsAction.delayedReply(LOOPBACK_V6, 150);
                  }
                  return DnsAction.empty();
                },
                tcpCalls::incrementAndGet);
        NettyBoundedDnsResolver resolver = newResolver(dns.address(), Duration.ofSeconds(2), 4)) {
      long started = System.nanoTime();
      assertThatThrownBy(() -> resolver.resolve("dualstack.example.com"))
          .isInstanceOf(DestinationBlockedException.class);
      long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
      // Must wait for the 150ms AAAA response rather than short-circuiting on A.
      assertThat(elapsedMs).isGreaterThanOrEqualTo(120L);
    }
  }

  private static NettyBoundedDnsResolver newResolver(
      InetSocketAddress server, Duration timeout, int capacity) {
    return new NettyBoundedDnsResolver(
        IpAddressPolicy.defaultPolicy(),
        timeout,
        capacity,
        hostname -> DnsServerAddresses.singleton(server).stream(),
        ResolvedAddressTypes.IPV4_PREFERRED);
  }

  private static long countDnsThreads() {
    return Thread.getAllStackTraces().keySet().stream()
        .filter(Thread::isAlive)
        .filter(t -> t.getName().startsWith("vouchwire-delivery-dns-"))
        .count();
  }

  @FunctionalInterface
  private interface QueryHandler {
    DnsAction handle(int qType, String qName);
  }

  private record DnsAction(boolean silent, boolean truncated, byte[] answerBytes, int delayMs) {
    static DnsAction drop() {
      return new DnsAction(true, false, null, 0);
    }

    static DnsAction truncatedUdpOnly() {
      return new DnsAction(false, true, null, 0);
    }

    static DnsAction empty() {
      return new DnsAction(false, false, null, 0);
    }

    static DnsAction reply(byte[] ipBytes) {
      return new DnsAction(false, false, ipBytes, 0);
    }

    static DnsAction delayedReply(byte[] ipBytes, int delayMs) {
      return new DnsAction(false, false, ipBytes, delayMs);
    }
  }

  private static final class TestDnsServer implements AutoCloseable {
    private final DatagramSocket udpSocket;
    private final ServerSocket tcpSocket;
    private final ExecutorService responderPool = Executors.newCachedThreadPool();
    private final AtomicBoolean closed = new AtomicBoolean(false);
    private final QueryHandler handler;
    private final Runnable onTcpAccept;

    private TestDnsServer(
        DatagramSocket udpSocket,
        ServerSocket tcpSocket,
        QueryHandler handler,
        Runnable onTcpAccept) {
      this.udpSocket = udpSocket;
      this.tcpSocket = tcpSocket;
      this.handler = handler;
      this.onTcpAccept = onTcpAccept;
    }

    static TestDnsServer start(QueryHandler handler) throws IOException {
      return start(handler, () -> {});
    }

    static TestDnsServer start(QueryHandler handler, Runnable onTcpAccept) throws IOException {
      IOException lastError = null;
      for (int attempt = 0; attempt < 10; attempt++) {
        ServerSocket tcp = new ServerSocket();
        tcp.setReuseAddress(true);
        tcp.bind(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 50);
        try {
          DatagramSocket udp = new DatagramSocket(null);
          udp.setReuseAddress(true);
          udp.bind(new InetSocketAddress(InetAddress.getLoopbackAddress(), tcp.getLocalPort()));
          TestDnsServer server = new TestDnsServer(udp, tcp, handler, onTcpAccept);
          server.startLoops();
          return server;
        } catch (IOException ex) {
          lastError = ex;
          tcp.close();
        }
      }
      throw lastError != null ? lastError : new IOException("Unable to bind dual-stack test DNS");
    }

    InetSocketAddress address() {
      return new InetSocketAddress(InetAddress.getLoopbackAddress(), udpSocket.getLocalPort());
    }

    private void startLoops() {
      responderPool.submit(
          () -> {
            byte[] buf = new byte[512];
            while (!closed.get()) {
              try {
                DatagramPacket packet = new DatagramPacket(buf, buf.length);
                udpSocket.receive(packet);
                byte[] req = new byte[packet.getLength()];
                System.arraycopy(packet.getData(), packet.getOffset(), req, 0, packet.getLength());
                InetSocketAddress client =
                    new InetSocketAddress(packet.getAddress(), packet.getPort());
                responderPool.submit(() -> respondUdp(req, client));
              } catch (IOException ignored) {
                if (closed.get()) {
                  break;
                }
              }
            }
          });
      responderPool.submit(
          () -> {
            while (!closed.get()) {
              try {
                Socket client = tcpSocket.accept();
                responderPool.submit(() -> handleTcp(client));
              } catch (IOException ignored) {
                if (closed.get()) {
                  break;
                }
              }
            }
          });
    }

    private void respondUdp(byte[] req, InetSocketAddress client) {
      ParsedQuestion q = parseQuestion(req);
      DnsAction action = handler.handle(q.qType(), q.name());
      if (action.silent()) {
        return;
      }
      if (action.delayMs() > 0) {
        try {
          Thread.sleep(action.delayMs());
        } catch (InterruptedException ignored) {
          return;
        }
      }
      if (closed.get()) {
        return;
      }
      byte[] resp = buildResponse(req, q, action);
      try {
        udpSocket.send(new DatagramPacket(resp, resp.length, client));
      } catch (IOException ignored) {
        // Ignore shutdown races.
      }
    }

    private void handleTcp(Socket client) {
      onTcpAccept.run();
      try (Socket s = client) {
        DataInputStream in = new DataInputStream(s.getInputStream());
        int len = in.readUnsignedShort();
        byte[] req = new byte[len];
        in.readFully(req);
        ParsedQuestion q = parseQuestion(req);
        DnsAction action = handler.handle(q.qType(), q.name());
        if (action.silent() || action.truncated()) {
          // Hold TCP open until client cancels or closes socket.
          while (!closed.get() && !Thread.currentThread().isInterrupted()) {
            try {
              Thread.sleep(100);
            } catch (InterruptedException ex) {
              break;
            }
          }
          return;
        }
        byte[] resp = buildResponse(req, q, action);
        DataOutputStream out = new DataOutputStream(s.getOutputStream());
        out.writeShort(resp.length);
        out.write(resp);
        out.flush();
      } catch (IOException ignored) {
        // Expected when client closes/cancels TCP fallback.
      }
    }

    private static ParsedQuestion parseQuestion(byte[] packet) {
      int pos = 12;
      StringBuilder name = new StringBuilder();
      while (pos < packet.length) {
        int len = packet[pos++] & 0xFF;
        if (len == 0) {
          break;
        }
        if (!name.isEmpty()) {
          name.append('.');
        }
        name.append(new String(packet, pos, len, StandardCharsets.US_ASCII));
        pos += len;
      }
      int qType = ((packet[pos] & 0xFF) << 8) | (packet[pos + 1] & 0xFF);
      int questionEnd = pos + 4;
      return new ParsedQuestion(name.toString(), qType, questionEnd);
    }

    private static byte[] buildResponse(byte[] req, ParsedQuestion q, DnsAction action) {
      try {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        DataOutputStream data = new DataOutputStream(out);
        data.write(req, 0, 2); // ID
        int flags = action.truncated() ? 0x8280 : 0x8180;
        data.writeShort(flags);
        data.writeShort(1); // QDCOUNT
        int anCount = (!action.truncated() && action.answerBytes() != null) ? 1 : 0;
        data.writeShort(anCount);
        data.writeShort(0); // NSCOUNT
        data.writeShort(0); // ARCOUNT
        data.write(req, 12, q.questionEnd() - 12);
        if (anCount == 1) {
          data.writeShort(0xC00C); // Pointer to question name
          data.writeShort(q.qType());
          data.writeShort(1); // IN
          data.writeInt(5); // TTL 5s
          data.writeShort(action.answerBytes().length);
          data.write(action.answerBytes());
        }
        data.flush();
        return out.toByteArray();
      } catch (IOException ex) {
        throw new IllegalStateException(ex);
      }
    }

    private record ParsedQuestion(String name, int qType, int questionEnd) {}

    @Override
    public void close() {
      closed.set(true);
      udpSocket.close();
      try {
        tcpSocket.close();
      } catch (IOException ignored) {
        // Ignore on close.
      }
      responderPool.shutdownNow();
    }
  }
}

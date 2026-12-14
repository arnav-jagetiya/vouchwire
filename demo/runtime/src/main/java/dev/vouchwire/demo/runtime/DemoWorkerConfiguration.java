package dev.vouchwire.demo.runtime;

import dev.vouchwire.core.network.IpAddressPolicy;
import dev.vouchwire.demo.seeder.DemoEnvironmentGuard;
import dev.vouchwire.worker.delivery.DeliveryHttpProperties;
import dev.vouchwire.worker.delivery.NettyBoundedDnsResolver;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.util.Locale;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;
import org.apache.hc.client5.http.DnsResolver;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Isolated demo worker wiring: exercises unmodified {@code DeliveryWorkerConfiguration} components
 * while pinning ONLY {@code receiver.vouchwire.test} to the isolated {@code demo-receiver} TLS
 * endpoint. All other destinations traverse real {@link NettyBoundedDnsResolver} and {@link
 * IpAddressPolicy} SSRF enforcement.
 */
@Configuration(proxyBeanMethods = false)
public class DemoWorkerConfiguration {

  private static final String DEMO_RECEIVER_PUBLIC_HOST = "receiver.vouchwire.test";

  @Bean
  SmartInitializingSingleton verifyDemoWorkerGuard(
      JdbcTemplate jdbc,
      @Value("${vouchwire.demo.enabled:false}") boolean demoEnabled,
      @Value("${vouchwire.demo.user-password:}") String demoUserPassword) {
    return () -> {
      String dbName = jdbc.queryForObject("SELECT current_database()", String.class);
      DemoEnvironmentGuard.verifySafeToOperate(demoEnabled, demoUserPassword, dbName);
    };
  }

  @Bean(destroyMethod = "close")
  @Primary
  DemoDnsResolver demoPinnedDnsResolver(
      IpAddressPolicy ipPolicy,
      DeliveryHttpProperties httpProperties,
      @Value("${vouchwire.demo.receiver-container-host:demo-receiver}")
          String receiverContainerHost) {
    NettyBoundedDnsResolver delegate =
        new NettyBoundedDnsResolver(
            ipPolicy, httpProperties.dnsTimeout(), httpProperties.maxConcurrentDnsQueries());
    return new DemoDnsResolver(delegate, receiverContainerHost);
  }

  @Bean
  SSLContext demoReceiverSslContext(
      @Value("${vouchwire.demo.receiver-cert-path:/certs/receiver-cert.pem}") String certPath)
      throws Exception {
    Path path = Path.of(certPath);
    if (!Files.isReadable(path)) {
      throw new IllegalStateException("Demo receiver TLS certificate not readable at " + path);
    }
    KeyStore trustStore = KeyStore.getInstance(KeyStore.getDefaultType());
    trustStore.load(null, null);
    CertificateFactory cf = CertificateFactory.getInstance("X.509");
    try (InputStream in = Files.newInputStream(path)) {
      Certificate cert = cf.generateCertificate(in);
      trustStore.setCertificateEntry("demo-receiver", cert);
    }
    TrustManagerFactory tmf =
        TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
    tmf.init(trustStore);
    SSLContext sslContext = SSLContext.getInstance("TLS");
    sslContext.init(null, tmf.getTrustManagers(), null);
    return sslContext;
  }

  public static final class DemoDnsResolver implements DnsResolver, DisposableBean, AutoCloseable {

    private final NettyBoundedDnsResolver delegate;
    private final String receiverContainerHost;

    DemoDnsResolver(NettyBoundedDnsResolver delegate, String receiverContainerHost) {
      this.delegate = delegate;
      this.receiverContainerHost = receiverContainerHost;
    }

    @Override
    public InetAddress[] resolve(String host) throws UnknownHostException {
      String normalized = host == null ? "" : host.trim().toLowerCase(Locale.ROOT);
      if (DEMO_RECEIVER_PUBLIC_HOST.equals(normalized)) {
        return InetAddress.getAllByName(receiverContainerHost);
      }
      return delegate.resolve(host);
    }

    @Override
    public String resolveCanonicalHostname(String host) throws UnknownHostException {
      return host;
    }

    @Override
    public void destroy() {
      close();
    }

    @Override
    public void close() {
      delegate.close();
    }
  }
}

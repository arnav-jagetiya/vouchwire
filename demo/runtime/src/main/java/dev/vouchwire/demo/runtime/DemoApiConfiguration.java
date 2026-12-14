package dev.vouchwire.demo.runtime;

import dev.vouchwire.api.foundation.EndpointUrlPolicy;
import dev.vouchwire.core.network.DestinationUrlPolicy;
import dev.vouchwire.demo.seeder.DemoEnvironmentGuard;
import java.net.InetAddress;
import java.net.UnknownHostException;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Configures isolated demo API URL validation: strictly pins ONLY {@code receiver.vouchwire.test}
 * to the internal mock container while enforcing full production SSRF policy on every other host.
 */
@Configuration(proxyBeanMethods = false)
public class DemoApiConfiguration {

  private static final String DEMO_RECEIVER_PUBLIC_HOST = "receiver.vouchwire.test";

  @Bean
  SmartInitializingSingleton verifyDemoApiGuard(
      JdbcTemplate jdbc,
      @Value("${vouchwire.demo.enabled:false}") boolean demoEnabled,
      @Value("${vouchwire.demo.user-password:}") String demoUserPassword) {
    return () -> {
      String dbName = jdbc.queryForObject("SELECT current_database()", String.class);
      DemoEnvironmentGuard.verifySafeToOperate(demoEnabled, demoUserPassword, dbName);
    };
  }

  @Bean
  @Primary
  EndpointUrlPolicy demoPinnedEndpointUrlPolicy(
      @Value("${vouchwire.demo.receiver-container-host:demo-receiver}")
          String receiverContainerHost) {
    DestinationUrlPolicy syntaxPolicy = new DestinationUrlPolicy();
    return new EndpointUrlPolicy() {
      @Override
      public String validate(String rawUrl) {
        DestinationUrlPolicy.ParsedDestination parsed;
        try {
          parsed = syntaxPolicy.validateDestinationSyntax(rawUrl);
        } catch (DestinationUrlPolicy.ViolationException ex) {
          return super.validate(rawUrl);
        }
        if (!parsed.ipLiteral() && DEMO_RECEIVER_PUBLIC_HOST.equals(parsed.asciiHost())) {
          try {
            InetAddress[] resolved = InetAddress.getAllByName(receiverContainerHost);
            if (resolved.length > 0) {
              return parsed.normalizedUrl();
            }
          } catch (UnknownHostException ex) {
            return super.validate(rawUrl);
          }
        }
        return super.validate(rawUrl);
      }
    };
  }
}

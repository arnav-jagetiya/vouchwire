package dev.vouchwire.demo.seeder;

import dev.vouchwire.core.security.SecretCipher;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.jdbc.core.JdbcTemplate;

@SpringBootApplication
public class DemoSeederApplication {

  private static final Logger log = LoggerFactory.getLogger(DemoSeederApplication.class);

  public static void main(String[] args) {
    SpringApplication app = new SpringApplication(DemoSeederApplication.class);
    app.setWebApplicationType(WebApplicationType.NONE);
    app.run(args);
  }

  @Bean
  DemoSeederService demoSeederService(
      JdbcTemplate jdbc,
      @Value("${vouchwire.b0.secrets.encryption-key}") String encryptionKey,
      @Value("${vouchwire.demo.enabled:false}") boolean demoEnabled,
      @Value("${vouchwire.demo.user-password:}") String demoUserPassword) {
    return new DemoSeederService(
        jdbc, new SecretCipher(encryptionKey), demoEnabled, demoUserPassword);
  }

  @Bean
  ApplicationRunner runDemoSeed(
      DemoSeederService seeder, @Value("${vouchwire.demo.reset:false}") boolean reset) {
    return args -> {
      DemoSeederService.SeedResult result = seeder.seed(reset);
      if (result.skipped()) {
        log.info("Demo database already seeded; skipping (pass --vouchwire.demo.reset=true to rebuild).");
      } else {
        log.info(
            "Vouchwire demo seed complete: workspaces={}, deliveries={}",
            result.workspacesSeeded(),
            result.deliveriesSeeded());
      }
    };
  }
}

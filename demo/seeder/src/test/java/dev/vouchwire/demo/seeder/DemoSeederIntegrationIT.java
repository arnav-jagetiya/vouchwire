package dev.vouchwire.demo.seeder;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.vouchwire.core.security.SecretCipher;
import dev.vouchwire.core.security.StandardWebhookSigner;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

@Testcontainers
class DemoSeederIntegrationIT {

  private static final String TEST_AES_KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
  private static final String TEST_PASS = "DemoPass!Vouchwire2026";

  @Container
  private static final PostgreSQLContainer<?> DEMO_POSTGRES =
      new PostgreSQLContainer<>("postgres:17-alpine")
          .withDatabaseName("vouchwire_demo")
          .withUsername("vouchwire_demo")
          .withPassword("demo-it-pass");

  private static JdbcTemplate jdbc;
  private static SecretCipher cipher;

  @BeforeAll
  static void setUpSchema() {
    DataSource ds =
        new DriverManagerDataSource(
            DEMO_POSTGRES.getJdbcUrl(), DEMO_POSTGRES.getUsername(), DEMO_POSTGRES.getPassword());
    Flyway.configure()
        .dataSource(ds)
        .schemas("nexora")
        .defaultSchema("nexora")
        .locations("filesystem:../../backend/api/src/main/resources/db/migration")
        .load()
        .migrate();
    jdbc = new JdbcTemplate(ds);
    cipher = new SecretCipher(TEST_AES_KEY);
  }

  @Test
  void seedsDeterministicallyRebuildsCleanlyAndPreservesValidSecrets() {
    DemoSeederService seeder = new DemoSeederService(jdbc, cipher, true, TEST_PASS);

    DemoSeederService.SeedResult first = seeder.seed(false);
    assertThat(first.skipped()).isFalse();
    assertThat(first.workspacesSeeded()).isEqualTo(2);
    assertThat(first.deliveriesSeeded()).isEqualTo(16);

    // Repeat seed is idempotent without reset
    DemoSeederService.SeedResult second = seeder.seed(false);
    assertThat(second.skipped()).isTrue();

    // Reset + reseed works cleanly across append-only delivery_attempt and audit_event tables
    DemoSeederService.SeedResult rebuilt = seeder.seed(true);
    assertThat(rebuilt.skipped()).isFalse();
    assertThat(rebuilt.deliveriesSeeded()).isEqualTo(16);

    Integer apiKeyPrefixMatches =
        jdbc.queryForObject(
            "SELECT count(*) FROM nexora.api_key WHERE key_prefix LIKE 'vwk_live_%'",
            Integer.class);
    assertThat(apiKeyPrefixMatches).isEqualTo(2);

    // Decrypt every seeded endpoint secret row using encryption_key_version while validating sequence key_version
    var secretRows =
        jdbc.queryForList(
            "SELECT endpoint_id, key_version, encryption_key_version, nonce, ciphertext"
                + " FROM nexora.endpoint_secret");
    assertThat(secretRows).hasSize(10);
    StandardWebhookSigner signer = new StandardWebhookSigner();
    java.util.List<Integer> primaryVersions = new java.util.ArrayList<>();
    for (var row : secretRows) {
      int encVersion = ((Number) row.get("encryption_key_version")).intValue();
      int seqVersion = ((Number) row.get("key_version")).intValue();
      assertThat(encVersion).isEqualTo(1);
      if (DemoSeedIds.EP_BILLING_PRIMARY.equals(row.get("endpoint_id"))) {
        primaryVersions.add(seqVersion);
      }
      byte[] plain =
          cipher.open((byte[]) row.get("nonce"), (byte[]) row.get("ciphertext"), encVersion);
      String secret = new String(plain, java.nio.charset.StandardCharsets.UTF_8);
      assertThat(secret).startsWith("whsec_");
      assertThat(signer.decodeSecret(secret)).hasSize(24);
    }
    assertThat(primaryVersions).containsExactlyInAnyOrder(1, 2, 3);
  }

  @Test
  void refusesSeedWhenDemoModeDisabled() {
    DemoSeederService disabledSeeder = new DemoSeederService(jdbc, cipher, false, TEST_PASS);
    assertThatThrownBy(() -> disabledSeeder.seed(false))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("VOUCHWIRE_DEMO_ENABLED");
  }
}

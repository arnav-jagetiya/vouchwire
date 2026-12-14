package dev.vouchwire.demo.seeder;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

class DemoEnvironmentGuardTest {

  private static final String VALID_PASS = "DemoPass!Vouchwire2026";

  @Test
  void rejectsDisabledDemoMode() {
    assertThatThrownBy(() -> DemoEnvironmentGuard.verifySafeToOperate(false, VALID_PASS, "vouchwire_demo"))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("VOUCHWIRE_DEMO_ENABLED");
  }

  @Test
  void rejectsMissingOrWeakDemoPassword() {
    assertThatThrownBy(() -> DemoEnvironmentGuard.verifySafeToOperate(true, "", "vouchwire_demo"))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("DEMO_USER_PASSWORD");

    assertThatThrownBy(() -> DemoEnvironmentGuard.verifySafeToOperate(true, "short123", "vouchwire_demo"))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("DEMO_USER_PASSWORD");
  }

  @Test
  void rejectsProductionOrDefaultDatabaseNames() {
    assertThatThrownBy(() -> DemoEnvironmentGuard.verifySafeToOperate(true, VALID_PASS, "vouchwire"))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("_demo");

    assertThatThrownBy(() -> DemoEnvironmentGuard.verifySafeToOperate(true, VALID_PASS, "nexora"))
        .isInstanceOf(IllegalStateException.class)
        .hasMessageContaining("_demo");
  }

  @Test
  void permitsValidDemoDatabaseAndExplicitCredentials() {
    assertThatCode(() -> DemoEnvironmentGuard.verifySafeToOperate(true, VALID_PASS, "vouchwire_demo"))
        .doesNotThrowAnyException();
  }
}

package dev.vouchwire.demo.seeder;

import java.util.Locale;

/**
 * Fail-closed guard ensuring demo seeding, resetting, and runtime overrides can never run against a
 * production or non-demo PostgreSQL database or with missing/default credentials.
 */
public final class DemoEnvironmentGuard {

  private static final int MIN_PASSWORD_LENGTH = 12;

  private DemoEnvironmentGuard() {}

  public static void verifySafeToOperate(
      boolean demoEnabled, String demoUserPassword, String databaseName) {
    if (!demoEnabled) {
      throw new IllegalStateException(
          "Refusing demo operation: vouchwire.demo.enabled (VOUCHWIRE_DEMO_ENABLED) must be true.");
    }
    if (demoUserPassword == null
        || demoUserPassword.isBlank()
        || demoUserPassword.length() < MIN_PASSWORD_LENGTH) {
      throw new IllegalStateException(
          "Refusing demo operation: DEMO_USER_PASSWORD must be explicitly configured (min "
              + MIN_PASSWORD_LENGTH
              + " chars; default demo credentials are forbidden).");
    }
    String db = databaseName == null ? "" : databaseName.trim().toLowerCase(Locale.ROOT);
    if (db.isEmpty() || !db.endsWith("_demo") || "nexora".equals(db) || "vouchwire".equals(db)) {
      throw new IllegalStateException(
          "Refusing demo operation against database '"
              + databaseName
              + "': target database name must end with '_demo'.");
    }
  }
}

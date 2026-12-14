package dev.vouchwire.demo.seeder;

import java.util.UUID;

/** Deterministic UUIDs so repeated seeds and demo resets are idempotent and verifiable. */
public final class DemoSeedIds {

  private DemoSeedIds() {}

  public static UUID uuid(int group, int index) {
    return UUID.fromString(
        String.format("00000000-0000-4000-%04x-%012x", group & 0xFFFF, index & 0xFFFFFFFFL));
  }

  // Users (group 1)
  public static final UUID USER_OWNER = uuid(1, 1);
  public static final UUID USER_MAINTAINER = uuid(1, 2);
  public static final UUID USER_VIEWER = uuid(1, 3);
  public static final UUID USER_ISOLATED = uuid(1, 4);

  // Workspaces (group 2)
  public static final UUID WS_MERIDIAN = uuid(2, 1);
  public static final UUID WS_ISOLATED = uuid(2, 2);

  // Applications (group 3)
  public static final UUID APP_BILLING = uuid(3, 1);
  public static final UUID APP_IDENTITY = uuid(3, 2);
  public static final UUID APP_TREASURY = uuid(3, 3);

  // Endpoints (group 4)
  public static final UUID EP_BILLING_PRIMARY = uuid(4, 1);
  public static final UUID EP_BILLING_FLAKY = uuid(4, 2);
  public static final UUID EP_BILLING_LEGACY_410 = uuid(4, 3);
  public static final UUID EP_BILLING_SSRF_MIRROR = uuid(4, 4);
  public static final UUID EP_BILLING_DECOMMISSION = uuid(4, 5);
  public static final UUID EP_IDENTITY_SINK = uuid(4, 6);
  public static final UUID EP_IDENTITY_TIMEOUT = uuid(4, 7);
  public static final UUID EP_TREASURY_VAULT = uuid(4, 8);
}

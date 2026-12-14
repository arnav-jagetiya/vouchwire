package dev.vouchwire.api.foundation;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

class FoundationSettingsTest {

  private static FoundationSettings settings(
      int payloadBytes, int horizonSeconds, int endpoints, int applicationRate, int workspaceRate) {
    return new FoundationSettings(
        payloadBytes, horizonSeconds, endpoints, applicationRate, workspaceRate);
  }

  @Test
  void approvedDefaultsAreAccepted() {
    FoundationSettings settings = settings(262_144, 86_400, 50, 100, 500);

    assertEquals(262_144, settings.maxPayloadBytes());
    assertEquals(86_400, settings.retryHorizonSeconds());
    assertEquals(50, settings.maxEndpointsPerWorkspace());
    assertEquals(100, settings.applicationRatePerSecond());
    assertEquals(500, settings.workspaceRatePerSecond());
  }

  @Test
  void payloadBoundsAreEnforced() {
    IllegalStateException tooSmall =
        assertThrows(IllegalStateException.class, () -> settings(1_023, 86_400, 50, 100, 500));

    assertTrue(tooSmall.getMessage().contains("vouchwire.b0.ingestion.max-payload-bytes"));
    assertThrows(IllegalStateException.class, () -> settings(1_048_577, 86_400, 50, 100, 500));
  }

  @Test
  void retryHorizonBoundsAreEnforced() {
    assertThrows(IllegalStateException.class, () -> settings(262_144, 3_599, 50, 100, 500));
    assertThrows(IllegalStateException.class, () -> settings(262_144, 259_201, 50, 100, 500));

    assertEquals(3_600, settings(262_144, 3_600, 50, 100, 500).retryHorizonSeconds());
    assertEquals(259_200, settings(262_144, 259_200, 50, 100, 500).retryHorizonSeconds());
  }

  @Test
  void endpointAndRateBoundsAreEnforced() {
    assertThrows(IllegalStateException.class, () -> settings(262_144, 86_400, 0, 100, 500));
    assertThrows(IllegalStateException.class, () -> settings(262_144, 86_400, 1_001, 100, 500));
    assertThrows(IllegalStateException.class, () -> settings(262_144, 86_400, 50, 0, 500));
    assertThrows(IllegalStateException.class, () -> settings(262_144, 86_400, 50, 100, 0));
    assertThrows(IllegalStateException.class, () -> settings(262_144, 86_400, 50, 100, 100_001));
  }
}

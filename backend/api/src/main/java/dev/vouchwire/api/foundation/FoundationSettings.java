package dev.vouchwire.api.foundation;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Bounded B0 configuration. Every limit is range-checked at startup. */
@Component
public class FoundationSettings {
  private final int maxPayloadBytes;
  private final int retryHorizonSeconds;
  private final int maxEndpointsPerWorkspace;
  private final int applicationRatePerSecond;
  private final int workspaceRatePerSecond;

  public FoundationSettings(
      @Value("${vouchwire.b0.ingestion.max-payload-bytes:262144}") int maxPayloadBytes,
      @Value("${vouchwire.b0.ingestion.retry-horizon-seconds:86400}") int retryHorizonSeconds,
      @Value("${vouchwire.b0.endpoints.max-per-workspace:50}") int maxEndpointsPerWorkspace,
      @Value("${vouchwire.b0.ingestion.rate-limit-per-application:100}")
          int applicationRatePerSecond,
      @Value("${vouchwire.b0.ingestion.rate-limit-per-workspace:500}") int workspaceRatePerSecond) {
    this.maxPayloadBytes =
        bounded("vouchwire.b0.ingestion.max-payload-bytes", maxPayloadBytes, 1024, 1_048_576);
    this.retryHorizonSeconds =
        bounded(
            "vouchwire.b0.ingestion.retry-horizon-seconds", retryHorizonSeconds, 3_600, 259_200);
    this.maxEndpointsPerWorkspace =
        bounded("vouchwire.b0.endpoints.max-per-workspace", maxEndpointsPerWorkspace, 1, 1_000);
    this.applicationRatePerSecond =
        bounded(
            "vouchwire.b0.ingestion.rate-limit-per-application",
            applicationRatePerSecond,
            1,
            100_000);
    this.workspaceRatePerSecond =
        bounded(
            "vouchwire.b0.ingestion.rate-limit-per-workspace", workspaceRatePerSecond, 1, 100_000);
  }

  private static int bounded(String name, int value, int min, int max) {
    if (value < min || value > max) {
      throw new IllegalStateException(
          name + " must be between " + min + " and " + max + " (was " + value + ")");
    }
    return value;
  }

  public int maxPayloadBytes() {
    return maxPayloadBytes;
  }

  public int retryHorizonSeconds() {
    return retryHorizonSeconds;
  }

  public int maxEndpointsPerWorkspace() {
    return maxEndpointsPerWorkspace;
  }

  public int applicationRatePerSecond() {
    return applicationRatePerSecond;
  }

  public int workspaceRatePerSecond() {
    return workspaceRatePerSecond;
  }
}

package dev.vouchwire.worker.delivery;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.Test;

class DeliveryTransitionsTest {

  private static final Instant NOW = Instant.parse("2026-12-13T00:00:00Z");
  private static final Instant HORIZON = NOW.plus(Duration.ofHours(24));
  private final RetryPolicy policy =
      new RetryPolicy(Duration.ofSeconds(60), Duration.ofHours(6), () -> 0.5);

  @Test
  void successIsTerminalAndRecordsSucceeded() {
    DeliveryTransitions.Plan plan =
        DeliveryTransitions.complete(
            DeliveryResult.success(204, 12), true, policy, 1, 8, NOW, HORIZON);

    assertThat(plan.status()).isEqualTo(DeliveryStatus.SUCCEEDED);
    assertThat(plan.attemptOutcome()).isEqualTo(AttemptOutcome.SUCCEEDED);
    assertThat(plan.terminalReason()).isNull();
    assertThat(plan.nextAttemptAt()).isNull();
  }

  @Test
  void failedAttemptOnActiveEndpointSchedulesRetryThroughThePolicy() {
    DeliveryTransitions.Plan plan =
        DeliveryTransitions.complete(
            DeliveryResult.failure(500, 12, "HTTP_5XX"), true, policy, 1, 8, NOW, HORIZON);

    assertThat(plan.status()).isEqualTo(DeliveryStatus.PENDING);
    assertThat(plan.attemptOutcome()).isEqualTo(AttemptOutcome.FAILED);
    assertThat(plan.terminalReason()).isNull();
    // Full jitter with a 0.5 factor over the 60s first-attempt window.
    assertThat(plan.nextAttemptAt()).isEqualTo(NOW.plusSeconds(30));
  }

  @Test
  void failedAttemptOnInactiveEndpointIsTerminalWithoutRetrying() {
    DeliveryTransitions.Plan plan =
        DeliveryTransitions.complete(
            DeliveryResult.failure(500, 12, "HTTP_5XX"), false, policy, 1, 8, NOW, HORIZON);

    assertThat(plan.status()).isEqualTo(DeliveryStatus.FAILED);
    assertThat(plan.terminalReason()).isEqualTo(DeliveryTransitions.ENDPOINT_INACTIVE);
    assertThat(plan.attemptOutcome()).isEqualTo(AttemptOutcome.FAILED);
    assertThat(plan.nextAttemptAt()).isNull();
  }

  @Test
  void postDeleteFailureAndLeaseExpiryUseEndpointDeletedWhileHttp2xxStaysSucceeded() {
    DeliveryTransitions.Plan failDeleted =
        DeliveryTransitions.complete(
            DeliveryResult.failure(500, 12, "HTTP_5XX"), false, true, policy, 1, 8, NOW, HORIZON);
    assertThat(failDeleted.status()).isEqualTo(DeliveryStatus.FAILED);
    assertThat(failDeleted.terminalReason()).isEqualTo(DeliveryTransitions.ENDPOINT_DELETED);
    assertThat(failDeleted.attemptOutcome()).isEqualTo(AttemptOutcome.FAILED);
    assertThat(failDeleted.nextAttemptAt()).isNull();

    DeliveryTransitions.Plan successDeleted =
        DeliveryTransitions.complete(
            DeliveryResult.success(200, 9), false, true, policy, 1, 8, NOW, HORIZON);
    assertThat(successDeleted.status()).isEqualTo(DeliveryStatus.SUCCEEDED);
    assertThat(successDeleted.attemptOutcome()).isEqualTo(AttemptOutcome.SUCCEEDED);

    DeliveryTransitions.Plan reapDeleted =
        DeliveryTransitions.abandon(policy, false, true, 1, 8, NOW, HORIZON);
    assertThat(reapDeleted.status()).isEqualTo(DeliveryStatus.FAILED);
    assertThat(reapDeleted.terminalReason()).isEqualTo(DeliveryTransitions.ENDPOINT_DELETED);
    assertThat(reapDeleted.attemptOutcome()).isEqualTo(AttemptOutcome.ABANDONED);
    assertThat(reapDeleted.nextAttemptAt()).isNull();
  }

  @Test
  void lastAllowedAttemptIsTerminal() {
    DeliveryTransitions.Plan plan =
        DeliveryTransitions.complete(
            DeliveryResult.failure(500, 12, "HTTP_5XX"), true, policy, 8, 8, NOW, HORIZON);

    assertThat(plan.status()).isEqualTo(DeliveryStatus.FAILED);
    assertThat(plan.terminalReason()).isEqualTo("ATTEMPTS_EXHAUSTED");
    assertThat(plan.nextAttemptAt()).isNull();
  }

  @Test
  void attemptPastTheRetryHorizonIsTerminal() {
    DeliveryTransitions.Plan plan =
        DeliveryTransitions.complete(
            DeliveryResult.failure(500, 12, "HTTP_5XX"),
            true,
            policy,
            1,
            8,
            NOW,
            NOW.minusSeconds(1));

    assertThat(plan.status()).isEqualTo(DeliveryStatus.FAILED);
    assertThat(plan.terminalReason()).isEqualTo("RETRY_HORIZON_EXHAUSTED");
    assertThat(plan.nextAttemptAt()).isNull();
  }

  @Test
  void abandonedAttemptSchedulesTheNextAttempt() {
    DeliveryTransitions.Plan plan = DeliveryTransitions.abandon(policy, true, 1, 8, NOW, HORIZON);

    assertThat(plan.status()).isEqualTo(DeliveryStatus.PENDING);
    assertThat(plan.attemptOutcome()).isEqualTo(AttemptOutcome.ABANDONED);
    assertThat(plan.nextAttemptAt()).isEqualTo(NOW.plusSeconds(30));
  }

  @Test
  void abandonedLastAttemptIsTerminal() {
    DeliveryTransitions.Plan plan = DeliveryTransitions.abandon(policy, true, 8, 8, NOW, HORIZON);

    assertThat(plan.status()).isEqualTo(DeliveryStatus.FAILED);
    assertThat(plan.terminalReason()).isEqualTo("ATTEMPTS_EXHAUSTED");
    assertThat(plan.attemptOutcome()).isEqualTo(AttemptOutcome.ABANDONED);
  }

  @Test
  void abandonedAttemptOnInactiveEndpointIsTerminalWithoutRetrying() {
    DeliveryTransitions.Plan plan = DeliveryTransitions.abandon(policy, false, 1, 8, NOW, HORIZON);

    assertThat(plan.status()).isEqualTo(DeliveryStatus.FAILED);
    assertThat(plan.terminalReason()).isEqualTo(DeliveryTransitions.ENDPOINT_INACTIVE);
    assertThat(plan.attemptOutcome()).isEqualTo(AttemptOutcome.ABANDONED);
    assertThat(plan.nextAttemptAt()).isNull();
  }

  @Test
  void abandonedAttemptAtTheRetryHorizonIsTerminal() {
    DeliveryTransitions.Plan plan = DeliveryTransitions.abandon(policy, true, 1, 8, NOW, NOW);

    assertThat(plan.status()).isEqualTo(DeliveryStatus.FAILED);
    assertThat(plan.terminalReason()).isEqualTo("RETRY_HORIZON_EXHAUSTED");
    assertThat(plan.attemptOutcome()).isEqualTo(AttemptOutcome.ABANDONED);
    assertThat(plan.nextAttemptAt()).isNull();
  }

  @Test
  void pendingPlanRequiresANextAttempt() {
    assertThatThrownBy(
            () ->
                new DeliveryTransitions.Plan(
                    DeliveryStatus.PENDING, null, null, AttemptOutcome.FAILED))
        .isInstanceOf(IllegalArgumentException.class);
  }

  @Test
  void failedPlanRequiresATerminalReason() {
    assertThatThrownBy(
            () ->
                new DeliveryTransitions.Plan(
                    DeliveryStatus.FAILED, null, null, AttemptOutcome.FAILED))
        .isInstanceOf(IllegalArgumentException.class);
  }

  @Test
  void nonTerminalPlanCannotCarryATerminalReason() {
    assertThatThrownBy(
            () ->
                new DeliveryTransitions.Plan(
                    DeliveryStatus.SUCCEEDED,
                    DeliveryTransitions.ENDPOINT_INACTIVE,
                    null,
                    AttemptOutcome.SUCCEEDED))
        .isInstanceOf(IllegalArgumentException.class);
  }
}

package dev.vouchwire.worker.delivery;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

class RetryPolicyTest {

  private static final Instant NOW = Instant.parse("2026-12-13T00:00:00Z");
  private static final Instant HORIZON = NOW.plus(Duration.ofHours(24));
  private static final Duration BASE = Duration.ofSeconds(60);
  private static final Duration CAP = Duration.ofHours(6);

  private final AtomicReference<Double> jitter = new AtomicReference<>(0.5);

  private RetryPolicy policy(Duration base, Duration cap) {
    return new RetryPolicy(base, cap, () -> jitter.get());
  }

  @Test
  void firstAttemptDrawsUniformlyWithinBaseWindow() {
    RetryDecision decision = policy(BASE, CAP).decide(1, 8, NOW, HORIZON);

    assertThat(decision.retry()).isTrue();
    assertThat(decision.nextAttemptAt()).isEqualTo(NOW.plusSeconds(30));
    assertThat(decision.terminalReason()).isNull();
  }

  @Test
  void ceilingDoublesWithEachCompletedAttempt() {
    // Attempt 3: 60s * 2^2 = 240s; half of the window is 120s.
    assertThat(policy(BASE, CAP).decide(3, 8, NOW, HORIZON).nextAttemptAt())
        .isEqualTo(NOW.plusSeconds(120));
  }

  @Test
  void ceilingIsCapped() {
    // Attempt 7 would allow 3,840s, but the configured cap is 120s.
    assertThat(policy(BASE, Duration.ofSeconds(120)).decide(7, 8, NOW, HORIZON).nextAttemptAt())
        .isEqualTo(NOW.plusSeconds(60));
  }

  @Test
  void exponentialCeilingReachesTheConfiguredCap() {
    // Attempt 10 would allow 30,720s, above the 6h cap; half of 6h is 3h.
    assertThat(policy(BASE, CAP).decide(10, 11, NOW, HORIZON).nextAttemptAt())
        .isEqualTo(NOW.plusSeconds(10_800));
  }

  @Test
  void zeroJitterSchedulesImmediately() {
    jitter.set(0.0);

    RetryDecision decision = policy(BASE, CAP).decide(1, 8, NOW, HORIZON);

    assertThat(decision.retry()).isTrue();
    assertThat(decision.nextAttemptAt()).isEqualTo(NOW);
  }

  @Test
  void maximumJitterStaysWithinTheCeiling() {
    jitter.set(0.999999);

    RetryDecision decision = policy(BASE, CAP).decide(1, 8, NOW, HORIZON);

    assertThat(decision.retry()).isTrue();
    assertThat(decision.nextAttemptAt()).isBetween(NOW.plusSeconds(30), NOW.plusSeconds(60));
  }

  @Test
  void exhaustedAttemptsTerminateWithoutScheduling() {
    RetryDecision decision = policy(BASE, CAP).decide(8, 8, NOW, HORIZON);

    assertThat(decision.retry()).isFalse();
    assertThat(decision.nextAttemptAt()).isNull();
    assertThat(decision.terminalReason()).isEqualTo(RetryPolicy.ATTEMPTS_EXHAUSTED);
  }

  @Test
  void retryPastTheHorizonTerminates() {
    RetryDecision decision = policy(BASE, CAP).decide(1, 8, NOW, NOW.plusSeconds(10));

    assertThat(decision.retry()).isFalse();
    assertThat(decision.terminalReason()).isEqualTo(RetryPolicy.RETRY_HORIZON_EXHAUSTED);
  }

  @Test
  void horizonAlreadyReachedTerminatesEvenWithZeroDelay() {
    jitter.set(0.0);

    RetryDecision decision = policy(BASE, CAP).decide(1, 8, NOW, NOW);

    assertThat(decision.retry()).isFalse();
    assertThat(decision.terminalReason()).isEqualTo(RetryPolicy.RETRY_HORIZON_EXHAUSTED);
  }

  @Test
  void horizonBoundaryAllowsRetryWhenTheMaximumDelayFits() {
    jitter.set(0.999999);

    RetryDecision decision = policy(BASE, CAP).decide(1, 8, NOW, NOW.plusSeconds(60));

    assertThat(decision.retry()).isTrue();
    assertThat(decision.nextAttemptAt()).isAfter(NOW);
    assertThat(decision.nextAttemptAt()).isBeforeOrEqualTo(NOW.plusSeconds(60));
  }

  @Test
  void zeroCompletedAttemptsIsRejected() {
    assertThatThrownBy(() -> policy(BASE, CAP).decide(0, 8, NOW, HORIZON))
        .isInstanceOf(IllegalArgumentException.class);
  }

  @Test
  void nonPositiveConfigurationIsRejected() {
    assertThatThrownBy(() -> new RetryPolicy(Duration.ZERO, CAP, () -> 0.5))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> new RetryPolicy(BASE, Duration.ZERO, () -> 0.5))
        .isInstanceOf(IllegalArgumentException.class);
  }

  @Test
  void largeAttemptCountsStayCappedWithoutOverflow() {
    RetryDecision at64 = policy(BASE, CAP).decide(64, 100, NOW, HORIZON);
    RetryDecision at70 = policy(BASE, CAP).decide(70, 100, NOW, HORIZON);

    assertThat(at64.retry()).isTrue();
    assertThat(at64.nextAttemptAt()).isEqualTo(NOW.plusSeconds(10_800));
    assertThat(at70.retry()).isTrue();
    assertThat(at70.nextAttemptAt()).isEqualTo(NOW.plusSeconds(10_800));
  }

  @Test
  void baseDelayAboveCapIsStillBoundedByCap() {
    RetryDecision decision =
        policy(Duration.ofSeconds(120), Duration.ofSeconds(60)).decide(1, 8, NOW, HORIZON);

    assertThat(decision.retry()).isTrue();
    assertThat(decision.nextAttemptAt()).isEqualTo(NOW.plusSeconds(30));
  }
}

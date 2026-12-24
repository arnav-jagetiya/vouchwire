package dev.vouchwire.worker.delivery;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Duration;
import java.util.Objects;
import java.util.Optional;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.context.SmartLifecycle;

/**
 * Managed worker execution lifecycle: bounded-concurrency claim → execute → finalise dispatch,
 * periodic lease reaping, and graceful shutdown draining.
 *
 * <p>Permits are acquired <em>before</em> claiming so a delivery's lease never ticks down while
 * sitting in an executor queue. Database transactions stay inside {@link DeliveryClaimService},
 * {@link DeliveryFinaliser}, and {@link DeliveryReaper}; {@link DeliveryExecutor} executes outside
 * any transaction.
 */
public final class DeliveryWorkerCoordinator implements SmartLifecycle {

  private static final Logger log = LoggerFactory.getLogger(DeliveryWorkerCoordinator.class);
  private static final String EXECUTOR_ERROR = "EXECUTOR_ERROR";

  public record MetricsSnapshot(
      long claimed,
      long applied,
      long lateSends,
      long executorErrors,
      long interrupted,
      long finaliseErrors,
      long reaped,
      int inFlight) {}

  private final DeliveryClaimService claimService;
  private final DeliveryExecutor executor;
  private final DeliveryFinaliser finaliser;
  private final DeliveryReaper reaper;
  private final DeliveryWorkerProperties properties;

  private final Object lifecycleLock = new Object();
  private final AtomicBoolean running = new AtomicBoolean(false);
  private final AtomicInteger inFlight = new AtomicInteger(0);
  private final AtomicLong claimedCount = new AtomicLong(0);
  private final AtomicLong appliedCount = new AtomicLong(0);
  private final AtomicLong lateSendCount = new AtomicLong(0);
  private final AtomicLong executorErrorCount = new AtomicLong(0);
  private final AtomicLong interruptedCount = new AtomicLong(0);
  private final AtomicLong finaliseErrorCount = new AtomicLong(0);
  private final AtomicLong reapedCount = new AtomicLong(0);
  private final AtomicLong lastPollEpochMillis = new AtomicLong(0);
  private final MeterRegistry meterRegistry;
  private final Counter ssrfBlockedCounter;

  private Semaphore permits;
  private ExecutorService executionPool;
  private Thread dispatcherThread;
  private Thread reaperThread;

  public DeliveryWorkerCoordinator(
      DeliveryClaimService claimService,
      DeliveryExecutor executor,
      DeliveryFinaliser finaliser,
      DeliveryReaper reaper,
      DeliveryWorkerProperties properties) {
    this(claimService, executor, finaliser, reaper, properties, null);
  }

  public DeliveryWorkerCoordinator(
      DeliveryClaimService claimService,
      DeliveryExecutor executor,
      DeliveryFinaliser finaliser,
      DeliveryReaper reaper,
      DeliveryWorkerProperties properties,
      MeterRegistry meterRegistry) {
    this.claimService = Objects.requireNonNull(claimService, "claimService");
    this.finaliser = Objects.requireNonNull(finaliser, "finaliser");
    this.reaper = Objects.requireNonNull(reaper, "reaper");
    this.properties = Objects.requireNonNull(properties, "properties");
    if (Boolean.TRUE.equals(properties.enabled()) && executor == null) {
      throw new IllegalStateException(
          "vouchwire.delivery.worker.enabled=true requires a DeliveryExecutor bean;"
              + " outbound transport is not configured.");
    }
    this.executor = executor;
    this.meterRegistry = meterRegistry;
    if (meterRegistry != null) {
      Gauge.builder(
              "vouchwire_worker_heartbeat_timestamp_seconds",
              lastPollEpochMillis,
              v -> v.get() / 1000.0d)
          .description("Epoch seconds of the most recent delivery worker poll iteration")
          .register(meterRegistry);
      this.ssrfBlockedCounter =
          Counter.builder("vouchwire_worker_ssrf_blocked_total")
              .description("Total outbound deliveries blocked by SSRF policy")
              .register(meterRegistry);
    } else {
      this.ssrfBlockedCounter = null;
    }
  }

  @Override
  public boolean isAutoStartup() {
    return Boolean.TRUE.equals(properties.enabled());
  }

  @Override
  public void start() {
    synchronized (lifecycleLock) {
      if (!Boolean.TRUE.equals(properties.enabled())) {
        log.atInfo().log("delivery.worker.disabled");
        return;
      }
      if (executor == null) {
        throw new IllegalStateException(
            "vouchwire.delivery.worker.enabled=true requires a DeliveryExecutor bean;"
                + " outbound transport is not configured.");
      }
      if (running.get()) {
        return;
      }
      int concurrency = properties.concurrency();
      this.permits = new Semaphore(concurrency);
      AtomicInteger threadSeq = new AtomicInteger(0);
      this.executionPool =
          Executors.newFixedThreadPool(
              concurrency,
              task -> {
                Thread thread =
                    new Thread(task, "vouchwire-delivery-worker-" + threadSeq.incrementAndGet());
                thread.setDaemon(false);
                return thread;
              });
      running.set(true);

      this.dispatcherThread = new Thread(this::dispatchLoop, "vouchwire-delivery-dispatcher");
      this.dispatcherThread.setDaemon(false);
      this.dispatcherThread.start();

      this.reaperThread = new Thread(this::reapLoop, "vouchwire-delivery-reaper");
      this.reaperThread.setDaemon(false);
      this.reaperThread.start();

      log.atInfo()
          .addKeyValue("concurrency", concurrency)
          .addKeyValue("pollIntervalMs", properties.pollInterval().toMillis())
          .addKeyValue("reapIntervalMs", properties.reapInterval().toMillis())
          .addKeyValue("reapBatchSize", properties.reapBatchSize())
          .addKeyValue("shutdownTimeoutMs", properties.shutdownTimeout().toMillis())
          .log("delivery.worker.started");
    }
  }

  @Override
  public void stop() {
    synchronized (lifecycleLock) {
      if (!running.compareAndSet(true, false)) {
        return;
      }
      log.atInfo()
          .addKeyValue("inFlight", inFlight.get())
          .addKeyValue("shutdownTimeoutMs", properties.shutdownTimeout().toMillis())
          .log("delivery.worker.stopping");

      if (dispatcherThread != null) {
        dispatcherThread.interrupt();
      }
      if (reaperThread != null) {
        reaperThread.interrupt();
      }

      long deadlineNanos = System.nanoTime() + properties.shutdownTimeout().toNanos();
      joinQuietly(dispatcherThread, remainingMillis(deadlineNanos));
      joinQuietly(reaperThread, remainingMillis(deadlineNanos));

      if (executionPool != null) {
        executionPool.shutdown();
        long remainingMillis = remainingMillis(deadlineNanos);
        boolean drained = false;
        try {
          drained = executionPool.awaitTermination(remainingMillis, TimeUnit.MILLISECONDS);
        } catch (InterruptedException interrupted) {
          Thread.currentThread().interrupt();
        }
        if (!drained) {
          log.atWarn()
              .addKeyValue("inFlight", inFlight.get())
              .log("delivery.worker.shutdown_forced");
          if (executor instanceof OutboundHttpDeliveryExecutor outbound) {
            outbound.cancelInFlightRequests();
          }
          executionPool.shutdownNow();
          try {
            executionPool.awaitTermination(1_000L, TimeUnit.MILLISECONDS);
          } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
          }
        }
      }

      MetricsSnapshot snap = snapshot();
      log.atInfo()
          .addKeyValue("claimed", snap.claimed())
          .addKeyValue("applied", snap.applied())
          .addKeyValue("lateSends", snap.lateSends())
          .addKeyValue("executorErrors", snap.executorErrors())
          .addKeyValue("interrupted", snap.interrupted())
          .addKeyValue("finaliseErrors", snap.finaliseErrors())
          .addKeyValue("reaped", snap.reaped())
          .addKeyValue("inFlight", snap.inFlight())
          .log("delivery.worker.stopped");
    }
  }

  @Override
  public void stop(Runnable callback) {
    try {
      stop();
    } finally {
      callback.run();
    }
  }

  @Override
  public boolean isRunning() {
    return running.get();
  }

  public MetricsSnapshot snapshot() {
    return new MetricsSnapshot(
        claimedCount.get(),
        appliedCount.get(),
        lateSendCount.get(),
        executorErrorCount.get(),
        interruptedCount.get(),
        finaliseErrorCount.get(),
        reapedCount.get(),
        inFlight.get());
  }

  public long lastPollEpochMillis() {
    return lastPollEpochMillis.get();
  }

  public boolean isDispatcherHealthy(Duration maxStale) {
    if (!running.get()) {
      return false;
    }
    Thread dispatcher = this.dispatcherThread;
    if (dispatcher == null || !dispatcher.isAlive()) {
      return false;
    }
    long last = lastPollEpochMillis.get();
    return last > 0 && (System.currentTimeMillis() - last) <= maxStale.toMillis();
  }

  private void dispatchLoop() {
    long pollMillis = properties.pollInterval().toMillis();
    while (running.get() && !Thread.currentThread().isInterrupted()) {
      lastPollEpochMillis.set(System.currentTimeMillis());
      boolean acquired;
      try {
        acquired = permits.tryAcquire(pollMillis, TimeUnit.MILLISECONDS);
      } catch (InterruptedException interrupted) {
        break;
      }
      if (!acquired) {
        continue;
      }
      if (!running.get()) {
        permits.release();
        break;
      }

      Optional<ClaimedDelivery> claimed;
      try {
        claimed = claimService.claimNext();
      } catch (Exception ex) {
        permits.release();
        if (!running.get()) {
          break;
        }
        log.atError().setCause(ex).log("delivery.claim.failed");
        if (!sleepQuietly(pollMillis)) {
          break;
        }
        continue;
      }

      if (claimed.isEmpty()) {
        permits.release();
        if (!sleepQuietly(pollMillis)) {
          break;
        }
        continue;
      }

      ClaimedDelivery delivery = claimed.get();
      claimedCount.incrementAndGet();
      inFlight.incrementAndGet();
      try {
        executionPool.submit(() -> runDelivery(delivery));
      } catch (RejectedExecutionException rejected) {
        inFlight.decrementAndGet();
        permits.release();
        log.atWarn()
            .addKeyValue("deliveryId", delivery.deliveryId())
            .addKeyValue("claimVersion", delivery.claimVersion())
            .log("delivery.dispatch.rejected");
        break;
      }
    }
  }

  private void runDelivery(ClaimedDelivery delivery) {
    long startNanos = System.nanoTime();
    MDC.put("deliveryId", delivery.deliveryId().toString());
    MDC.put("workspaceId", delivery.workspaceId().toString());
    MDC.put("applicationId", delivery.applicationId().toString());
    MDC.put("claimVersion", Integer.toString(delivery.claimVersion()));
    MDC.put("attemptNumber", Integer.toString(delivery.attemptNumber()));
    try {
      if (!running.get() && Thread.currentThread().isInterrupted()) {
        interruptedCount.incrementAndGet();
        log.atWarn()
            .addKeyValue("deliveryId", delivery.deliveryId())
            .addKeyValue("claimVersion", delivery.claimVersion())
            .log("delivery.attempt.cancelled_before_execution");
        return;
      }

      log.atInfo()
          .addKeyValue("deliveryId", delivery.deliveryId())
          .addKeyValue("eventId", delivery.eventId())
          .addKeyValue("endpointId", delivery.endpointId())
          .addKeyValue("claimVersion", delivery.claimVersion())
          .addKeyValue("attemptNumber", delivery.attemptNumber())
          .log("delivery.attempt.started");

      DeliveryResult result;
      try {
        result =
            Objects.requireNonNull(
                executor.execute(delivery),
                "DeliveryExecutor must return a non-null DeliveryResult");
      } catch (Exception ex) {
        if (Thread.currentThread().isInterrupted() || !running.get() && hasInterruptedCause(ex)) {
          Thread.currentThread().interrupt();
          interruptedCount.incrementAndGet();
          log.atWarn()
              .addKeyValue("deliveryId", delivery.deliveryId())
              .addKeyValue("claimVersion", delivery.claimVersion())
              .log("delivery.attempt.interrupted");
          return;
        }
        int elapsedMs = elapsedMillis(startNanos);
        executorErrorCount.incrementAndGet();
        log.atError()
            .addKeyValue("deliveryId", delivery.deliveryId())
            .addKeyValue("claimVersion", delivery.claimVersion())
            .addKeyValue("latencyMs", elapsedMs)
            .setCause(ex)
            .log("delivery.attempt.executor_error");
        result = DeliveryResult.failure(null, elapsedMs, EXECUTOR_ERROR);
      }

      if (Thread.currentThread().isInterrupted()) {
        interruptedCount.incrementAndGet();
        log.atWarn()
            .addKeyValue("deliveryId", delivery.deliveryId())
            .addKeyValue("claimVersion", delivery.claimVersion())
            .log("delivery.attempt.interrupted_before_finalisation");
        return;
      }

      try {
        DeliveryFinaliser.Result finaliseResult = finaliser.finalise(delivery, result);
        if (meterRegistry != null) {
          String outcomeTag =
              finaliseResult == DeliveryFinaliser.Result.LATE_SEND
                  ? "LATE_SEND"
                  : (result.success() ? "SUCCEEDED" : "FAILED");
          String errorCatTag = result.errorCategory() != null ? result.errorCategory() : "NONE";
          meterRegistry
              .counter(
                  "vouchwire_worker_deliveries_total",
                  "outcome",
                  outcomeTag,
                  "error_category",
                  errorCatTag)
              .increment();
          if ("SSRF_BLOCKED".equals(result.errorCategory()) && ssrfBlockedCounter != null) {
            ssrfBlockedCounter.increment();
          }
        }
        if (finaliseResult == DeliveryFinaliser.Result.LATE_SEND) {
          lateSendCount.incrementAndGet();
          log.atWarn()
              .addKeyValue("deliveryId", delivery.deliveryId())
              .addKeyValue("claimVersion", delivery.claimVersion())
              .addKeyValue("attemptNumber", delivery.attemptNumber())
              .addKeyValue("success", result.success())
              .addKeyValue("statusCode", result.statusCode())
              .addKeyValue("latencyMs", result.latencyMs())
              .addKeyValue("errorCategory", result.errorCategory())
              .log("delivery.attempt.late_send");
        } else {
          appliedCount.incrementAndGet();
          log.atInfo()
              .addKeyValue("deliveryId", delivery.deliveryId())
              .addKeyValue("claimVersion", delivery.claimVersion())
              .addKeyValue("attemptNumber", delivery.attemptNumber())
              .addKeyValue("success", result.success())
              .addKeyValue("statusCode", result.statusCode())
              .addKeyValue("latencyMs", result.latencyMs())
              .addKeyValue("errorCategory", result.errorCategory())
              .log("delivery.attempt.finalised");
        }
      } catch (Exception ex) {
        finaliseErrorCount.incrementAndGet();
        log.atError()
            .addKeyValue("deliveryId", delivery.deliveryId())
            .addKeyValue("claimVersion", delivery.claimVersion())
            .setCause(ex)
            .log("delivery.attempt.finalise_failed");
      }
    } finally {
      MDC.remove("attemptNumber");
      MDC.remove("claimVersion");
      MDC.remove("applicationId");
      MDC.remove("workspaceId");
      MDC.remove("deliveryId");
      inFlight.decrementAndGet();
      permits.release();
    }
  }

  private void reapLoop() {
    long reapMillis = properties.reapInterval().toMillis();
    int batchSize = properties.reapBatchSize();
    while (running.get() && !Thread.currentThread().isInterrupted()) {
      if (!sleepQuietly(reapMillis)) {
        break;
      }
      if (!running.get()) {
        break;
      }
      try {
        int swept = reaper.reapExpiredLeases(batchSize);
        if (swept > 0) {
          reapedCount.addAndGet(swept);
          log.atInfo().addKeyValue("reapedCount", swept).log("delivery.reaper.swept");
        }
      } catch (Exception ex) {
        if (!running.get()) {
          break;
        }
        log.atError().setCause(ex).log("delivery.reaper.failed");
      }
    }
  }

  private boolean sleepQuietly(long millis) {
    try {
      Thread.sleep(millis);
      return true;
    } catch (InterruptedException interrupted) {
      return false;
    }
  }

  private static long remainingMillis(long deadlineNanos) {
    return Math.max(1L, TimeUnit.NANOSECONDS.toMillis(deadlineNanos - System.nanoTime()));
  }

  private static void joinQuietly(Thread thread, long timeoutMillis) {
    if (thread == null) {
      return;
    }
    try {
      thread.join(Math.max(1L, timeoutMillis));
    } catch (InterruptedException interrupted) {
      Thread.currentThread().interrupt();
    }
  }

  private static boolean hasInterruptedCause(Throwable error) {
    for (Throwable current = error; current != null; current = current.getCause()) {
      if (current instanceof InterruptedException) {
        return true;
      }
    }
    return false;
  }

  private static int elapsedMillis(long startNanos) {
    long elapsed = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startNanos);
    return (int) Math.min(Integer.MAX_VALUE, Math.max(0L, elapsed));
  }
}

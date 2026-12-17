package dev.vouchwire.api.shared.db;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.vouchwire.api.shared.api.ApiException;
import java.sql.SQLException;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.dao.CannotAcquireLockException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DeadlockLoserDataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.UncategorizedSQLException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.springframework.transaction.support.TransactionSynchronizationManager;

class TransactionRetryExecutorTest {

  private static PlatformTransactionManager stubTxManager(
      AtomicInteger rollbacks, AtomicInteger commits) {
    return new PlatformTransactionManager() {
      @Override
      public TransactionStatus getTransaction(TransactionDefinition definition) {
        assertThat(definition.getPropagationBehavior())
            .isEqualTo(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        return new SimpleTransactionStatus();
      }

      @Override
      public void commit(TransactionStatus status) {
        commits.incrementAndGet();
      }

      @Override
      public void rollback(TransactionStatus status) {
        rollbacks.incrementAndGet();
      }
    };
  }

  @Test
  void retriesDeadlock40P01InFreshTransactionsUpToMaxAttemptsAndSucceeds() {
    AtomicInteger commits = new AtomicInteger();
    AtomicInteger rollbacks = new AtomicInteger();
    AtomicInteger attempts = new AtomicInteger();
    AtomicInteger pauses = new AtomicInteger();
    TransactionRetryExecutor executor =
        new TransactionRetryExecutor(stubTxManager(rollbacks, commits));

    String result =
        executor.execute(
            () -> {
              if (attempts.incrementAndGet() < 3) {
                throw new DeadlockLoserDataAccessException(
                    "deadlock", new SQLException("deadlock detected", "40P01"));
              }
              return "ok";
            },
            pauses::incrementAndGet);

    assertThat(result).isEqualTo("ok");
    assertThat(attempts.get()).isEqualTo(3);
    assertThat(rollbacks.get()).isEqualTo(2);
    assertThat(commits.get()).isEqualTo(1);
    assertThat(pauses.get()).isEqualTo(2);
  }

  @Test
  void exhaustsDeadlockRetriesAndMapsToConflict409() {
    AtomicInteger commits = new AtomicInteger();
    AtomicInteger rollbacks = new AtomicInteger();
    AtomicInteger attempts = new AtomicInteger();
    TransactionRetryExecutor executor =
        new TransactionRetryExecutor(stubTxManager(rollbacks, commits));

    assertThatThrownBy(
            () ->
                executor.execute(
                    () -> {
                      attempts.incrementAndGet();
                      throw new UncategorizedSQLException(
                          "deadlock", "SELECT 1", new SQLException("deadlock", "40P01"));
                    },
                    () -> {}))
        .isInstanceOf(ApiException.class)
        .satisfies(
            ex -> {
              ApiException api = (ApiException) ex;
              assertThat(api.status()).isEqualTo(HttpStatus.CONFLICT);
              assertThat(api.code()).isEqualTo("CONCURRENT_MODIFICATION");
            });

    assertThat(attempts.get()).isEqualTo(3);
    assertThat(rollbacks.get()).isEqualTo(3);
    assertThat(commits.get()).isZero();
  }

  @Test
  void neverRetriesNonDeadlockIntegrityOrDomainFailures() {
    AtomicInteger commits = new AtomicInteger();
    AtomicInteger rollbacks = new AtomicInteger();
    AtomicInteger attempts = new AtomicInteger();
    TransactionRetryExecutor executor =
        new TransactionRetryExecutor(stubTxManager(rollbacks, commits));

    assertThatThrownBy(
            () ->
                executor.execute(
                    () -> {
                      attempts.incrementAndGet();
                      throw new DataIntegrityViolationException(
                          "unique violation", new SQLException("dup", "23505"));
                    },
                    () -> {}))
        .isInstanceOf(DataIntegrityViolationException.class);
    assertThat(attempts.get()).isEqualTo(1);

    attempts.set(0);
    assertThatThrownBy(
            () ->
                executor.execute(
                    () -> {
                      attempts.incrementAndGet();
                      throw ApiException.conflict("ENDPOINT_DELETED", "deleted");
                    },
                    () -> {}))
        .isInstanceOf(ApiException.class);
    assertThat(attempts.get()).isEqualTo(1);

    // Non-40P01 lock errors (e.g., 55P03 NOWAIT/lock timeout) are NOT treated as 40P01 deadlock.
    attempts.set(0);
    assertThatThrownBy(
            () ->
                executor.execute(
                    () -> {
                      attempts.incrementAndGet();
                      throw new CannotAcquireLockException(
                          "lock timeout", new SQLException("lock not available", "55P03"));
                    },
                    () -> {}))
        .isInstanceOf(CannotAcquireLockException.class);
    assertThat(attempts.get()).isEqualTo(1);
  }

  @Test
  void rejectsExecutionInsideAnActiveOuterTransaction() {
    AtomicInteger commits = new AtomicInteger();
    AtomicInteger rollbacks = new AtomicInteger();
    TransactionRetryExecutor executor =
        new TransactionRetryExecutor(stubTxManager(rollbacks, commits));

    TransactionSynchronizationManager.setActualTransactionActive(true);
    try {
      assertThatThrownBy(() -> executor.execute(() -> "nope", () -> {}))
          .isInstanceOf(IllegalStateException.class)
          .hasMessageContaining("active transaction");
    } finally {
      TransactionSynchronizationManager.setActualTransactionActive(false);
    }
  }
}

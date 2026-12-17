package dev.vouchwire.api.shared.db;

import dev.vouchwire.api.shared.api.ApiException;
import java.sql.SQLException;
import java.util.Objects;
import java.util.concurrent.ThreadLocalRandom;
import java.util.function.Supplier;
import org.springframework.dao.CannotAcquireLockException;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.PessimisticLockingFailureException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Executes explicitly idempotent database operations in isolated {@code REQUIRES_NEW} transactions
 * with bounded retries on PostgreSQL deadlocks ({@code SQLSTATE 40P01}). Never executes inside an
 * active or rollback-only outer transaction.
 */
@Component
public class TransactionRetryExecutor {

  static final int MAX_ATTEMPTS = 3;
  private static final int MIN_BACKOFF_MS = 15;
  private static final int MAX_BACKOFF_MS = 60;
  private static final String POSTGRES_DEADLOCK_SQLSTATE = "40P01";

  private final TransactionTemplate requiresNewTemplate;

  public TransactionRetryExecutor(PlatformTransactionManager transactionManager) {
    Objects.requireNonNull(transactionManager, "transactionManager");
    TransactionTemplate template = new TransactionTemplate(transactionManager);
    template.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    this.requiresNewTemplate = template;
  }

  public <T> T execute(Supplier<T> action) {
    return execute(action, TransactionRetryExecutor::sleepJittered);
  }

  <T> T execute(Supplier<T> action, Runnable backoffPause) {
    Objects.requireNonNull(action, "action");
    Objects.requireNonNull(backoffPause, "backoffPause");
    if (TransactionSynchronizationManager.isActualTransactionActive()) {
      throw new IllegalStateException(
          "TransactionRetryExecutor cannot run inside an already active transaction");
    }

    for (int attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        return requiresNewTemplate.execute(status -> action.get());
      } catch (DataAccessException ex) {
        if (!isDeadlock(ex)) {
          throw ex;
        }
        if (attempt >= MAX_ATTEMPTS) {
          throw ApiException.conflict(
              "CONCURRENT_MODIFICATION",
              "The operation conflicted with a concurrent update. Please try again.");
        }
        backoffPause.run();
      }
    }
    throw ApiException.conflict(
        "CONCURRENT_MODIFICATION",
        "The operation conflicted with a concurrent update. Please try again.");
  }

  static boolean isDeadlock(Throwable throwable) {
    for (Throwable current = throwable; current != null; current = current.getCause()) {
      if (current instanceof PessimisticLockingFailureException
          || current instanceof CannotAcquireLockException) {
        // Confirm SQLSTATE if an underlying SQLException exists; treat lock-failure wrappers
        // without another non-40P01 SQLState as retryable deadlock candidates.
        SQLException sqlEx = findSqlException(current);
        return sqlEx == null || POSTGRES_DEADLOCK_SQLSTATE.equals(sqlEx.getSQLState());
      }
      if (current instanceof SQLException sql
          && POSTGRES_DEADLOCK_SQLSTATE.equals(sql.getSQLState())) {
        return true;
      }
    }
    return false;
  }

  private static SQLException findSqlException(Throwable throwable) {
    for (Throwable current = throwable; current != null; current = current.getCause()) {
      if (current instanceof SQLException sql && sql.getSQLState() != null) {
        return sql;
      }
    }
    return null;
  }

  private static void sleepJittered() {
    int delayMs = ThreadLocalRandom.current().nextInt(MIN_BACKOFF_MS, MAX_BACKOFF_MS + 1);
    try {
      Thread.sleep(delayMs);
    } catch (InterruptedException interrupted) {
      Thread.currentThread().interrupt();
      throw ApiException.conflict(
          "CONCURRENT_MODIFICATION",
          "The operation was interrupted while retrying a concurrent update.");
    }
  }
}

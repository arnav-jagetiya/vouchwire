package dev.vouchwire.demo.seeder;

import dev.vouchwire.core.security.SecretCipher;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

/**
 * Deterministic synthetic demo dataset builder for Vouchwire (Meridian Commerce Sandbox + isolated
 * tenant Private Ledger Corp). Exercises real schema constraints, SecretCipher encryption, and
 * append-only tables while never committing static demo credentials or plaintext secrets.
 */
public class DemoSeederService {

  public record SeedResult(boolean skipped, int workspacesSeeded, int deliveriesSeeded) {}

  private final JdbcTemplate jdbc;
  private final SecretCipher secretCipher;
  private final boolean demoEnabled;
  private final String demoUserPassword;

  public DemoSeederService(
      JdbcTemplate jdbc,
      SecretCipher secretCipher,
      boolean demoEnabled,
      String demoUserPassword) {
    this.jdbc = jdbc;
    this.secretCipher = secretCipher;
    this.demoEnabled = demoEnabled;
    this.demoUserPassword = demoUserPassword;
  }

  public SeedResult seed(boolean resetFirst) {
    String dbName = jdbc.queryForObject("SELECT current_database()", String.class);
    DemoEnvironmentGuard.verifySafeToOperate(demoEnabled, demoUserPassword, dbName);

    if (resetFirst) {
      jdbc.execute(
          """
          TRUNCATE TABLE
            nexora.delivery_attempt,
            nexora.delivery,
            nexora.event_idempotency,
            nexora.event,
            nexora.subscription,
            nexora.endpoint_secret,
            nexora.endpoint,
            nexora.api_key,
            nexora.audit_event,
            nexora.application,
            nexora.workspace_member,
            nexora.user_session,
            nexora.workspace,
            nexora.user_account
          RESTART IDENTITY CASCADE
          """);
    } else {
      Integer existing =
          jdbc.queryForObject(
              "SELECT count(*) FROM nexora.workspace WHERE id = ?",
              Integer.class,
              DemoSeedIds.WS_MERIDIAN);
      if (existing != null && existing > 0) {
        return new SeedResult(true, 0, 0);
      }
    }

    Instant now = Instant.now().truncatedTo(ChronoUnit.SECONDS);
    String passwordHash = new BCryptPasswordEncoder(12).encode(demoUserPassword);

    // 1. Personas (Owner, Maintainer, Viewer, Cross-Tenant Owner)
    insertUser(DemoSeedIds.USER_OWNER, "demo_owner", "Elena Vance", passwordHash);
    insertUser(DemoSeedIds.USER_MAINTAINER, "demo_maintainer", "Marcus Chen", passwordHash);
    insertUser(DemoSeedIds.USER_VIEWER, "demo_viewer", "Priya Nair", passwordHash);
    insertUser(DemoSeedIds.USER_ISOLATED, "isolated_owner", "David Okafor", passwordHash);

    // 2. Workspaces & Memberships (assert_workspace_has_owner constraint respected immediately)
    insertWorkspace(
        DemoSeedIds.WS_MERIDIAN,
        "Meridian Commerce Sandbox",
        "meridian-commerce-sandbox",
        DemoSeedIds.USER_OWNER);
    insertMember(DemoSeedIds.WS_MERIDIAN, DemoSeedIds.USER_OWNER, "OWNER");
    insertMember(DemoSeedIds.WS_MERIDIAN, DemoSeedIds.USER_MAINTAINER, "MAINTAINER");
    insertMember(DemoSeedIds.WS_MERIDIAN, DemoSeedIds.USER_VIEWER, "VIEWER");

    insertWorkspace(
        DemoSeedIds.WS_ISOLATED,
        "Private Ledger Corp",
        "private-ledger-corp",
        DemoSeedIds.USER_ISOLATED);
    insertMember(DemoSeedIds.WS_ISOLATED, DemoSeedIds.USER_ISOLATED, "OWNER");

    // 3. Applications
    insertApplication(
        DemoSeedIds.APP_BILLING, DemoSeedIds.WS_MERIDIAN, "Billing Engine", "billing-engine");
    insertApplication(
        DemoSeedIds.APP_IDENTITY, DemoSeedIds.WS_MERIDIAN, "Identity Webhooks", "identity-webhooks");
    insertApplication(
        DemoSeedIds.APP_TREASURY, DemoSeedIds.WS_ISOLATED, "Treasury Core", "treasury-core");

    // 4. Endpoints (Meridian + Private Ledger)
    insertEndpoint(
        DemoSeedIds.EP_BILLING_PRIMARY,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        "Billing Primary Receiver",
        "https://receiver.vouchwire.test/hooks/ok",
        "ACTIVE",
        null,
        DemoSeedIds.USER_OWNER);
    insertEndpoint(
        DemoSeedIds.EP_BILLING_FLAKY,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        "Flaky Ledger Sync",
        "https://receiver.vouchwire.test/hooks/flaky",
        "ACTIVE",
        null,
        DemoSeedIds.USER_MAINTAINER);
    insertEndpoint(
        DemoSeedIds.EP_BILLING_LEGACY_410,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        "Legacy Billing Callback",
        "https://receiver.vouchwire.test/hooks/gone",
        "DISABLED",
        "HTTP_410",
        DemoSeedIds.USER_OWNER);
    insertEndpoint(
        DemoSeedIds.EP_BILLING_SSRF_MIRROR,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        "Unverified Metadata Mirror",
        "https://169.254.169.254/latest/meta-data",
        "DISABLED",
        "SECURITY",
        DemoSeedIds.USER_OWNER);
    insertEndpoint(
        DemoSeedIds.EP_BILLING_DECOMMISSION,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        "Decommissioning Hook",
        "https://receiver.vouchwire.test/hooks/gone",
        "ACTIVE",
        null,
        DemoSeedIds.USER_MAINTAINER);

    insertEndpoint(
        DemoSeedIds.EP_IDENTITY_SINK,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_IDENTITY,
        "Identity Event Sink",
        "https://receiver.vouchwire.test/hooks/ok",
        "ACTIVE",
        null,
        DemoSeedIds.USER_OWNER);
    insertEndpoint(
        DemoSeedIds.EP_IDENTITY_TIMEOUT,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_IDENTITY,
        "Slow Timeout Receiver",
        "https://receiver.vouchwire.test/hooks/timeout",
        "PAUSED",
        null,
        DemoSeedIds.USER_MAINTAINER);

    insertEndpoint(
        DemoSeedIds.EP_TREASURY_VAULT,
        DemoSeedIds.WS_ISOLATED,
        DemoSeedIds.APP_TREASURY,
        "Treasury Settlement Sink",
        "https://receiver.vouchwire.test/hooks/ok",
        "ACTIVE",
        null,
        DemoSeedIds.USER_ISOLATED);

    // 5. Subscriptions (keep live fanout predictable cleanly!)
    insertSubscription(
        DemoSeedIds.uuid(5, 1),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        DemoSeedIds.EP_BILLING_PRIMARY,
        "invoice.paid");
    insertSubscription(
        DemoSeedIds.uuid(5, 2),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        DemoSeedIds.EP_BILLING_PRIMARY,
        "order.created");
    insertSubscription(
        DemoSeedIds.uuid(5, 3),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        DemoSeedIds.EP_BILLING_FLAKY,
        "subscription.renewed");
    insertSubscription(
        DemoSeedIds.uuid(5, 4),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        DemoSeedIds.EP_BILLING_FLAKY,
        "payout.settled");
    insertSubscription(
        DemoSeedIds.uuid(5, 5),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        DemoSeedIds.EP_BILLING_DECOMMISSION,
        "decommission.test");
    insertSubscription(
        DemoSeedIds.uuid(5, 6),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_IDENTITY,
        DemoSeedIds.EP_IDENTITY_SINK,
        "user.verified");

    // 6. Signing secrets encrypted via real SecretCipher (dual active secrets on Primary!)
    SecureRandom random = new SecureRandom();
    seedEndpointSecret(
        DemoSeedIds.uuid(6, 1),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        DemoSeedIds.EP_BILLING_PRIMARY,
        2,
        now.minus(14, ChronoUnit.DAYS),
        null,
        DemoSeedIds.USER_OWNER,
        random);
    seedEndpointSecret(
        DemoSeedIds.uuid(6, 2),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        DemoSeedIds.EP_BILLING_PRIMARY,
        3,
        now.minus(2, ChronoUnit.DAYS),
        null,
        DemoSeedIds.USER_OWNER,
        random);
    seedEndpointSecret(
        DemoSeedIds.uuid(6, 3),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        DemoSeedIds.EP_BILLING_PRIMARY,
        1,
        now.minus(30, ChronoUnit.DAYS),
        now.minus(14, ChronoUnit.DAYS),
        DemoSeedIds.USER_OWNER,
        random);

    seedEndpointSecret(
        DemoSeedIds.uuid(6, 4),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        DemoSeedIds.EP_BILLING_FLAKY,
        1,
        now.minus(7, ChronoUnit.DAYS),
        null,
        DemoSeedIds.USER_MAINTAINER,
        random);
    seedEndpointSecret(
        DemoSeedIds.uuid(6, 5),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        DemoSeedIds.EP_BILLING_LEGACY_410,
        1,
        now.minus(20, ChronoUnit.DAYS),
        null,
        DemoSeedIds.USER_OWNER,
        random);
    seedEndpointSecret(
        DemoSeedIds.uuid(6, 6),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        DemoSeedIds.EP_BILLING_SSRF_MIRROR,
        1,
        now.minus(10, ChronoUnit.DAYS),
        null,
        DemoSeedIds.USER_OWNER,
        random);
    seedEndpointSecret(
        DemoSeedIds.uuid(6, 7),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        DemoSeedIds.EP_BILLING_DECOMMISSION,
        1,
        now.minus(3, ChronoUnit.DAYS),
        null,
        DemoSeedIds.USER_MAINTAINER,
        random);
    seedEndpointSecret(
        DemoSeedIds.uuid(6, 8),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_IDENTITY,
        DemoSeedIds.EP_IDENTITY_SINK,
        1,
        now.minus(12, ChronoUnit.DAYS),
        null,
        DemoSeedIds.USER_OWNER,
        random);
    seedEndpointSecret(
        DemoSeedIds.uuid(6, 9),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_IDENTITY,
        DemoSeedIds.EP_IDENTITY_TIMEOUT,
        1,
        now.minus(5, ChronoUnit.DAYS),
        null,
        DemoSeedIds.USER_MAINTAINER,
        random);
    seedEndpointSecret(
        DemoSeedIds.uuid(6, 10),
        DemoSeedIds.WS_ISOLATED,
        DemoSeedIds.APP_TREASURY,
        DemoSeedIds.EP_TREASURY_VAULT,
        1,
        now.minus(9, ChronoUnit.DAYS),
        null,
        DemoSeedIds.USER_ISOLATED,
        random);

    // 7. Metadata-only API keys (random high-entropy hash; operators mint keys live via UI)
    insertApiKeyMetadata(
        DemoSeedIds.uuid(7, 1),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        "Billing Batch Producer",
        "vwk_live_merbill1",
        DemoSeedIds.USER_OWNER,
        now.minus(15, ChronoUnit.DAYS),
        random);
    insertApiKeyMetadata(
        DemoSeedIds.uuid(7, 2),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_IDENTITY,
        "Auth Pipeline Key",
        "vwk_live_merauth1",
        DemoSeedIds.USER_OWNER,
        now.minus(10, ChronoUnit.DAYS),
        random);

    int deliveriesSeeded = 0;

    // 8. Ten deterministic scenarios
    // Scenario 1: Successful delivery
    UUID evOk = DemoSeedIds.uuid(10, 1);
    UUID delOk = DemoSeedIds.uuid(20, 1);
    insertEvent(
        evOk,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        "invoice.paid",
        "application/json",
        now.minus(15, ChronoUnit.MINUTES),
        now.minus(15, ChronoUnit.MINUTES).plusSeconds(86400),
        "{\"type\":\"invoice.paid\",\"invoiceId\":\"inv_9481\",\"amountCents\":12400,\"currency\":\"USD\"}"
            .getBytes(StandardCharsets.UTF_8),
        null);
    insertDelivery(
        delOk,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        evOk,
        DemoSeedIds.EP_BILLING_PRIMARY,
        null,
        "SUCCEEDED",
        1,
        8,
        null,
        now.minus(15, ChronoUnit.MINUTES),
        1,
        null,
        null,
        200,
        38,
        null);
    insertAttempt(
        DemoSeedIds.uuid(30, 1),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delOk,
        1,
        1,
        now.minus(15, ChronoUnit.MINUTES),
        now.minus(15, ChronoUnit.MINUTES),
        "CLAIM_RESULT",
        null,
        null,
        null);
    insertAttempt(
        DemoSeedIds.uuid(30, 2),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delOk,
        1,
        1,
        now.minus(15, ChronoUnit.MINUTES),
        now.minus(15, ChronoUnit.MINUTES).plusMillis(38),
        "SUCCEEDED",
        200,
        38,
        null);
    deliveriesSeeded++;

    // Scenario 2: Transient HTTP 503 and 429 recovery -> SUCCEEDED on attempt 3
    UUID evFlaky = DemoSeedIds.uuid(10, 2);
    UUID delFlaky = DemoSeedIds.uuid(20, 2);
    insertEvent(
        evFlaky,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        "subscription.renewed",
        "application/json",
        now.minus(45, ChronoUnit.MINUTES),
        now.minus(45, ChronoUnit.MINUTES).plusSeconds(86400),
        "{\"type\":\"subscription.renewed\",\"subscriptionId\":\"sub_4412\",\"plan\":\"scale\"}"
            .getBytes(StandardCharsets.UTF_8),
        null);
    insertDelivery(
        delFlaky,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        evFlaky,
        DemoSeedIds.EP_BILLING_FLAKY,
        null,
        "SUCCEEDED",
        3,
        8,
        null,
        now.minus(43, ChronoUnit.MINUTES),
        3,
        null,
        null,
        200,
        44,
        null);
    insertAttempt(
        DemoSeedIds.uuid(30, 3),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delFlaky,
        1,
        1,
        now.minus(45, ChronoUnit.MINUTES),
        now.minus(45, ChronoUnit.MINUTES),
        "CLAIM_RESULT",
        null,
        null,
        null);
    insertAttempt(
        DemoSeedIds.uuid(30, 4),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delFlaky,
        1,
        1,
        now.minus(45, ChronoUnit.MINUTES),
        now.minus(45, ChronoUnit.MINUTES).plusMillis(112),
        "FAILED",
        503,
        112,
        "HTTP_503");
    insertAttempt(
        DemoSeedIds.uuid(30, 5),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delFlaky,
        2,
        2,
        now.minus(44, ChronoUnit.MINUTES),
        now.minus(44, ChronoUnit.MINUTES),
        "CLAIM_RESULT",
        null,
        null,
        null);
    insertAttempt(
        DemoSeedIds.uuid(30, 6),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delFlaky,
        2,
        2,
        now.minus(44, ChronoUnit.MINUTES),
        now.minus(44, ChronoUnit.MINUTES).plusMillis(85),
        "FAILED",
        429,
        85,
        "HTTP_429");
    insertAttempt(
        DemoSeedIds.uuid(30, 7),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delFlaky,
        3,
        3,
        now.minus(43, ChronoUnit.MINUTES),
        now.minus(43, ChronoUnit.MINUTES),
        "CLAIM_RESULT",
        null,
        null,
        null);
    insertAttempt(
        DemoSeedIds.uuid(30, 8),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delFlaky,
        3,
        3,
        now.minus(43, ChronoUnit.MINUTES),
        now.minus(43, ChronoUnit.MINUTES).plusMillis(44),
        "SUCCEEDED",
        200,
        44,
        null);
    deliveriesSeeded++;

    // Scenario 3: Lease expiry -> ABANDONED + fenced LATE_SEND on claim v1 -> SUCCEEDED on claim v2
    UUID evLease = DemoSeedIds.uuid(10, 3);
    UUID delLease = DemoSeedIds.uuid(20, 3);
    insertEvent(
        evLease,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        "invoice.payment_failed",
        "application/json",
        now.minus(65, ChronoUnit.MINUTES),
        now.minus(65, ChronoUnit.MINUTES).plusSeconds(86400),
        "{\"type\":\"invoice.payment_failed\",\"invoiceId\":\"inv_7820\",\"reason\":\"insufficient_funds\"}"
            .getBytes(StandardCharsets.UTF_8),
        null);
    insertDelivery(
        delLease,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        evLease,
        DemoSeedIds.EP_BILLING_FLAKY,
        null,
        "SUCCEEDED",
        2,
        8,
        null,
        now.minus(63, ChronoUnit.MINUTES),
        2,
        null,
        null,
        200,
        51,
        null);
    insertAttempt(
        DemoSeedIds.uuid(30, 9),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delLease,
        1,
        1,
        now.minus(65, ChronoUnit.MINUTES),
        now.minus(65, ChronoUnit.MINUTES),
        "CLAIM_RESULT",
        null,
        null,
        null);
    insertAttempt(
        DemoSeedIds.uuid(30, 10),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delLease,
        1,
        1,
        now.minus(65, ChronoUnit.MINUTES),
        now.minus(64, ChronoUnit.MINUTES),
        "ABANDONED",
        null,
        null,
        "LEASE_EXPIRED");
    insertAttempt(
        DemoSeedIds.uuid(30, 11),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delLease,
        1,
        1,
        now.minus(65, ChronoUnit.MINUTES),
        now.minus(63, ChronoUnit.MINUTES).minusSeconds(10),
        "LATE_SEND",
        504,
        65000,
        "LATE_RESULT_IGNORED");
    insertAttempt(
        DemoSeedIds.uuid(30, 12),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delLease,
        2,
        2,
        now.minus(63, ChronoUnit.MINUTES),
        now.minus(63, ChronoUnit.MINUTES),
        "CLAIM_RESULT",
        null,
        null,
        null);
    insertAttempt(
        DemoSeedIds.uuid(30, 13),
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delLease,
        2,
        2,
        now.minus(63, ChronoUnit.MINUTES),
        now.minus(63, ChronoUnit.MINUTES).plusMillis(51),
        "SUCCEEDED",
        200,
        51,
        null);
    deliveriesSeeded++;

    // Scenario 4: D0 -> D1 -> D2 Replay Lineage
    UUID evReplay = DemoSeedIds.uuid(10, 4);
    UUID d0 = DemoSeedIds.uuid(20, 4);
    UUID d1 = DemoSeedIds.uuid(20, 5);
    UUID d2 = DemoSeedIds.uuid(20, 6);
    insertEvent(
        evReplay,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        "payout.settled",
        "application/json",
        now.minus(3, ChronoUnit.HOURS),
        now.minus(3, ChronoUnit.HOURS).plusSeconds(86400),
        "{\"type\":\"payout.settled\",\"payoutId\":\"po_5091\",\"netAmountCents\":98250}"
            .getBytes(StandardCharsets.UTF_8),
        null);
    insertDelivery(
        d0,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        evReplay,
        DemoSeedIds.EP_BILLING_FLAKY,
        null,
        "FAILED",
        3,
        3,
        null,
        now.minus(3, ChronoUnit.HOURS),
        3,
        null,
        "ATTEMPTS_EXHAUSTED",
        500,
        142,
        "HTTP_500");
    insertClaimAndOutcome(
        31,
        14,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        d0,
        1,
        1,
        now.minus(3, ChronoUnit.HOURS),
        now.minus(3, ChronoUnit.HOURS).plusMillis(142),
        "FAILED",
        500,
        142,
        "HTTP_500");
    insertDelivery(
        d1,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        evReplay,
        DemoSeedIds.EP_BILLING_FLAKY,
        d0,
        "FAILED",
        2,
        2,
        null,
        now.minus(2, ChronoUnit.HOURS),
        2,
        null,
        "ATTEMPTS_EXHAUSTED",
        502,
        98,
        "HTTP_502");
    insertClaimAndOutcome(
        32,
        15,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        d1,
        1,
        1,
        now.minus(2, ChronoUnit.HOURS),
        now.minus(2, ChronoUnit.HOURS).plusMillis(98),
        "FAILED",
        502,
        98,
        "HTTP_502");
    insertDelivery(
        d2,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        evReplay,
        DemoSeedIds.EP_BILLING_FLAKY,
        d1,
        "SUCCEEDED",
        1,
        8,
        null,
        now.minus(30, ChronoUnit.MINUTES),
        1,
        null,
        null,
        200,
        33,
        null);
    insertClaimAndOutcome(
        33,
        16,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        d2,
        1,
        1,
        now.minus(30, ChronoUnit.MINUTES),
        now.minus(30, ChronoUnit.MINUTES).plusMillis(33),
        "SUCCEEDED",
        200,
        33,
        null);
    deliveriesSeeded += 3;

    // Scenario 5: Expired Retry Horizon (26h old event, 24h immutable horizon)
    UUID evHorizon = DemoSeedIds.uuid(10, 5);
    UUID delHorizon = DemoSeedIds.uuid(20, 7);
    Instant oldReceived = now.minus(26, ChronoUnit.HOURS);
    insertEvent(
        evHorizon,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        "ledger.archived",
        "application/json",
        oldReceived,
        oldReceived.plusSeconds(86400),
        "{\"type\":\"ledger.archived\",\"ledgerMonth\":\"2026-11\",\"status\":\"closed\"}"
            .getBytes(StandardCharsets.UTF_8),
        null);
    insertDelivery(
        delHorizon,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        evHorizon,
        DemoSeedIds.EP_BILLING_FLAKY,
        null,
        "FAILED",
        3,
        8,
        null,
        oldReceived.plus(23, ChronoUnit.HOURS),
        3,
        null,
        "RETRY_HORIZON_EXHAUSTED",
        504,
        10000,
        "RESPONSE_TIMEOUT");
    insertClaimAndOutcome(
        34,
        17,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delHorizon,
        1,
        1,
        oldReceived.plus(23, ChronoUnit.HOURS),
        oldReceived.plus(23, ChronoUnit.HOURS).plusSeconds(10),
        "FAILED",
        504,
        10000,
        "RESPONSE_TIMEOUT");
    deliveriesSeeded++;

    // Scenario 6: Scheduled Retry-Now candidate (PENDING with future next_attempt_at -> worker executes when Retry Now clicked!)
    UUID evRetryNow = DemoSeedIds.uuid(10, 6);
    UUID delRetryNow = DemoSeedIds.uuid(20, 8);
    insertEvent(
        evRetryNow,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        "settlement.delayed",
        "application/json",
        now.minus(20, ChronoUnit.MINUTES),
        now.minus(20, ChronoUnit.MINUTES).plusSeconds(86400),
        "{\"type\":\"settlement.delayed\",\"settlementId\":\"stl_3319\",\"holdMinutes\":240}"
            .getBytes(StandardCharsets.UTF_8),
        null);
    insertDelivery(
        delRetryNow,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        evRetryNow,
        DemoSeedIds.EP_BILLING_PRIMARY,
        null,
        "PENDING",
        2,
        8,
        now.plus(4, ChronoUnit.HOURS),
        now.minus(19, ChronoUnit.MINUTES),
        2,
        null,
        null,
        503,
        120,
        "HTTP_503");
    insertClaimAndOutcome(
        35,
        18,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delRetryNow,
        1,
        1,
        now.minus(20, ChronoUnit.MINUTES),
        now.minus(20, ChronoUnit.MINUTES).plusMillis(120),
        "FAILED",
        503,
        120,
        "HTTP_503");
    deliveriesSeeded++;

    // Scenario 7: Bounded Batch Replay candidates (2 FAILED HTTP_503 deliveries on active endpoint)
    UUID evBatch1 = DemoSeedIds.uuid(10, 7);
    UUID evBatch2 = DemoSeedIds.uuid(10, 8);
    UUID delBatch1 = DemoSeedIds.uuid(20, 9);
    UUID delBatch2 = DemoSeedIds.uuid(20, 10);
    insertEvent(
        evBatch1,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        "charge.disputed",
        "application/json",
        now.minus(25, ChronoUnit.MINUTES),
        now.minus(25, ChronoUnit.MINUTES).plusSeconds(86400),
        "{\"type\":\"charge.disputed\",\"chargeId\":\"ch_1101\",\"reason\":\"fraudulent\"}"
            .getBytes(StandardCharsets.UTF_8),
        null);
    insertEvent(
        evBatch2,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        "charge.disputed",
        "application/json",
        now.minus(24, ChronoUnit.MINUTES),
        now.minus(24, ChronoUnit.MINUTES).plusSeconds(86400),
        "{\"type\":\"charge.disputed\",\"chargeId\":\"ch_1102\",\"reason\":\"product_not_received\"}"
            .getBytes(StandardCharsets.UTF_8),
        null);
    insertDelivery(
        delBatch1,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        evBatch1,
        DemoSeedIds.EP_BILLING_PRIMARY,
        null,
        "FAILED",
        4,
        4,
        null,
        now.minus(25, ChronoUnit.MINUTES),
        4,
        null,
        "ATTEMPTS_EXHAUSTED",
        503,
        210,
        "HTTP_503");
    insertClaimAndOutcome(
        36,
        19,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delBatch1,
        1,
        1,
        now.minus(25, ChronoUnit.MINUTES),
        now.minus(25, ChronoUnit.MINUTES).plusMillis(210),
        "FAILED",
        503,
        210,
        "HTTP_503");
    insertDelivery(
        delBatch2,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        evBatch2,
        DemoSeedIds.EP_BILLING_PRIMARY,
        null,
        "FAILED",
        4,
        4,
        null,
        now.minus(24, ChronoUnit.MINUTES),
        4,
        null,
        "ATTEMPTS_EXHAUSTED",
        503,
        180,
        "HTTP_503");
    insertClaimAndOutcome(
        37,
        20,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delBatch2,
        1,
        1,
        now.minus(24, ChronoUnit.MINUTES),
        now.minus(24, ChronoUnit.MINUTES).plusMillis(180),
        "FAILED",
        503,
        180,
        "HTTP_503");
    deliveriesSeeded += 2;

    // Scenario 8: HTTP 410 Endpoint Auto-Disable
    UUID ev410 = DemoSeedIds.uuid(10, 9);
    UUID del410 = DemoSeedIds.uuid(20, 11);
    insertEvent(
        ev410,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        "invoice.legacy_sync",
        "application/json",
        now.minus(50, ChronoUnit.MINUTES),
        now.minus(50, ChronoUnit.MINUTES).plusSeconds(86400),
        "{\"type\":\"invoice.legacy_sync\",\"invoiceId\":\"inv_legacy_08\"}"
            .getBytes(StandardCharsets.UTF_8),
        null);
    insertDelivery(
        del410,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        ev410,
        DemoSeedIds.EP_BILLING_LEGACY_410,
        null,
        "FAILED",
        1,
        8,
        null,
        now.minus(50, ChronoUnit.MINUTES),
        1,
        null,
        "HTTP_410_ENDPOINT_DISABLED",
        410,
        29,
        "HTTP_410");
    insertClaimAndOutcome(
        38,
        21,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        del410,
        1,
        1,
        now.minus(50, ChronoUnit.MINUTES),
        now.minus(50, ChronoUnit.MINUTES).plusMillis(29),
        "FAILED",
        410,
        29,
        "HTTP_410");
    deliveriesSeeded++;

    // Scenario 9: SSRF Security Auto-Disable
    UUID evSsrf = DemoSeedIds.uuid(10, 10);
    UUID delSsrf = DemoSeedIds.uuid(20, 12);
    insertEvent(
        evSsrf,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        "audit.ssrf_probe",
        "application/json",
        now.minus(70, ChronoUnit.MINUTES),
        now.minus(70, ChronoUnit.MINUTES).plusSeconds(86400),
        "{\"type\":\"audit.ssrf_probe\",\"target\":\"cloud-metadata-blocked\"}"
            .getBytes(StandardCharsets.UTF_8),
        null);
    insertDelivery(
        delSsrf,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        evSsrf,
        DemoSeedIds.EP_BILLING_SSRF_MIRROR,
        null,
        "FAILED",
        1,
        8,
        null,
        now.minus(70, ChronoUnit.MINUTES),
        1,
        null,
        "SSRF_BLOCKED",
        null,
        3,
        "SSRF_BLOCKED");
    insertClaimAndOutcome(
        39,
        22,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_BILLING,
        delSsrf,
        1,
        1,
        now.minus(70, ChronoUnit.MINUTES),
        now.minus(70, ChronoUnit.MINUTES).plusMillis(3),
        "FAILED",
        null,
        3,
        "SSRF_BLOCKED");
    deliveriesSeeded++;

    // Scenario 10: Truncated (>64 KiB JSON), Binary (octet-stream), & Purged Payloads on Identity Webhooks
    UUID evTrunc = DemoSeedIds.uuid(10, 11);
    UUID delTrunc = DemoSeedIds.uuid(20, 13);
    byte[] largeJson = buildLargeJsonPayload(72 * 1024);
    insertEvent(
        evTrunc,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_IDENTITY,
        "snapshot.large_export",
        "application/json",
        now.minus(18, ChronoUnit.MINUTES),
        now.minus(18, ChronoUnit.MINUTES).plusSeconds(86400),
        largeJson,
        null);
    insertDelivery(
        delTrunc,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_IDENTITY,
        evTrunc,
        DemoSeedIds.EP_IDENTITY_SINK,
        null,
        "SUCCEEDED",
        1,
        8,
        null,
        now.minus(18, ChronoUnit.MINUTES),
        1,
        null,
        null,
        200,
        92,
        null);
    insertClaimAndOutcome(
        40,
        23,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_IDENTITY,
        delTrunc,
        1,
        1,
        now.minus(18, ChronoUnit.MINUTES),
        now.minus(18, ChronoUnit.MINUTES).plusMillis(92),
        "SUCCEEDED",
        200,
        92,
        null);
    deliveriesSeeded++;

    UUID evBinary = DemoSeedIds.uuid(10, 12);
    UUID delBinary = DemoSeedIds.uuid(20, 14);
    byte[] binaryBytes =
        new byte[] {
          (byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, (byte) 0xFE, (byte) 0xED, 0x00,
          0x01, 0x42, (byte) 0xFF
        };
    insertEvent(
        evBinary,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_IDENTITY,
        "archive.bundle_exported",
        "application/octet-stream",
        now.minus(14, ChronoUnit.MINUTES),
        now.minus(14, ChronoUnit.MINUTES).plusSeconds(86400),
        binaryBytes,
        null);
    insertDelivery(
        delBinary,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_IDENTITY,
        evBinary,
        DemoSeedIds.EP_IDENTITY_SINK,
        null,
        "SUCCEEDED",
        1,
        8,
        null,
        now.minus(14, ChronoUnit.MINUTES),
        1,
        null,
        null,
        200,
        40,
        null);
    insertClaimAndOutcome(
        41,
        24,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_IDENTITY,
        delBinary,
        1,
        1,
        now.minus(14, ChronoUnit.MINUTES),
        now.minus(14, ChronoUnit.MINUTES).plusMillis(40),
        "SUCCEEDED",
        200,
        40,
        null);
    deliveriesSeeded++;

    UUID evPurged = DemoSeedIds.uuid(10, 13);
    UUID delPurged = DemoSeedIds.uuid(20, 15);
    insertEventWithPurgedPayload(
        evPurged,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_IDENTITY,
        "compliance.erased",
        "application/json",
        now.minus(2, ChronoUnit.HOURS),
        now.minus(2, ChronoUnit.HOURS).plusSeconds(86400),
        512,
        sha256Hex("purged-gdpr-record".getBytes(StandardCharsets.UTF_8)),
        now.minus(30, ChronoUnit.MINUTES));
    insertDelivery(
        delPurged,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_IDENTITY,
        evPurged,
        DemoSeedIds.EP_IDENTITY_SINK,
        null,
        "SUCCEEDED",
        1,
        8,
        null,
        now.minus(2, ChronoUnit.HOURS),
        1,
        null,
        null,
        200,
        31,
        null);
    insertClaimAndOutcome(
        42,
        25,
        DemoSeedIds.WS_MERIDIAN,
        DemoSeedIds.APP_IDENTITY,
        delPurged,
        1,
        1,
        now.minus(2, ChronoUnit.HOURS),
        now.minus(2, ChronoUnit.HOURS).plusMillis(31),
        "SUCCEEDED",
        200,
        31,
        null);
    deliveriesSeeded++;

    // Cross-Tenant Isolated Event in Private Ledger Corp (verifies non-disclosure)
    UUID evIsolated = DemoSeedIds.uuid(10, 14);
    UUID delIsolated = DemoSeedIds.uuid(20, 16);
    insertEvent(
        evIsolated,
        DemoSeedIds.WS_ISOLATED,
        DemoSeedIds.APP_TREASURY,
        "treasury.settlement_closed",
        "application/json",
        now.minus(10, ChronoUnit.MINUTES),
        now.minus(10, ChronoUnit.MINUTES).plusSeconds(86400),
        "{\"type\":\"treasury.settlement_closed\",\"confidentialRef\":\"PL-99201\"}"
            .getBytes(StandardCharsets.UTF_8),
        null);
    insertDelivery(
        delIsolated,
        DemoSeedIds.WS_ISOLATED,
        DemoSeedIds.APP_TREASURY,
        evIsolated,
        DemoSeedIds.EP_TREASURY_VAULT,
        null,
        "SUCCEEDED",
        1,
        8,
        null,
        now.minus(10, ChronoUnit.MINUTES),
        1,
        null,
        null,
        200,
        27,
        null);
    deliveriesSeeded++;

    // 9. Audit Log entries (28 chronological entries in Meridian so cursor pagination & 25+ badge show live!)
    insertAudit(
        DemoSeedIds.WS_MERIDIAN,
        "SYSTEM",
        null,
        "endpoint.status.disabled",
        "endpoint",
        DemoSeedIds.EP_BILLING_SSRF_MIRROR,
        "{\"reason\":\"SECURITY\"}",
        now.minus(70, ChronoUnit.MINUTES));
    insertAudit(
        DemoSeedIds.WS_MERIDIAN,
        "SYSTEM",
        null,
        "endpoint.status.disabled",
        "endpoint",
        DemoSeedIds.EP_BILLING_LEGACY_410,
        "{\"reason\":\"HTTP_410\"}",
        now.minus(50, ChronoUnit.MINUTES));
    insertAudit(
        DemoSeedIds.WS_MERIDIAN,
        "USER",
        DemoSeedIds.USER_OWNER,
        "delivery.replayed",
        "delivery",
        d1,
        "{\"sourceDeliveryId\":\"" + d0 + "\"}",
        now.minus(2, ChronoUnit.HOURS));
    insertAudit(
        DemoSeedIds.WS_MERIDIAN,
        "USER",
        DemoSeedIds.USER_MAINTAINER,
        "delivery.replayed",
        "delivery",
        d2,
        "{\"sourceDeliveryId\":\"" + d1 + "\"}",
        now.minus(30, ChronoUnit.MINUTES));
    for (int i = 1; i <= 24; i++) {
      String action = i % 3 == 0 ? "subscription.created" : "endpoint.secret.rotated";
      UUID actor = i % 2 == 0 ? DemoSeedIds.USER_OWNER : DemoSeedIds.USER_MAINTAINER;
      insertAudit(
          DemoSeedIds.WS_MERIDIAN,
          "USER",
          actor,
          action,
          "endpoint",
          DemoSeedIds.EP_BILLING_PRIMARY,
          "{\"seedSeq\":" + i + "}",
          now.minus(3 + i, ChronoUnit.HOURS));
    }

    return new SeedResult(false, 2, deliveriesSeeded);
  }

  private void insertUser(UUID id, String username, String displayName, String passwordHash) {
    jdbc.update(
        """
        INSERT INTO nexora.user_account (id, username, display_name, password_hash)
        VALUES (?, ?, ?, ?)
        """,
        id,
        username,
        displayName,
        passwordHash);
  }

  private void insertWorkspace(UUID id, String name, String slug, UUID createdBy) {
    jdbc.update(
        """
        INSERT INTO nexora.workspace (id, name, slug, created_by)
        VALUES (?, ?, ?, ?)
        """,
        id,
        name,
        slug,
        createdBy);
  }

  private void insertMember(UUID workspaceId, UUID userId, String role) {
    jdbc.update(
        """
        INSERT INTO nexora.workspace_member (workspace_id, user_id, role)
        VALUES (?, ?, ?)
        """,
        workspaceId,
        userId,
        role);
  }

  private void insertApplication(UUID id, UUID workspaceId, String name, String slug) {
    jdbc.update(
        """
        INSERT INTO nexora.application (id, workspace_id, name, slug, enabled)
        VALUES (?, ?, ?, ?, true)
        """,
        id,
        workspaceId,
        name,
        slug);
  }

  private void insertEndpoint(
      UUID id,
      UUID workspaceId,
      UUID applicationId,
      String name,
      String url,
      String status,
      String disabledReason,
      UUID createdBy) {
    jdbc.update(
        """
        INSERT INTO nexora.endpoint
          (id, workspace_id, application_id, name, url, status, disabled_reason, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        id,
        workspaceId,
        applicationId,
        name,
        url,
        status,
        disabledReason,
        createdBy);
  }

  private void insertSubscription(
      UUID id, UUID workspaceId, UUID applicationId, UUID endpointId, String eventType) {
    jdbc.update(
        """
        INSERT INTO nexora.subscription (id, workspace_id, application_id, endpoint_id, event_type)
        VALUES (?, ?, ?, ?, ?)
        """,
        id,
        workspaceId,
        applicationId,
        endpointId,
        eventType);
  }

  private void seedEndpointSecret(
      UUID id,
      UUID workspaceId,
      UUID applicationId,
      UUID endpointId,
      int version,
      Instant createdAt,
      Instant retiredAt,
      UUID createdBy,
      SecureRandom random) {
    byte[] raw = new byte[24];
    random.nextBytes(raw);
    String plaintext = "whsec_" + Base64.getEncoder().encodeToString(raw);
    SecretCipher.Sealed sealed = secretCipher.seal(plaintext.getBytes(StandardCharsets.UTF_8));
    jdbc.update(
        """
        INSERT INTO nexora.endpoint_secret
          (id, workspace_id, application_id, endpoint_id, key_version, encryption_key_version,
           nonce, ciphertext, created_by, created_at, retired_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        id,
        workspaceId,
        applicationId,
        endpointId,
        version,
        sealed.keyVersion(),
        sealed.nonce(),
        sealed.ciphertext(),
        createdBy,
        Timestamp.from(createdAt),
        retiredAt == null ? null : Timestamp.from(retiredAt));
  }

  private void insertApiKeyMetadata(
      UUID id,
      UUID workspaceId,
      UUID applicationId,
      String name,
      String keyPrefix,
      UUID createdBy,
      Instant createdAt,
      SecureRandom random) {
    byte[] ephemeral = new byte[32];
    random.nextBytes(ephemeral);
    String digest = sha256Hex(ephemeral);
    jdbc.update(
        """
        INSERT INTO nexora.api_key
          (id, workspace_id, application_id, name, key_prefix, key_hash, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        id,
        workspaceId,
        applicationId,
        name,
        keyPrefix,
        digest,
        createdBy,
        Timestamp.from(createdAt));
  }

  private void insertEvent(
      UUID id,
      UUID workspaceId,
      UUID applicationId,
      String eventType,
      String contentType,
      Instant receivedAt,
      Instant retryHorizonAt,
      byte[] payload,
      Instant payloadPurgedAt) {
    jdbc.update(
        """
        INSERT INTO nexora.event
          (id, workspace_id, application_id, event_type, content_type, received_at,
           retry_horizon_at, payload_size_bytes, payload_sha256, payload, payload_purged_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        id,
        workspaceId,
        applicationId,
        eventType,
        contentType,
        Timestamp.from(receivedAt),
        Timestamp.from(retryHorizonAt),
        payload.length,
        sha256Hex(payload),
        payload,
        payloadPurgedAt == null ? null : Timestamp.from(payloadPurgedAt),
        Timestamp.from(receivedAt));
  }

  private void insertEventWithPurgedPayload(
      UUID id,
      UUID workspaceId,
      UUID applicationId,
      String eventType,
      String contentType,
      Instant receivedAt,
      Instant retryHorizonAt,
      int originalSizeBytes,
      String payloadSha256,
      Instant payloadPurgedAt) {
    jdbc.update(
        """
        INSERT INTO nexora.event
          (id, workspace_id, application_id, event_type, content_type, received_at,
           retry_horizon_at, payload_size_bytes, payload_sha256, payload, payload_purged_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
        """,
        id,
        workspaceId,
        applicationId,
        eventType,
        contentType,
        Timestamp.from(receivedAt),
        Timestamp.from(retryHorizonAt),
        originalSizeBytes,
        payloadSha256,
        Timestamp.from(payloadPurgedAt),
        Timestamp.from(receivedAt));
  }

  private void insertDelivery(
      UUID id,
      UUID workspaceId,
      UUID applicationId,
      UUID eventId,
      UUID endpointId,
      UUID replayOfDeliveryId,
      String status,
      int attemptCount,
      int maxAttempts,
      Instant nextAttemptAt,
      Instant claimedAt,
      int claimVersion,
      Instant leaseExpiresAt,
      String terminalReason,
      Integer lastStatusCode,
      Integer lastLatencyMs,
      String lastErrorCategory) {
    jdbc.update(
        """
        INSERT INTO nexora.delivery
          (id, workspace_id, application_id, event_id, endpoint_id, replay_of_delivery_id,
           status, attempt_count, max_attempts, next_attempt_at, claimed_at, claim_version,
           lease_expires_at, terminal_reason, last_status_code, last_latency_ms, last_error_category,
           created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        id,
        workspaceId,
        applicationId,
        eventId,
        endpointId,
        replayOfDeliveryId,
        status,
        attemptCount,
        maxAttempts,
        nextAttemptAt == null ? null : Timestamp.from(nextAttemptAt),
        claimedAt == null ? null : Timestamp.from(claimedAt),
        claimVersion,
        leaseExpiresAt == null ? null : Timestamp.from(leaseExpiresAt),
        terminalReason,
        lastStatusCode,
        lastLatencyMs,
        lastErrorCategory,
        Timestamp.from(claimedAt != null ? claimedAt : Instant.now()),
        Timestamp.from(claimedAt != null ? claimedAt : Instant.now()));
  }

  private void insertClaimAndOutcome(
      int claimSeq,
      int outcomeSeq,
      UUID workspaceId,
      UUID applicationId,
      UUID deliveryId,
      int attemptNumber,
      int claimVersion,
      Instant claimedAt,
      Instant finishedAt,
      String outcome,
      Integer statusCode,
      Integer latencyMs,
      String errorCategory) {
    insertAttempt(
        DemoSeedIds.uuid(30, claimSeq),
        workspaceId,
        applicationId,
        deliveryId,
        attemptNumber,
        claimVersion,
        claimedAt,
        claimedAt,
        "CLAIM_RESULT",
        null,
        null,
        null);
    insertAttempt(
        DemoSeedIds.uuid(30, outcomeSeq),
        workspaceId,
        applicationId,
        deliveryId,
        attemptNumber,
        claimVersion,
        claimedAt,
        finishedAt,
        outcome,
        statusCode,
        latencyMs,
        errorCategory);
  }

  private void insertAttempt(
      UUID id,
      UUID workspaceId,
      UUID applicationId,
      UUID deliveryId,
      int attemptNumber,
      int claimVersion,
      Instant claimedAt,
      Instant finishedAt,
      String outcome,
      Integer statusCode,
      Integer latencyMs,
      String errorCategory) {
    jdbc.update(
        """
        INSERT INTO nexora.delivery_attempt
          (id, workspace_id, application_id, delivery_id, attempt_number, claim_version,
           claimed_at, finished_at, outcome, status_code, latency_ms, error_category, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        id,
        workspaceId,
        applicationId,
        deliveryId,
        attemptNumber,
        claimVersion,
        Timestamp.from(claimedAt),
        finishedAt == null ? null : Timestamp.from(finishedAt),
        outcome,
        statusCode,
        latencyMs,
        errorCategory,
        Timestamp.from(claimedAt));
  }

  private void insertAudit(
      UUID workspaceId,
      String actorKind,
      UUID actorId,
      String action,
      String targetType,
      UUID targetId,
      String metadataJson,
      Instant createdAt) {
    jdbc.update(
        """
        INSERT INTO nexora.audit_event
          (workspace_id, actor_kind, actor_id, action, target_type, target_id, metadata, created_at)
        VALUES (?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?)
        """,
        workspaceId,
        actorKind,
        actorId,
        action,
        targetType,
        targetId,
        metadataJson,
        Timestamp.from(createdAt));
  }

  private static byte[] buildLargeJsonPayload(int targetSizeBytes) {
    StringBuilder sb = new StringBuilder(targetSizeBytes + 256);
    sb.append("{\"type\":\"snapshot.large_export\",\"records\":[");
    int idx = 0;
    while (sb.length() < targetSizeBytes - 64) {
      if (idx > 0) sb.append(',');
      sb.append("{\"id\":\"rec_").append(idx).append("\",\"checksum\":\"vouchwire-demo-row\"}");
      idx++;
    }
    sb.append("]}");
    return sb.toString().getBytes(StandardCharsets.UTF_8);
  }

  private static String sha256Hex(byte[] bytes) {
    try {
      byte[] digest = MessageDigest.getInstance("SHA-256").digest(bytes);
      StringBuilder hex = new StringBuilder(64);
      for (byte b : digest) {
        hex.append(Character.forDigit((b >> 4) & 0xF, 16));
        hex.append(Character.forDigit(b & 0xF, 16));
      }
      return hex.toString();
    } catch (NoSuchAlgorithmException ex) {
      throw new IllegalStateException("SHA-256 unavailable", ex);
    }
  }
}

package dev.vouchwire.api.identity;

import dev.vouchwire.api.session.SessionService;
import dev.vouchwire.api.shared.api.ApiException;
import dev.vouchwire.api.shared.security.RateLimitProperties;
import dev.vouchwire.api.shared.security.SlidingWindowRateLimiter;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Registration and credential login. The raw password is only ever seen here; storage holds a
 * bcrypt hash. Failed logins share one indistinguishable error so usernames are not enumerable.
 */
@Service
public class AuthService {

  private static final Logger log = LoggerFactory.getLogger(AuthService.class);

  public record LoginOutcome(UserAccount user, SessionService.IssuedSession session) {}

  private final UserRepository userRepository;
  private final PasswordEncoder passwordEncoder;
  private final SessionService sessionService;
  private final RateLimitProperties rateLimitProperties;
  private final SlidingWindowRateLimiter limiter;

  /**
   * A real bcrypt hash (computed at startup with the configured strength) compared against when the
   * username is unknown, so failed logins for missing accounts cost the same as failed logins for
   * existing ones and usernames cannot be enumerated by timing.
   */
  private final String dummyPasswordHash;

  public AuthService(
      UserRepository userRepository,
      PasswordEncoder passwordEncoder,
      SessionService sessionService,
      RateLimitProperties rateLimitProperties,
      SlidingWindowRateLimiter limiter) {
    this.userRepository = userRepository;
    this.passwordEncoder = passwordEncoder;
    this.sessionService = sessionService;
    this.rateLimitProperties = rateLimitProperties;
    this.limiter = limiter;
    this.dummyPasswordHash =
        passwordEncoder.encode("vouchwire-timing-equalizer-" + UUID.randomUUID());
  }

  @Transactional
  public UserAccount register(String username, String displayName, String rawPassword) {
    UUID id;
    try {
      id = userRepository.insert(username, displayName, passwordEncoder.encode(rawPassword));
    } catch (UserRepository.UsernameAlreadyRegisteredException taken) {
      throw ApiException.conflict("USERNAME_TAKEN", "That username is not available.");
    }
    UserAccount created =
        userRepository
            .findById(id)
            .orElseThrow(
                () ->
                    new IllegalStateException(
                        "registered account is missing immediately after insert"));
    log.info("auth.event=register.succeeded userId={}", created.id());
    return created;
  }

  public LoginOutcome login(String username, String rawPassword) {
    // Per-account budget (audit D-6): failed login attempts decay inside a short window and a
    // success resets the counter, so an attacker cannot turn the limit into a lasting lockout of
    // a known account. The check runs before the bcrypt comparison, which also caps how much
    // hashing CPU a flooded username can burn.
    String accountKey = "auth-account:" + username.toLowerCase(Locale.ROOT);
    if (rateLimitProperties.enabled()) {
      SlidingWindowRateLimiter.Decision budget =
          limiter.peek(
              accountKey,
              rateLimitProperties.accountMaxRequests(),
              rateLimitProperties.accountWindowSeconds());
      if (!budget.allowed()) {
        log.warn("auth.event=login.rate_limited retryAfterSeconds={}", budget.retryAfterSeconds());
        throw ApiException.tooManyRequests(
            "RATE_LIMITED",
            "Too many failed login attempts for this account. Try again later.",
            budget.retryAfterSeconds());
      }
    }
    Optional<UserAccount> user = userRepository.findByUsername(username);
    boolean credentialsMatch =
        passwordEncoder.matches(
            rawPassword, user.map(UserAccount::passwordHash).orElse(dummyPasswordHash));
    if (user.isEmpty() || !credentialsMatch) {
      if (rateLimitProperties.enabled()) {
        limiter.recordFailure(accountKey, rateLimitProperties.accountWindowSeconds());
      }
      log.warn("auth.event=login.failed userPresent={}", user.isPresent());
      throw ApiException.unauthorized("INVALID_CREDENTIALS", "Invalid username or password.");
    }
    limiter.reset(accountKey);
    UserAccount account = user.get();
    SessionService.IssuedSession issued = sessionService.issue(account);
    log.info("auth.event=login.succeeded userId={} sessionId={}", account.id(), issued.sessionId());
    return new LoginOutcome(account, issued);
  }

  @Transactional(readOnly = true)
  public UserAccount requireAccount(UUID userId) {
    return userRepository
        .findById(userId)
        .orElseThrow(
            () ->
                ApiException.unauthorized(
                    "SESSION_INVALID", "The authenticated account no longer exists."));
  }
}

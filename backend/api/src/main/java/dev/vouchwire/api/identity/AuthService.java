package dev.vouchwire.api.identity;

import dev.vouchwire.api.session.SessionService;
import dev.vouchwire.api.shared.api.ApiException;
import dev.vouchwire.api.shared.security.RateLimitProperties;
import dev.vouchwire.api.shared.security.SlidingWindowRateLimiter;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Registration and credential login. The raw password is only ever seen here; storage holds a
 * bcrypt hash. Failed logins share one indistinguishable error so usernames are not enumerable.
 */
@Service
public class AuthService {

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
    return userRepository
        .findById(id)
        .orElseThrow(
            () ->
                new IllegalStateException(
                    "registered account is missing immediately after insert"));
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
      throw ApiException.unauthorized("INVALID_CREDENTIALS", "Invalid username or password.");
    }
    limiter.reset(accountKey);
    UserAccount account = user.get();
    return new LoginOutcome(account, sessionService.issue(account));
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

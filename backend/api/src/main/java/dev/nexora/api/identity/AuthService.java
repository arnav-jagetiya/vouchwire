package dev.nexora.api.identity;

import dev.nexora.api.session.SessionService;
import dev.nexora.api.shared.api.ApiException;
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

  public AuthService(
      UserRepository userRepository,
      PasswordEncoder passwordEncoder,
      SessionService sessionService) {
    this.userRepository = userRepository;
    this.passwordEncoder = passwordEncoder;
    this.sessionService = sessionService;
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
    UserAccount user =
        userRepository
            .findByUsername(username)
            .filter(account -> passwordEncoder.matches(rawPassword, account.passwordHash()))
            .orElseThrow(
                () ->
                    ApiException.unauthorized(
                        "INVALID_CREDENTIALS", "Invalid username or password."));
    return new LoginOutcome(user, sessionService.issue(user));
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

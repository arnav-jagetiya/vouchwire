package dev.vouchwire.api.session;

import java.time.Instant;
import java.util.UUID;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;

/** The verified browser-session principal attached to every authenticated request. */
public record AuthenticatedUser(UUID userId, String username, UUID sessionId, Instant expiresAt) {

  /** Reads the current principal; throws when the request is anonymous. */
  public static AuthenticatedUser current() {
    Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
    if (authentication == null
        || !(authentication.getPrincipal() instanceof AuthenticatedUser user)) {
      throw new IllegalStateException("No authenticated session principal on this request");
    }
    return user;
  }
}

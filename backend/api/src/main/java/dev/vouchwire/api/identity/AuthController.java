package dev.vouchwire.api.identity;

import dev.vouchwire.api.session.AuthenticatedUser;
import dev.vouchwire.api.session.SessionService;
import dev.vouchwire.api.shared.security.AuthProperties;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.security.web.bind.annotation.AuthenticationPrincipal;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Cookie-session auth lifecycle: register, login, logout, current identity, CSRF bootstrap. */
@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

  private static final Logger log = LoggerFactory.getLogger(AuthController.class);

  public record RegisterRequest(
      @NotBlank @Pattern(
              regexp = "^[a-z0-9_]{3,32}$",
              message = "must be 3-32 characters using lowercase letters, digits, or underscores")
          String username,
      @NotBlank @Pattern(
              regexp = "^[^ ].{1,118}[^ ]$",
              message = "must be 2-120 characters without leading or trailing spaces")
          String displayName,
      @NotBlank @Size(min = 12, max = 72, message = "must be 12-72 characters") String password) {}

  public record LoginRequest(@NotBlank String username, @NotBlank String password) {}

  public record UserResponse(UUID id, String username, String displayName, Instant createdAt) {}

  public record SessionResponse(UserResponse user, Instant expiresAt) {}

  public record CsrfResponse(String headerName, String parameterName, String token) {}

  private final AuthService authService;
  private final SessionService sessionService;
  private final AuthProperties authProperties;

  public AuthController(
      AuthService authService, SessionService sessionService, AuthProperties authProperties) {
    this.authService = authService;
    this.sessionService = sessionService;
    this.authProperties = authProperties;
  }

  @PostMapping("/register")
  public ResponseEntity<UserResponse> register(@Valid @RequestBody RegisterRequest request) {
    UserAccount user =
        authService.register(request.username(), request.displayName(), request.password());
    SessionService.IssuedSession session = sessionService.issue(user);
    return ResponseEntity.status(HttpStatus.CREATED)
        .header(
            HttpHeaders.SET_COOKIE,
            sessionCookie(
                    session.rawToken(), Duration.ofHours(authProperties.sessionAbsoluteHours()))
                .toString())
        .body(toUser(user));
  }

  @PostMapping("/login")
  public ResponseEntity<SessionResponse> login(@Valid @RequestBody LoginRequest request) {
    AuthService.LoginOutcome outcome = authService.login(request.username(), request.password());
    return ResponseEntity.ok()
        .contentType(MediaType.APPLICATION_JSON)
        .header(
            HttpHeaders.SET_COOKIE,
            sessionCookie(
                    outcome.session().rawToken(),
                    Duration.ofHours(authProperties.sessionAbsoluteHours()))
                .toString())
        .body(new SessionResponse(toUser(outcome.user()), outcome.session().expiresAt()));
  }

  @PostMapping("/logout")
  public ResponseEntity<Void> logout(@AuthenticationPrincipal AuthenticatedUser principal) {
    sessionService.revoke(principal.sessionId());
    log.info(
        "auth.event=logout.succeeded userId={} sessionId={}",
        principal.userId(),
        principal.sessionId());
    return ResponseEntity.noContent()
        .header(HttpHeaders.SET_COOKIE, sessionCookie("", Duration.ZERO).toString())
        .build();
  }

  @GetMapping("/me")
  public UserResponse me(@AuthenticationPrincipal AuthenticatedUser principal) {
    return toUser(authService.requireAccount(principal.userId()));
  }

  /**
   * Forces the deferred CSRF token to be generated and its readable XSRF-TOKEN cookie set, so the
   * SPA can bootstrap before its first state-changing call.
   */
  @GetMapping("/csrf")
  public CsrfResponse csrf(HttpServletRequest request) {
    Object attribute = request.getAttribute(CsrfToken.class.getName());
    if (attribute instanceof CsrfToken token) {
      return new CsrfResponse(token.getHeaderName(), token.getParameterName(), token.getToken());
    }
    throw new IllegalStateException("CSRF protection is not active for this request");
  }

  private ResponseCookie sessionCookie(String value, Duration maxAge) {
    return ResponseCookie.from(authProperties.cookieName(), value)
        .httpOnly(true)
        .secure(authProperties.cookieSecure())
        .path("/")
        .sameSite("Lax")
        .maxAge(maxAge)
        .build();
  }

  private UserResponse toUser(UserAccount user) {
    return new UserResponse(user.id(), user.username(), user.displayName(), user.createdAt());
  }
}

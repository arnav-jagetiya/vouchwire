package dev.vouchwire.api.session;

import dev.vouchwire.api.shared.security.AuthProperties;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/** Resolves the Vouchwire session cookie into the request's authentication principal. */
@Component
public class SessionAuthenticationFilter extends OncePerRequestFilter {

  private final SessionService sessionService;
  private final String cookieName;

  public SessionAuthenticationFilter(SessionService sessionService, AuthProperties authProperties) {
    this.sessionService = sessionService;
    this.cookieName = authProperties.cookieName();
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
      throws ServletException, IOException {
    if (SecurityContextHolder.getContext().getAuthentication() == null
        || !SecurityContextHolder.getContext().getAuthentication().isAuthenticated()) {
      readSessionCookie(request)
          .flatMap(sessionService::verify)
          .ifPresent(
              user ->
                  SecurityContextHolder.getContext()
                      .setAuthentication(
                          new UsernamePasswordAuthenticationToken(
                              user, null, java.util.List.of())));
    }
    filterChain.doFilter(request, response);
  }

  private java.util.Optional<String> readSessionCookie(HttpServletRequest request) {
    var cookies = request.getCookies();
    if (cookies == null) {
      return java.util.Optional.empty();
    }
    for (var cookie : cookies) {
      if (cookieName.equals(cookie.getName())) {
        return java.util.Optional.ofNullable(cookie.getValue());
      }
    }
    return java.util.Optional.empty();
  }
}

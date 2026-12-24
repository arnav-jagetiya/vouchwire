package dev.vouchwire.api.shared.security;

import dev.vouchwire.api.session.SessionAuthenticationFilter;
import dev.vouchwire.api.shared.api.CanonicalErrorWriter;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.web.context.WebServerInitializedEvent;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.ApplicationListener;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.util.matcher.RequestMatcher;

/**
 * Stateless browser-session security (ADR-0005). Sessions live in the database behind an HttpOnly
 * cookie; Spring Security contributes CSRF (double-submit via XSRF-TOKEN) and the anonymous
 * boundary. Deny responses are written through the canonical error envelope, not Spring defaults.
 */
@Configuration
public class SecurityConfig {

  @Bean
  public PasswordEncoder passwordEncoder(AuthProperties authProperties) {
    return new BCryptPasswordEncoder(authProperties.bcryptStrength());
  }

  @Bean
  public ManagementPrometheusRequestMatcher managementPrometheusRequestMatcher() {
    return new ManagementPrometheusRequestMatcher();
  }

  @Bean
  public SecurityFilterChain securityFilterChain(
      HttpSecurity http,
      SessionAuthenticationFilter sessionAuthenticationFilter,
      CanonicalErrorWriter canonicalErrorWriter,
      AuthProperties authProperties,
      ManagementPrometheusRequestMatcher managementPrometheusRequestMatcher)
      throws Exception {
    CookieCsrfTokenRepository csrfRepository = CookieCsrfTokenRepository.withHttpOnlyFalse();
    csrfRepository.setCookieCustomizer(
        cookie -> cookie.secure(authProperties.cookieSecure()).sameSite("Lax").path("/"));
    http.csrf(
            csrf ->
                csrf.csrfTokenRepository(csrfRepository)
                    // API-key ingestion carries no browser session, so CSRF does not apply.
                    .ignoringRequestMatchers("/api/v1/events"))
        .cors(AbstractHttpConfigurer::disable)
        .formLogin(AbstractHttpConfigurer::disable)
        .httpBasic(AbstractHttpConfigurer::disable)
        .logout(AbstractHttpConfigurer::disable)
        .sessionManagement(
            session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
        .authorizeHttpRequests(
            auth ->
                auth.requestMatchers(
                        "/actuator/health",
                        "/actuator/health/**",
                        "/api/v1/auth/register",
                        "/api/v1/auth/login",
                        "/api/v1/auth/csrf",
                        "/api/v1/events")
                    .permitAll()
                    .requestMatchers(managementPrometheusRequestMatcher)
                    .permitAll()
                    .anyRequest()
                    .authenticated())
        .exceptionHandling(
            handling ->
                handling
                    .authenticationEntryPoint(
                        (request, response, ex) ->
                            canonicalErrorWriter.write(
                                request,
                                response,
                                HttpStatus.UNAUTHORIZED,
                                "AUTH_REQUIRED",
                                "Authentication is required to access this resource."))
                    .accessDeniedHandler(
                        (request, response, ex) ->
                            canonicalErrorWriter.write(
                                request,
                                response,
                                HttpStatus.FORBIDDEN,
                                "ACCESS_DENIED",
                                "Access to this resource is denied.")))
        .addFilterBefore(sessionAuthenticationFilter, UsernamePasswordAuthenticationFilter.class);
    return http.build();
  }

  /**
   * The session filter runs inside the security chain only, never as a standalone servlet filter.
   */
  @Bean
  public FilterRegistrationBean<SessionAuthenticationFilter> sessionFilterRegistration(
      SessionAuthenticationFilter sessionAuthenticationFilter) {
    FilterRegistrationBean<SessionAuthenticationFilter> registration =
        new FilterRegistrationBean<>(sessionAuthenticationFilter);
    registration.setEnabled(false);
    return registration;
  }

  /**
   * Permits unauthenticated {@code /actuator/prometheus} scraping only when a separate management
   * server port is active and the request arrives on that management port, never on the main API
   * port.
   */
  static final class ManagementPrometheusRequestMatcher
      implements RequestMatcher, ApplicationListener<WebServerInitializedEvent> {

    private volatile int mainPort = -1;
    private volatile int managementPort = -1;

    @Override
    public void onApplicationEvent(WebServerInitializedEvent event) {
      String namespace = event.getApplicationContext().getServerNamespace();
      int port = event.getWebServer().getPort();
      if ("management".equals(namespace)) {
        this.managementPort = port;
      } else if (namespace == null) {
        this.mainPort = port;
      }
    }

    @Override
    public boolean matches(HttpServletRequest request) {
      int mgmtPort = this.managementPort;
      return mgmtPort > 0
          && mgmtPort != this.mainPort
          && request.getLocalPort() == mgmtPort
          && "/actuator/prometheus".equals(request.getRequestURI());
    }
  }
}

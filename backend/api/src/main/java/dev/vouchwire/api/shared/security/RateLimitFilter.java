package dev.vouchwire.api.shared.security;

import dev.vouchwire.api.foundation.FoundationSettings;
import dev.vouchwire.api.shared.api.CanonicalErrorWriter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Set;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * In-process defence for the public API boundary (audit finding D-6): a per-client-address window
 * on {@code /api/v1/auth/**} mutations returning canonical {@code 429 RATE_LIMITED} with a
 * Retry-After hint, plus a hard cap on JSON request-body size returning canonical {@code 413
 * PAYLOAD_TOO_LARGE}.
 *
 * <p>The filter runs after the correlation filter (so rejections carry a correlation ID) and before
 * the Spring Security chain (so rejected requests never reach the database). The window lives in
 * this JVM — correct for the current single-instance deployment, see {@link RateLimitProperties}
 * for the horizontal-scaling caveat. The per-account failed-login budget is enforced in {@code
 * AuthService}, where the username is actually parsed.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 10)
public final class RateLimitFilter extends OncePerRequestFilter {

  private static final Set<String> MUTATION_METHODS = Set.of("POST", "PUT", "PATCH", "DELETE");
  private static final String API_PREFIX = "/api/v1/";
  private static final String AUTH_PREFIX = "/api/v1/auth/";
  private static final String EVENTS_INGESTION_PATH = "/api/v1/events";

  private final RateLimitProperties properties;
  private final FoundationSettings foundationSettings;
  private final SlidingWindowRateLimiter limiter;
  private final CanonicalErrorWriter errorWriter;

  public RateLimitFilter(
      RateLimitProperties properties,
      FoundationSettings foundationSettings,
      SlidingWindowRateLimiter limiter,
      CanonicalErrorWriter errorWriter) {
    this.properties = properties;
    this.foundationSettings = foundationSettings;
    this.limiter = limiter;
    this.errorWriter = errorWriter;
  }

  @Override
  protected boolean shouldNotFilter(HttpServletRequest request) {
    return !request.getRequestURI().startsWith(API_PREFIX)
        || !MUTATION_METHODS.contains(request.getMethod());
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
      throws ServletException, IOException {
    if (!properties.enabled()) {
      filterChain.doFilter(request, response);
      return;
    }
    long bodyMaxBytes = bodyMaxBytes(request);
    if (request.getContentLengthLong() > bodyMaxBytes) {
      errorWriter.write(
          request,
          response,
          HttpStatus.PAYLOAD_TOO_LARGE,
          "PAYLOAD_TOO_LARGE",
          "Request body exceeds the accepted size limit.");
      return;
    }
    if (request.getRequestURI().startsWith(AUTH_PREFIX) && request.getMethod().equals("POST")) {
      SlidingWindowRateLimiter.Decision decision =
          limiter.attempt(
              "auth-ip:" + request.getRemoteAddr(),
              properties.ipMaxRequests(),
              properties.ipWindowSeconds());
      if (!decision.allowed()) {
        response.setHeader("Retry-After", Long.toString(decision.retryAfterSeconds()));
        errorWriter.write(
            request,
            response,
            HttpStatus.TOO_MANY_REQUESTS,
            "RATE_LIMITED",
            "Too many authentication attempts from this client. Try again later.");
        return;
      }
    }
    // Chunked bodies have no Content-Length; the wrapper caps them during the actual read.
    filterChain.doFilter(new SizeLimitedRequest(request, bodyMaxBytes), response);
  }

  private long bodyMaxBytes(HttpServletRequest request) {
    return "POST".equals(request.getMethod())
            && EVENTS_INGESTION_PATH.equals(request.getRequestURI())
        ? foundationSettings.maxPayloadBytes()
        : properties.jsonMaxBytes();
  }

  /** Request wrapper whose input stream refuses to yield more than the configured body budget. */
  private static final class SizeLimitedRequest extends HttpServletRequestWrapper {

    private final long maxBytes;

    SizeLimitedRequest(HttpServletRequest request, long maxBytes) {
      super(request);
      this.maxBytes = maxBytes;
    }

    @Override
    public ServletInputStream getInputStream() throws IOException {
      return new CountingServletInputStream(super.getInputStream(), maxBytes);
    }
  }

  private static final class CountingServletInputStream extends ServletInputStream {

    private final ServletInputStream delegate;
    private final long maxBytes;
    private long consumed;

    CountingServletInputStream(ServletInputStream delegate, long maxBytes) {
      this.delegate = delegate;
      this.maxBytes = maxBytes;
    }

    @Override
    public int read() throws IOException {
      int value = delegate.read();
      if (value >= 0) {
        account(1);
      }
      return value;
    }

    @Override
    public int read(byte[] buffer, int offset, int length) throws IOException {
      int count = delegate.read(buffer, offset, length);
      if (count > 0) {
        account(count);
      }
      return count;
    }

    @Override
    public boolean isFinished() {
      return delegate.isFinished();
    }

    @Override
    public boolean isReady() {
      return delegate.isReady();
    }

    @Override
    public void setReadListener(ReadListener readListener) {
      delegate.setReadListener(readListener);
    }

    private void account(int bytes) throws IOException {
      consumed += bytes;
      if (consumed > maxBytes) {
        throw new RequestBodyTooLargeException(maxBytes);
      }
    }
  }
}

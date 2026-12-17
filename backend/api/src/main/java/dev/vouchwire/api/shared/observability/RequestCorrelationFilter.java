package dev.vouchwire.api.shared.observability;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class RequestCorrelationFilter extends OncePerRequestFilter {

  public static final String CORRELATION_ID_ATTRIBUTE = "vouchwire.correlationId";
  public static final String REQUEST_ID_HEADER = "X-Request-ID";

  private static final Pattern SAFE_REQUEST_ID =
      Pattern.compile("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$");
  private static final Logger log = LoggerFactory.getLogger(RequestCorrelationFilter.class);

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
      throws ServletException, IOException {
    String supplied = request.getHeader(REQUEST_ID_HEADER);
    String correlationId =
        supplied != null && SAFE_REQUEST_ID.matcher(supplied).matches()
            ? supplied
            : UUID.randomUUID().toString();
    long startedNanos = System.nanoTime();
    request.setAttribute(CORRELATION_ID_ATTRIBUTE, correlationId);
    response.setHeader(REQUEST_ID_HEADER, correlationId);
    MDC.put("correlationId", correlationId);
    MDC.put("method", request.getMethod());
    MDC.put("route", request.getRequestURI());
    try {
      filterChain.doFilter(request, response);
    } finally {
      MDC.put("outcome", Integer.toString(response.getStatus()));
      MDC.put("latencyMs", Long.toString((System.nanoTime() - startedNanos) / 1_000_000));
      log.info("request.completed");
      MDC.remove("latencyMs");
      MDC.remove("outcome");
      MDC.remove("route");
      MDC.remove("method");
      MDC.remove("correlationId");
    }
  }
}

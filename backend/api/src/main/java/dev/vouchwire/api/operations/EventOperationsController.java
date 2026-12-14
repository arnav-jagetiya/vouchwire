package dev.vouchwire.api.operations;

import dev.vouchwire.api.session.AuthenticatedUser;
import dev.vouchwire.api.shared.api.KeysetCursor;
import java.time.Instant;
import java.util.UUID;
import org.springframework.security.web.bind.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Application-scoped event listing and bounded safe payload detail inspection. */
@RestController
@RequestMapping("/api/v1/workspaces/{workspaceId}/applications/{applicationId}/events")
public class EventOperationsController {

  private final OperationsService operations;

  public EventOperationsController(OperationsService operations) {
    this.operations = operations;
  }

  @GetMapping
  public KeysetCursor.PageResponse<OperationsService.EventSummaryView> list(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @RequestParam(required = false) String eventType,
      @RequestParam(required = false) String q,
      @RequestParam(required = false) Instant from,
      @RequestParam(required = false) Instant to,
      @RequestParam(required = false) Boolean hasDeliveries,
      @RequestParam(required = false) String cursor,
      @RequestParam(required = false) Integer limit,
      @AuthenticationPrincipal AuthenticatedUser user) {
    return operations.listEvents(
        user, workspaceId, applicationId, eventType, q, from, to, hasDeliveries, cursor, limit);
  }

  @GetMapping("/{eventId}")
  public OperationsService.EventDetailView get(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID eventId,
      @AuthenticationPrincipal AuthenticatedUser user) {
    return operations.getEvent(user, workspaceId, applicationId, eventId);
  }
}

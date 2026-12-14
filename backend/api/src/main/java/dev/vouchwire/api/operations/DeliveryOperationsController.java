package dev.vouchwire.api.operations;

import dev.vouchwire.api.session.AuthenticatedUser;
import dev.vouchwire.api.shared.api.KeysetCursor;
import jakarta.validation.Valid;
import java.time.Instant;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.web.bind.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Application-scoped delivery inspection, chronological attempt history, and recovery endpoints.
 */
@RestController
@RequestMapping("/api/v1/workspaces/{workspaceId}/applications/{applicationId}")
public class DeliveryOperationsController {

  public record BatchReplayRequest(Integer limit, Instant from, Instant to) {}

  private final OperationsService operations;

  public DeliveryOperationsController(OperationsService operations) {
    this.operations = operations;
  }

  @GetMapping("/deliveries")
  public KeysetCursor.PageResponse<OperationsService.DeliverySummaryView> list(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @RequestParam(required = false) String status,
      @RequestParam(required = false) UUID endpointId,
      @RequestParam(required = false) UUID eventId,
      @RequestParam(required = false) String errorCategory,
      @RequestParam(required = false) Instant from,
      @RequestParam(required = false) Instant to,
      @RequestParam(required = false) String cursor,
      @RequestParam(required = false) Integer limit,
      @AuthenticationPrincipal AuthenticatedUser user) {
    return operations.listDeliveries(
        user,
        workspaceId,
        applicationId,
        status,
        endpointId,
        eventId,
        errorCategory,
        from,
        to,
        cursor,
        limit);
  }

  @GetMapping("/deliveries/{deliveryId}")
  public OperationsService.DeliveryDetailView get(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID deliveryId,
      @AuthenticationPrincipal AuthenticatedUser user) {
    return operations.getDelivery(user, workspaceId, applicationId, deliveryId);
  }

  @PostMapping("/deliveries/{deliveryId}/retry")
  public OperationsService.DeliverySummaryView retry(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID deliveryId,
      @AuthenticationPrincipal AuthenticatedUser user) {
    return operations.retryDelivery(user, workspaceId, applicationId, deliveryId);
  }

  @PostMapping("/deliveries/{deliveryId}/replay")
  @ResponseStatus(HttpStatus.CREATED)
  public OperationsService.DeliverySummaryView replay(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID deliveryId,
      @AuthenticationPrincipal AuthenticatedUser user) {
    return operations.replayDelivery(user, workspaceId, applicationId, deliveryId);
  }

  @PostMapping("/endpoints/{endpointId}/deliveries/replay")
  public OperationsService.BatchReplayResult replayBatch(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID endpointId,
      @Valid @RequestBody(required = false) BatchReplayRequest request,
      @AuthenticationPrincipal AuthenticatedUser user) {
    return operations.replayEndpointFailures(
        user,
        workspaceId,
        applicationId,
        endpointId,
        request == null ? null : request.limit(),
        request == null ? null : request.from(),
        request == null ? null : request.to());
  }
}

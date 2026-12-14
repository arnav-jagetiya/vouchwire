package dev.vouchwire.api.operations;

import dev.vouchwire.api.session.AuthenticatedUser;
import dev.vouchwire.api.shared.api.KeysetCursor;
import java.util.UUID;
import org.springframework.security.web.bind.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Workspace-scoped read-only query API over the append-only audit trail. */
@RestController
@RequestMapping("/api/v1/workspaces/{workspaceId}/audit-events")
public class AuditOperationsController {

  private final OperationsService operations;

  public AuditOperationsController(OperationsService operations) {
    this.operations = operations;
  }

  @GetMapping
  public KeysetCursor.PageResponse<OperationsService.AuditEventView> list(
      @PathVariable UUID workspaceId,
      @RequestParam(required = false) String targetType,
      @RequestParam(required = false) UUID targetId,
      @RequestParam(required = false) String action,
      @RequestParam(required = false) String cursor,
      @RequestParam(required = false) Integer limit,
      @AuthenticationPrincipal AuthenticatedUser user) {
    return operations.listAuditEvents(
        user, workspaceId, targetType, targetId, action, cursor, limit);
  }
}

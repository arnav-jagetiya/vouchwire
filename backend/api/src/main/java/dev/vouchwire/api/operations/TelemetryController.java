package dev.vouchwire.api.operations;

import dev.vouchwire.api.session.AuthenticatedUser;
import java.util.UUID;
import org.springframework.security.web.bind.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Tenant-scoped workspace and application operational telemetry summaries. */
@RestController
@RequestMapping("/api/v1/workspaces/{workspaceId}")
public class TelemetryController {

  private final OperationsService operations;

  public TelemetryController(OperationsService operations) {
    this.operations = operations;
  }

  @GetMapping("/summary")
  public OperationsService.WorkspaceSummaryView workspaceSummary(
      @PathVariable UUID workspaceId, @AuthenticationPrincipal AuthenticatedUser user) {
    return operations.workspaceSummary(user, workspaceId);
  }

  @GetMapping("/applications/{applicationId}/summary")
  public OperationsService.ApplicationSummaryView applicationSummary(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @AuthenticationPrincipal AuthenticatedUser user) {
    return operations.applicationSummary(user, workspaceId, applicationId);
  }
}

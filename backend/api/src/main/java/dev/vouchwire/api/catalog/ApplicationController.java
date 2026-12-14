package dev.vouchwire.api.catalog;

import dev.vouchwire.api.session.AuthenticatedUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.web.bind.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Workspace-scoped application catalog endpoints. */
@RestController
@RequestMapping("/api/v1/workspaces/{workspaceId}/applications")
public class ApplicationController {

  public record CreateApplicationRequest(
      @NotBlank @Pattern(
              regexp = "^[^ ].{1,118}[^ ]$",
              message = "must be 2-120 characters without leading or trailing spaces")
          String name,
      @NotBlank @Size(max = 64) @Pattern(
              regexp = "^[a-z0-9]+(-[a-z0-9]+)*$",
              message = "must be lowercase letters and digits separated by single hyphens")
          String slug) {}

  public record UpdateApplicationRequest(
      @NotBlank @Pattern(
              regexp = "^[^ ].{1,118}[^ ]$",
              message = "must be 2-120 characters without leading or trailing spaces")
          String name,
      @NotBlank @Size(max = 64) @Pattern(
              regexp = "^[a-z0-9]+(-[a-z0-9]+)*$",
              message = "must be lowercase letters and digits separated by single hyphens")
          String slug,
      @NotNull Boolean enabled) {}

  public record ApplicationResponse(
      UUID id, String name, String slug, boolean enabled, Instant createdAt) {}

  private final ApplicationCatalogService applicationCatalogService;

  public ApplicationController(ApplicationCatalogService applicationCatalogService) {
    this.applicationCatalogService = applicationCatalogService;
  }

  @PostMapping
  public ResponseEntity<ApplicationResponse> create(
      @PathVariable UUID workspaceId,
      @Valid @RequestBody CreateApplicationRequest request,
      @AuthenticationPrincipal AuthenticatedUser principal) {
    Application created =
        applicationCatalogService.create(principal, workspaceId, request.name(), request.slug());
    return ResponseEntity.status(HttpStatus.CREATED)
        .header(
            HttpHeaders.LOCATION,
            "/api/v1/workspaces/" + workspaceId + "/applications/" + created.id())
        .body(toResponse(created));
  }

  @GetMapping
  public List<ApplicationResponse> list(
      @PathVariable UUID workspaceId, @AuthenticationPrincipal AuthenticatedUser principal) {
    return applicationCatalogService.list(principal, workspaceId).stream()
        .map(ApplicationController::toResponse)
        .toList();
  }

  @GetMapping("/{applicationId}")
  public ApplicationResponse get(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @AuthenticationPrincipal AuthenticatedUser principal) {
    return toResponse(applicationCatalogService.get(principal, workspaceId, applicationId));
  }

  @PatchMapping("/{applicationId}")
  public ApplicationResponse update(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @Valid @RequestBody UpdateApplicationRequest request,
      @AuthenticationPrincipal AuthenticatedUser principal) {
    return toResponse(
        applicationCatalogService.update(
            principal,
            workspaceId,
            applicationId,
            request.name(),
            request.slug(),
            request.enabled()));
  }

  @DeleteMapping("/{applicationId}")
  public ResponseEntity<Void> delete(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @AuthenticationPrincipal AuthenticatedUser principal) {
    applicationCatalogService.delete(principal, workspaceId, applicationId);
    return ResponseEntity.noContent().build();
  }

  private static ApplicationResponse toResponse(Application application) {
    return new ApplicationResponse(
        application.id(),
        application.name(),
        application.slug(),
        application.enabled(),
        application.createdAt());
  }
}

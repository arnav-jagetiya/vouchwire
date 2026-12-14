package dev.vouchwire.api.workspace;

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
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Workspace CRUD and membership management for the authenticated tenant caller. */
@RestController
@RequestMapping("/api/v1/workspaces")
public class WorkspaceController {

  public record CreateWorkspaceRequest(
      @NotBlank @Pattern(
              regexp = "^[^ ].{1,118}[^ ]$",
              message = "must be 2-120 characters without leading or trailing spaces")
          String name,
      @NotBlank @Size(max = 64) @Pattern(
              regexp = "^[a-z0-9]+(-[a-z0-9]+)*$",
              message = "must be lowercase letters and digits separated by single hyphens")
          String slug) {}

  public record RenameRequest(
      @NotBlank @Pattern(
              regexp = "^[^ ].{1,118}[^ ]$",
              message = "must be 2-120 characters without leading or trailing spaces")
          String name) {}

  public record GrantMemberRequest(@NotBlank String username, @NotNull Role role) {}

  public record WorkspaceResponse(UUID id, String name, String slug, Instant createdAt) {}

  public record MemberResponse(
      UUID userId, String username, String displayName, Role role, Instant joinedAt) {}

  private final WorkspaceService workspaceService;

  public WorkspaceController(WorkspaceService workspaceService) {
    this.workspaceService = workspaceService;
  }

  @PostMapping
  public ResponseEntity<WorkspaceResponse> create(
      @Valid @RequestBody CreateWorkspaceRequest request) {
    Workspace created =
        workspaceService.create(AuthenticatedUser.current(), request.name(), request.slug());
    return ResponseEntity.status(HttpStatus.CREATED)
        .header(HttpHeaders.LOCATION, "/api/v1/workspaces/" + created.id())
        .body(toResponse(created));
  }

  @GetMapping
  public List<WorkspaceResponse> list() {
    return workspaceService.listMine(AuthenticatedUser.current()).stream()
        .map(WorkspaceController::toResponse)
        .toList();
  }

  @GetMapping("/{workspaceId}")
  public WorkspaceResponse get(@PathVariable UUID workspaceId) {
    return toResponse(workspaceService.requireMembership(AuthenticatedUser.current(), workspaceId));
  }

  @PatchMapping("/{workspaceId}")
  public WorkspaceResponse rename(
      @PathVariable UUID workspaceId, @Valid @RequestBody RenameRequest request) {
    return toResponse(
        workspaceService.rename(AuthenticatedUser.current(), workspaceId, request.name()));
  }

  @DeleteMapping("/{workspaceId}")
  public ResponseEntity<Void> delete(@PathVariable UUID workspaceId) {
    workspaceService.delete(AuthenticatedUser.current(), workspaceId);
    return ResponseEntity.noContent().build();
  }

  @GetMapping("/{workspaceId}/members")
  public List<MemberResponse> members(@PathVariable UUID workspaceId) {
    return workspaceService.members(AuthenticatedUser.current(), workspaceId).stream()
        .map(
            member ->
                new MemberResponse(
                    member.userId(),
                    member.username(),
                    member.displayName(),
                    member.role(),
                    member.joinedAt()))
        .toList();
  }

  /**
   * Adds a member or changes an existing member's role (explicit re-grant, audit D-1). Demoting the
   * final OWNER returns 409 LAST_OWNER; the invariant is also enforced at the database boundary by
   * migration V3.
   */
  @PostMapping("/{workspaceId}/members")
  public ResponseEntity<Void> grantMember(
      @PathVariable UUID workspaceId, @Valid @RequestBody GrantMemberRequest request) {
    workspaceService.grantMember(
        AuthenticatedUser.current(), workspaceId, request.username(), request.role());
    return ResponseEntity.noContent().build();
  }

  /** Removes a member. Revoking the final OWNER returns 409 LAST_OWNER (guarded under the lock). */
  @DeleteMapping("/{workspaceId}/members/{userId}")
  public ResponseEntity<Void> revokeMembership(
      @PathVariable UUID workspaceId, @PathVariable UUID userId) {
    workspaceService.revokeMembership(AuthenticatedUser.current(), workspaceId, userId);
    return ResponseEntity.noContent().build();
  }

  private static WorkspaceResponse toResponse(Workspace workspace) {
    return new WorkspaceResponse(
        workspace.id(), workspace.name(), workspace.slug(), workspace.createdAt());
  }
}

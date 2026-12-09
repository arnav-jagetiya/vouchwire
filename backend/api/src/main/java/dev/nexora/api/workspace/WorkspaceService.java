package dev.nexora.api.workspace;

import dev.nexora.api.identity.UserAccount;
import dev.nexora.api.identity.UserRepository;
import dev.nexora.api.session.AuthenticatedUser;
import dev.nexora.api.shared.api.ApiException;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Tenant authorization lives here, not in web annotations: every access re-resolves the caller's
 * role from the database, so revocation is effective immediately. Non-members always receive
 * NOT_FOUND (the tenant boundary must not confirm workspace existence); under-privileged members
 * receive FORBIDDEN.
 */
@Service
public class WorkspaceService {

  private final WorkspaceRepository workspaceRepository;
  private final UserRepository userRepository;

  public WorkspaceService(WorkspaceRepository workspaceRepository, UserRepository userRepository) {
    this.workspaceRepository = workspaceRepository;
    this.userRepository = userRepository;
  }

  @Transactional
  public Workspace create(AuthenticatedUser actor, String name, String slug) {
    UUID id;
    try {
      id = workspaceRepository.insert(name, slug, actor.userId());
    } catch (WorkspaceRepository.SlugAlreadyUsedException taken) {
      throw ApiException.conflict("WORKSPACE_SLUG_TAKEN", "That workspace slug is already taken.");
    }
    workspaceRepository.upsertMember(id, actor.userId(), Role.OWNER);
    return requireExisting(id);
  }

  public List<Workspace> listMine(AuthenticatedUser actor) {
    return workspaceRepository.listForMember(actor.userId());
  }

  /** Reads require VIEWER; write guards use {@link #requireRole} with a stronger role. */
  public Workspace requireMembership(AuthenticatedUser actor, UUID workspaceId) {
    requireRole(actor, workspaceId, Role.VIEWER);
    return requireExisting(workspaceId);
  }

  public void requireRole(AuthenticatedUser actor, UUID workspaceId, Role required) {
    Role held =
        workspaceRepository
            .findRole(workspaceId, actor.userId())
            .orElseThrow(
                () ->
                    ApiException.notFound(
                        "WORKSPACE_NOT_FOUND", "No workspace is visible to you under this id."));
    if (!held.implies(required)) {
      throw ApiException.forbidden(
          "WORKSPACE_ROLE_INSUFFICIENT",
          "This operation requires the " + required.name() + " role in this workspace.");
    }
  }

  public Workspace rename(AuthenticatedUser actor, UUID workspaceId, String name) {
    requireRole(actor, workspaceId, Role.OWNER);
    workspaceRepository.rename(workspaceId, name);
    return requireExisting(workspaceId);
  }

  @Transactional
  public void delete(AuthenticatedUser actor, UUID workspaceId) {
    requireRole(actor, workspaceId, Role.OWNER);
    workspaceRepository.delete(workspaceId);
  }

  public List<Workspace.Member> members(AuthenticatedUser actor, UUID workspaceId) {
    requireMembership(actor, workspaceId);
    return workspaceRepository.members(workspaceId);
  }

  @Transactional
  public void grantMember(AuthenticatedUser actor, UUID workspaceId, String username, Role role) {
    requireRole(actor, workspaceId, Role.OWNER);
    UserAccount target =
        userRepository
            .findByUsername(username)
            .orElseThrow(
                () ->
                    ApiException.notFound("USER_NOT_FOUND", "No user exists with that username."));
    workspaceRepository.upsertMember(workspaceId, target.id(), role);
  }

  @Transactional
  public void revokeMembership(AuthenticatedUser actor, UUID workspaceId, UUID targetUserId) {
    requireRole(actor, workspaceId, Role.OWNER);
    boolean isOwner =
        workspaceRepository
            .findRole(workspaceId, targetUserId)
            .filter(role -> role == Role.OWNER)
            .isPresent();
    if (isOwner && workspaceRepository.countOwners(workspaceId) <= 1) {
      throw ApiException.conflict(
          "LAST_OWNER", "A workspace must retain at least one owner before members are removed.");
    }
    workspaceRepository.removeMember(workspaceId, targetUserId);
  }

  private Workspace requireExisting(UUID workspaceId) {
    return workspaceRepository
        .findById(workspaceId)
        .orElseThrow(
            () ->
                ApiException.notFound(
                    "WORKSPACE_NOT_FOUND", "No workspace is visible to you under this id."));
  }
}

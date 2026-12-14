package dev.vouchwire.api.workspace;

import dev.vouchwire.api.foundation.AuditService;
import dev.vouchwire.api.identity.UserAccount;
import dev.vouchwire.api.identity.UserRepository;
import dev.vouchwire.api.session.AuthenticatedUser;
import dev.vouchwire.api.shared.api.ApiException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.dao.DataIntegrityViolationException;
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
  private final AuditService audit;

  public WorkspaceService(
      WorkspaceRepository workspaceRepository, UserRepository userRepository, AuditService audit) {
    this.workspaceRepository = workspaceRepository;
    this.userRepository = userRepository;
    this.audit = audit;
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
    audit.recordUser(id, actor.userId(), "workspace.created", "workspace", id);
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

  @Transactional
  public Workspace rename(AuthenticatedUser actor, UUID workspaceId, String name) {
    requireRole(actor, workspaceId, Role.OWNER);
    Workspace updated =
        workspaceRepository
            .rename(workspaceId, name)
            .orElseThrow(
                () ->
                    ApiException.notFound(
                        "WORKSPACE_NOT_FOUND", "No workspace is visible to you under this id."));
    audit.recordUser(workspaceId, actor.userId(), "workspace.updated", "workspace", workspaceId);
    return updated;
  }

  @Transactional
  public void delete(AuthenticatedUser actor, UUID workspaceId) {
    requireRole(actor, workspaceId, Role.OWNER);
    try {
      workspaceRepository.delete(workspaceId);
    } catch (DataIntegrityViolationException violation) {
      throw ApiException.conflict(
          "WORKSPACE_HAS_HISTORY",
          "Workspaces with recorded events or deliveries cannot be deleted.");
    }
  }

  public List<Workspace.Member> members(AuthenticatedUser actor, UUID workspaceId) {
    requireMembership(actor, workspaceId);
    return workspaceRepository.members(workspaceId);
  }

  /**
   * Grant semantics are explicit (audit D-1): for a non-member the call adds them with {@code
   * role}; for an existing member it re-grants (changes) their role. Neither path may strand the
   * workspace ownerless: demoting the final OWNER is rejected with LAST_OWNER. The workspace row
   * lock serializes concurrent membership writes; V3 enforces the invariant at the database
   * boundary as a backstop.
   */
  @Transactional
  public void grantMember(AuthenticatedUser actor, UUID workspaceId, String username, Role role) {
    workspaceRepository.lock(workspaceId);
    requireRole(actor, workspaceId, Role.OWNER);
    UserAccount target =
        userRepository
            .findByUsername(username)
            .orElseThrow(
                () ->
                    ApiException.notFound("USER_NOT_FOUND", "No user exists with that username."));
    boolean demotingOwner =
        workspaceRepository
            .findRole(workspaceId, target.id())
            .filter(current -> current == Role.OWNER && role != Role.OWNER)
            .isPresent();
    if (demotingOwner && workspaceRepository.countOwnersExcluding(workspaceId, target.id()) == 0) {
      throw lastOwnerConflict();
    }
    workspaceRepository.upsertMember(workspaceId, target.id(), role);
    audit.recordUser(
        workspaceId,
        actor.userId(),
        "workspace.member.updated",
        "member",
        target.id(),
        Map.of("role", role.name()));
  }

  /** Revokes a member; the final OWNER cannot be revoked (audit D-2: guarded under the lock). */
  @Transactional
  public void revokeMembership(AuthenticatedUser actor, UUID workspaceId, UUID targetUserId) {
    workspaceRepository.lock(workspaceId);
    requireRole(actor, workspaceId, Role.OWNER);
    boolean isOwner =
        workspaceRepository
            .findRole(workspaceId, targetUserId)
            .filter(role -> role == Role.OWNER)
            .isPresent();
    if (isOwner && workspaceRepository.countOwnersExcluding(workspaceId, targetUserId) == 0) {
      throw lastOwnerConflict();
    }
    workspaceRepository.removeMember(workspaceId, targetUserId);
    audit.recordUser(
        workspaceId, actor.userId(), "workspace.member.removed", "member", targetUserId);
  }

  private static ApiException lastOwnerConflict() {
    return ApiException.conflict(
        "LAST_OWNER", "A workspace must retain at least one owner before members are removed.");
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

package dev.vouchwire.api.catalog;

import dev.vouchwire.api.foundation.AuditService;
import dev.vouchwire.api.session.AuthenticatedUser;
import dev.vouchwire.api.shared.api.ApiException;
import dev.vouchwire.api.workspace.Role;
import dev.vouchwire.api.workspace.WorkspaceService;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Application registrations under one workspace. Writes require MAINTAINER-or-OWNER, reads any
 * member; a foreign or unknown id is indistinguishable (APPLICATION_NOT_FOUND) after the tenant
 * gate has already returned NOT_FOUND for non-members.
 */
@Service
public class ApplicationCatalogService {

  private final WorkspaceService workspaceService;
  private final ApplicationRepository applicationRepository;
  private final AuditService audit;

  public ApplicationCatalogService(
      WorkspaceService workspaceService,
      ApplicationRepository applicationRepository,
      AuditService audit) {
    this.workspaceService = workspaceService;
    this.applicationRepository = applicationRepository;
    this.audit = audit;
  }

  @Transactional
  public Application create(AuthenticatedUser actor, UUID workspaceId, String name, String slug) {
    workspaceService.requireRole(actor, workspaceId, Role.MAINTAINER);
    UUID id;
    try {
      id = applicationRepository.insert(workspaceId, name, slug);
    } catch (ApplicationRepository.SlugAlreadyUsedException taken) {
      throw ApiException.conflict(
          "APPLICATION_SLUG_TAKEN",
          "That application slug is already registered in this workspace.");
    }
    audit.recordUser(workspaceId, actor.userId(), "application.created", "application", id);
    return requireExisting(workspaceId, id);
  }

  public List<Application> list(AuthenticatedUser actor, UUID workspaceId) {
    workspaceService.requireMembership(actor, workspaceId);
    return applicationRepository.list(workspaceId);
  }

  public Application get(AuthenticatedUser actor, UUID workspaceId, UUID id) {
    workspaceService.requireMembership(actor, workspaceId);
    return requireExisting(workspaceId, id);
  }

  @Transactional
  public Application update(
      AuthenticatedUser actor,
      UUID workspaceId,
      UUID id,
      String name,
      String slug,
      boolean enabled) {
    workspaceService.requireRole(actor, workspaceId, Role.MAINTAINER);
    try {
      Application updated =
          applicationRepository
              .update(workspaceId, id, name, slug, enabled)
              .orElseThrow(
                  () ->
                      ApiException.notFound(
                          "APPLICATION_NOT_FOUND", "No such application was found."));
      audit.recordUser(
          workspaceId,
          actor.userId(),
          "application.updated",
          "application",
          id,
          Map.of("enabled", enabled));
      return updated;
    } catch (ApplicationRepository.SlugAlreadyUsedException taken) {
      throw ApiException.conflict(
          "APPLICATION_SLUG_TAKEN",
          "That application slug is already registered in this workspace.");
    }
  }

  @Transactional
  public void delete(AuthenticatedUser actor, UUID workspaceId, UUID id) {
    workspaceService.requireRole(actor, workspaceId, Role.MAINTAINER);
    requireExisting(workspaceId, id);
    try {
      applicationRepository.delete(workspaceId, id);
      audit.recordUser(workspaceId, actor.userId(), "application.deleted", "application", id);
    } catch (DataIntegrityViolationException violation) {
      throw ApiException.conflict(
          "APPLICATION_HAS_HISTORY",
          "Applications with recorded events or deliveries cannot be deleted; disable the application instead.");
    }
  }

  private Application requireExisting(UUID workspaceId, UUID id) {
    return applicationRepository
        .findById(workspaceId, id)
        .orElseThrow(
            () -> ApiException.notFound("APPLICATION_NOT_FOUND", "No such application was found."));
  }
}

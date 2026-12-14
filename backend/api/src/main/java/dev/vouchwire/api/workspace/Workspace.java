package dev.vouchwire.api.workspace;

import java.time.Instant;
import java.util.UUID;

/** A workspace is the tenant boundary for every Vouchwire resource. */
public record Workspace(
    UUID id, String name, String slug, UUID createdBy, Instant createdAt, Instant updatedAt) {

  /** Membership row joined with the account's public identity fields. */
  public record Member(
      UUID userId, String username, String displayName, Role role, Instant joinedAt) {}
}

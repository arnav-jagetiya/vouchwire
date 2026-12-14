package dev.vouchwire.api.workspace;

/**
 * Workspace-scoped platform roles, ordered by authority (see docs/architecture for the role
 * matrix). {@code implies} expresses containment: OWNER implies MAINTAINER implies VIEWER.
 */
public enum Role {
  VIEWER(1),
  MAINTAINER(2),
  OWNER(3);

  private final int rank;

  Role(int rank) {
    this.rank = rank;
  }

  public boolean implies(Role required) {
    return rank >= required.rank;
  }
}

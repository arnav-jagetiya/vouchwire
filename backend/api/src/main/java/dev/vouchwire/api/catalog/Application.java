package dev.vouchwire.api.catalog;

import java.time.Instant;
import java.util.UUID;

/** An application registered under exactly one workspace (the tenant anchor). */
public record Application(
    UUID id,
    UUID workspaceId,
    String name,
    String slug,
    boolean enabled,
    Instant createdAt,
    Instant updatedAt) {}

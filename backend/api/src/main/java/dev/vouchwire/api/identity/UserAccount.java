package dev.vouchwire.api.identity;

import java.time.Instant;
import java.util.UUID;

/** Persisted identity record. The password hash must never leave this module's service layer. */
public record UserAccount(
    UUID id, String username, String displayName, String passwordHash, Instant createdAt) {}

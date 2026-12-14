package dev.vouchwire.api.foundation;

import dev.vouchwire.api.session.AuthenticatedUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.web.bind.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Application-bound API keys. Plaintext key material is returned exactly once, at creation. */
@RestController
@RequestMapping("/api/v1/workspaces/{workspaceId}/applications/{applicationId}/api-keys")
public class ApiKeyController {
  private final ApiKeyService apiKeys;

  public ApiKeyController(ApiKeyService apiKeys) {
    this.apiKeys = apiKeys;
  }

  public record CreateRequest(@NotBlank @Size(min = 3, max = 120) String name) {}

  @PostMapping
  @ResponseStatus(HttpStatus.CREATED)
  public ApiKeyService.CreatedApiKey create(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @AuthenticationPrincipal AuthenticatedUser user,
      @Valid @RequestBody CreateRequest request) {
    apiKeys.requireWriter(workspaceId, user.userId());
    return apiKeys.create(workspaceId, applicationId, user.userId(), request.name());
  }

  @GetMapping
  public List<ApiKeyService.ApiKeyView> list(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @AuthenticationPrincipal AuthenticatedUser user) {
    apiKeys.requireRole(workspaceId, user.userId());
    return apiKeys.list(workspaceId, applicationId);
  }

  @PostMapping("/{keyId}/rotate")
  @ResponseStatus(HttpStatus.CREATED)
  public ApiKeyService.CreatedApiKey rotate(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID keyId,
      @AuthenticationPrincipal AuthenticatedUser user) {
    apiKeys.requireWriter(workspaceId, user.userId());
    return apiKeys.rotate(workspaceId, applicationId, keyId, user.userId());
  }

  @PostMapping("/{keyId}/revoke")
  public ApiKeyService.ApiKeyView revoke(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID keyId,
      @AuthenticationPrincipal AuthenticatedUser user) {
    apiKeys.requireWriter(workspaceId, user.userId());
    return apiKeys.revoke(workspaceId, applicationId, keyId, user.userId());
  }
}

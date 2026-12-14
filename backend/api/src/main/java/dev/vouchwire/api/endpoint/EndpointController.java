package dev.vouchwire.api.endpoint;

import dev.vouchwire.api.session.AuthenticatedUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.web.bind.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Application-scoped endpoint management: configuration, status, signing secrets, subscriptions.
 */
@RestController
@RequestMapping("/api/v1/workspaces/{workspaceId}/applications/{applicationId}/endpoints")
public class EndpointController {
  private final EndpointService endpoints;

  public EndpointController(EndpointService endpoints) {
    this.endpoints = endpoints;
  }

  public record CreateRequest(
      @NotBlank @Size(min = 3, max = 120) String name, @NotBlank @Size(max = 2048) String url) {}

  public record UpdateRequest(
      @Size(min = 3, max = 120) String name, @Size(max = 2048) String url) {}

  public record StatusRequest(@NotBlank String status, @Size(max = 120) String reason) {}

  public record SubscriptionRequest(@NotBlank @Size(max = 120) String eventType) {}

  public record SecretResponse(String signingSecret) {}

  @GetMapping
  public List<EndpointService.EndpointView> list(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @RequestParam(required = false, defaultValue = "true") boolean includeDeleted,
      @AuthenticationPrincipal AuthenticatedUser user) {
    return endpoints.list(workspaceId, applicationId, user.userId(), includeDeleted);
  }

  @GetMapping("/{endpointId}")
  public EndpointService.EndpointView get(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID endpointId,
      @AuthenticationPrincipal AuthenticatedUser user) {
    return endpoints.getEndpoint(workspaceId, applicationId, endpointId, user.userId());
  }

  @PostMapping
  @ResponseStatus(HttpStatus.CREATED)
  public EndpointService.CreatedEndpoint create(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @AuthenticationPrincipal AuthenticatedUser user,
      @Valid @RequestBody CreateRequest request) {
    return endpoints.create(
        workspaceId, applicationId, user.userId(), request.name(), request.url());
  }

  @PatchMapping("/{endpointId}")
  public EndpointService.EndpointView update(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID endpointId,
      @AuthenticationPrincipal AuthenticatedUser user,
      @Valid @RequestBody UpdateRequest request) {
    return endpoints.update(
        workspaceId, applicationId, endpointId, user.userId(), request.name(), request.url());
  }

  @PostMapping("/{endpointId}/ping")
  public EndpointPingService.PingResult ping(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID endpointId,
      @AuthenticationPrincipal AuthenticatedUser user) {
    return endpoints.ping(workspaceId, applicationId, endpointId, user.userId());
  }

  @PostMapping("/{endpointId}/status")
  public EndpointService.EndpointView updateStatus(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID endpointId,
      @AuthenticationPrincipal AuthenticatedUser user,
      @Valid @RequestBody StatusRequest request) {
    return endpoints.updateStatus(
        workspaceId, applicationId, endpointId, user.userId(), request.status(), request.reason());
  }

  @DeleteMapping("/{endpointId}")
  public EndpointService.EndpointView delete(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID endpointId,
      @AuthenticationPrincipal AuthenticatedUser user) {
    return endpoints.delete(workspaceId, applicationId, endpointId, user.userId());
  }

  @PostMapping("/{endpointId}/secret/rotate")
  @ResponseStatus(HttpStatus.CREATED)
  public SecretResponse rotateSecret(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID endpointId,
      @AuthenticationPrincipal AuthenticatedUser user) {
    return new SecretResponse(
        endpoints.rotateSecret(workspaceId, applicationId, endpointId, user.userId()));
  }

  @GetMapping("/{endpointId}/secrets")
  public List<EndpointService.SecretMetadataView> listSecrets(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID endpointId,
      @AuthenticationPrincipal AuthenticatedUser user) {
    return endpoints.listSecrets(workspaceId, applicationId, endpointId, user.userId());
  }

  @PostMapping("/{endpointId}/secrets/{secretId}/retire")
  public EndpointService.SecretMetadataView retireSecret(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID endpointId,
      @PathVariable UUID secretId,
      @AuthenticationPrincipal AuthenticatedUser user) {
    return endpoints.retireSecret(workspaceId, applicationId, endpointId, secretId, user.userId());
  }

  @GetMapping("/{endpointId}/subscriptions")
  public List<EndpointService.SubscriptionView> listSubscriptions(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID endpointId,
      @AuthenticationPrincipal AuthenticatedUser user) {
    return endpoints.listSubscriptions(workspaceId, applicationId, endpointId, user.userId());
  }

  @PostMapping("/{endpointId}/subscriptions")
  @ResponseStatus(HttpStatus.CREATED)
  public EndpointService.SubscriptionView addSubscription(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID endpointId,
      @AuthenticationPrincipal AuthenticatedUser user,
      @Valid @RequestBody SubscriptionRequest request) {
    return endpoints.addSubscription(
        workspaceId, applicationId, endpointId, user.userId(), request.eventType());
  }

  @DeleteMapping("/{endpointId}/subscriptions/{subscriptionId}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  public void removeSubscription(
      @PathVariable UUID workspaceId,
      @PathVariable UUID applicationId,
      @PathVariable UUID endpointId,
      @PathVariable UUID subscriptionId,
      @AuthenticationPrincipal AuthenticatedUser user) {
    endpoints.removeSubscription(
        workspaceId, applicationId, endpointId, user.userId(), subscriptionId);
  }
}

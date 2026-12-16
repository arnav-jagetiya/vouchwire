export type HealthStatus = 'UP' | 'DOWN' | 'UNKNOWN' | 'OUT_OF_SERVICE';

export interface ReadinessResponse {
  status: HealthStatus | string;
  components?: {
    db?: { status?: HealthStatus | string };
    readinessState?: { status?: HealthStatus | string };
  };
}

export interface ApiErrorDetail {
  field: string;
  reason: string;
  message: string;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  correlationId: string;
  details?: ApiErrorDetail[];
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly correlationId: string | null;
  readonly details: ApiErrorDetail[];

  constructor(status: number, body: Partial<ApiErrorBody> | null, fallbackMessage: string) {
    super(body?.message ?? fallbackMessage);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = body?.code ?? 'HTTP_ERROR';
    this.correlationId = body?.correlationId ?? null;
    this.details = body?.details ?? [];
  }
}

export const REQUEST_TIMEOUT_MS = 15_000;

/**
 * True only for the API's dedicated session-expiry signal (401 AUTH_REQUIRED,
 * produced by the security entry point). Other 401s — INVALID_CREDENTIALS on
 * the login form, for example — must never sign the user out.
 */
export function isSessionExpired(error: unknown): boolean {
  return error instanceof ApiClientError && error.status === 401 && error.code === 'AUTH_REQUIRED';
}

/**
 * True when the session is provably gone server-side: the entry point answered
 * 401 AUTH_REQUIRED, or a cookie-authenticated request found no valid session
 * (404 NOT_FOUND).
 */
export function isMissingSession(error: unknown): boolean {
  if (!(error instanceof ApiClientError)) return false;
  return (error.status === 401 && error.code === 'AUTH_REQUIRED') || error.status === 404;
}

/**
 * True for authorization outcomes (403 ACCESS_DENIED from the access-denied
 * handler, including CSRF failures, and 403 WORKSPACE_ROLE_INSUFFICIENT from
 * role checks). These are shown inline and never end the session.
 */
export function isForbidden(error: unknown): boolean {
  return error instanceof ApiClientError && error.status === 403;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseErrorBody(value: unknown): Partial<ApiErrorBody> | null {
  if (!isRecord(value) || !isRecord(value.error)) return null;
  const error = value.error;
  const parsed: Partial<ApiErrorBody> = {};
  if (typeof error.code === 'string') parsed.code = error.code;
  if (typeof error.message === 'string') parsed.message = error.message;
  if (typeof error.correlationId === 'string') parsed.correlationId = error.correlationId;
  if (Array.isArray(error.details)) {
    parsed.details = error.details.filter(isRecord).map((detail) => {
      const field = typeof detail.field === 'string' ? detail.field : '';
      const reason = typeof detail.reason === 'string' ? detail.reason : '';
      const message = typeof detail.message === 'string' ? detail.message : reason;
      return { field, reason, message };
    });
  }
  return parsed;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export async function apiFetch(
  path: string,
  init: RequestInit = {},
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<unknown> {
  const controller = new AbortController();
  let timedOut = false;
  const callerSignal = init.signal;
  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort();
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }
  const timer =
    timeoutMs > 0
      ? globalThis.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : undefined;

  try {
    const response = await fetch(path, {
      ...init,
      credentials: 'include',
      signal: controller.signal,
      headers: { Accept: 'application/json', ...init.headers },
    });
    const body = await readJson(response);
    if (!response.ok) {
      throw new ApiClientError(
        response.status,
        parseErrorBody(body),
        `Request failed (${response.status}).`,
      );
    }
    return body;
  } catch (error) {
    if (timedOut) {
      throw new ApiClientError(
        408,
        { code: 'REQUEST_TIMEOUT', message: 'The request timed out. Please try again.' },
        'The request timed out. Please try again.',
      );
    }
    throw error;
  } finally {
    if (timer !== undefined) {
      globalThis.clearTimeout(timer);
    }
    if (callerSignal) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }
}

export async function fetchReadiness(signal?: AbortSignal): Promise<ReadinessResponse> {
  const body = await (async () => {
    const controller = new AbortController();
    let timedOut = false;
    const onAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    const timer = globalThis.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch('/actuator/health/readiness', {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      const rawBody: unknown = await readJson(response);
      if (!isRecord(rawBody) || typeof rawBody.status !== 'string') {
        throw new ApiClientError(
          response.status,
          parseErrorBody(rawBody),
          'Readiness response was not understood.',
        );
      }
      if (!response.ok && response.status !== 503) {
        throw new ApiClientError(
          response.status,
          parseErrorBody(rawBody),
          `Readiness request failed (${response.status}).`,
        );
      }
      return rawBody;
    } catch (error) {
      if (timedOut) {
        throw new ApiClientError(
          408,
          { code: 'REQUEST_TIMEOUT', message: 'Readiness check timed out.' },
          'Readiness check timed out.',
        );
      }
      throw error;
    } finally {
      globalThis.clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  })();
  return body as unknown as ReadinessResponse;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/* ------------------------------------------------------------------ */
/* Core platform: cookie sessions, workspaces (tenants), applications  */
/* ------------------------------------------------------------------ */

const BASE = '/api/v1';

/**
 * Resolves the browser-facing API base URL using Vite's optional origin override or the active
 * same-origin proxy (`nginx.conf` / `vite.config.ts` `/api -> api:8080`).
 */
export function getPublicApiBaseUrl(
  originOverride = typeof window !== 'undefined' ? window.location.origin : '',
): string {
  const configuredOrigin = (import.meta.env.VITE_API_ORIGIN ?? '').trim().replace(/\/+$/, '');
  const sanitizedOverride =
    originOverride && originOverride !== 'null' ? originOverride.replace(/\/+$/, '') : '';
  const resolvedOrigin = configuredOrigin || sanitizedOverride;
  return resolvedOrigin ? `${resolvedOrigin}${BASE}` : BASE;
}

export type WorkspaceRole = 'OWNER' | 'MAINTAINER' | 'VIEWER';

export interface UserDto {
  id: string;
  username: string;
  displayName: string;
  createdAt: string;
}

export interface WorkspaceDto {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
}

export interface WorkspaceMemberDto {
  userId: string;
  username: string;
  displayName: string;
  role: WorkspaceRole;
  joinedAt: string;
}

export interface ApplicationDto {
  id: string;
  name: string;
  slug: string;
  enabled: boolean;
  createdAt: string;
}

/* ------------------------------------------------------------------ */
/* B2 Event Operations, Endpoints, API Keys, Inspector & Recovery      */
/* ------------------------------------------------------------------ */

export interface PageResponseDto<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ApiKeyDto {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  replacedByKeyId: string | null;
}

export interface CreatedApiKeyDto {
  key: ApiKeyDto;
  plaintextKey: string;
}

export type EndpointStatus = 'ACTIVE' | 'PAUSED' | 'DISABLED' | 'DELETED';
export type DisableReason = 'HTTP_410' | 'MANUAL' | 'SECURITY';

export interface EndpointDto {
  id: string;
  name: string;
  url: string;
  status: EndpointStatus;
  disabledReason: DisableReason | null;
  deleted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreatedEndpointDto {
  endpoint: EndpointDto;
  signingSecret: string;
}

export interface SubscriptionDto {
  id: string;
  eventType: string;
  createdAt: string;
}

export interface SecretMetadataDto {
  id: string;
  keyVersion: number;
  createdAt: string;
  retiredAt: string | null;
  active: boolean;
}

export interface SafePayloadPreviewDto {
  purged: boolean;
  binary: boolean;
  truncated: boolean;
  prettyJson: boolean;
  text: string | null;
}

export interface EventSummaryDto {
  id: string;
  eventType: string;
  contentType: string;
  receivedAt: string;
  retryHorizonAt: string;
  payloadSizeBytes: number;
  payloadSha256: string;
  payloadPurged: boolean;
  payloadPurgedAt: string | null;
  deliveryCount: number;
  failedCount: number;
}

export interface EventDetailDto {
  id: string;
  eventType: string;
  contentType: string;
  receivedAt: string;
  retryHorizonAt: string;
  payloadSizeBytes: number;
  payloadSha256: string;
  payloadPurged: boolean;
  payloadPurgedAt: string | null;
  payload: SafePayloadPreviewDto;
  deliveries: DeliverySummaryDto[];
}

export type DeliveryStatus = 'PENDING' | 'IN_FLIGHT' | 'SUCCEEDED' | 'FAILED';

export interface DeliverySummaryDto {
  id: string;
  eventId: string;
  eventType: string;
  contentType: string;
  receivedAt: string;
  retryHorizonAt: string;
  endpointId: string;
  endpointName: string;
  endpointUrl: string;
  endpointStatus: EndpointStatus;
  endpointDisabledReason: DisableReason | null;
  replayOfDeliveryId: string | null;
  childReplayDeliveryId: string | null;
  status: DeliveryStatus;
  attemptCount: number;
  maxAttempts: number;
  nextAttemptAt: string | null;
  claimedAt: string | null;
  leaseExpiresAt: string | null;
  terminalReason: string | null;
  lastStatusCode: number | null;
  lastLatencyMs: number | null;
  lastErrorCategory: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AttemptOutcome = 'CLAIM_RESULT' | 'SUCCEEDED' | 'FAILED' | 'ABANDONED' | 'LATE_SEND';

export interface DeliveryAttemptDto {
  id: string;
  attemptNumber: number;
  claimVersion: number;
  claimedAt: string;
  finishedAt: string | null;
  outcome: AttemptOutcome;
  statusCode: number | null;
  latencyMs: number | null;
  errorCategory: string | null;
  createdAt: string;
}

export interface LineageNodeDto {
  id: string;
  replayOfDeliveryId: string | null;
  status: DeliveryStatus;
  terminalReason: string | null;
  attemptCount: number;
  maxAttempts: number;
  lastStatusCode: number | null;
  lastErrorCategory: string | null;
  createdAt: string;
  sequence: number;
}

export interface DeliveryDetailDto {
  delivery: DeliverySummaryDto;
  payload: SafePayloadPreviewDto;
  attempts: DeliveryAttemptDto[];
  lineage: LineageNodeDto[];
}

export interface BatchReplayResultDto {
  replayedCount: number;
  skippedUnavailableCount: number;
  replayedDeliveryIds: string[];
}

export interface AuditEventDto {
  id: string;
  actorKind: 'USER' | 'API_KEY' | 'SYSTEM';
  actorId: string | null;
  actorUsername: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface DeliveryCountsDto {
  total: number;
  pending: number;
  inFlight: number;
  succeeded: number;
  failed: number;
}

export interface AttentionDeliveryDto {
  id: string;
  applicationId: string;
  applicationName: string;
  eventId: string;
  eventType: string;
  endpointId: string;
  endpointName: string;
  status: DeliveryStatus;
  attemptCount: number;
  maxAttempts: number;
  lastStatusCode: number | null;
  lastErrorCategory: string | null;
  updatedAt: string;
}

export interface HourlyDeliveryBucketDto {
  bucketStart: string;
  pending: number;
  inFlight: number;
  succeeded: number;
  failed: number;
}

export interface WorkspaceSummaryDto {
  workspaceId: string;
  applicationCount: number;
  activeApplicationCount: number;
  totalEndpoints: number;
  activeEndpoints: number;
  pausedEndpoints: number;
  disabledSecurityEndpoints: number;
  disabledHttp410Endpoints: number;
  disabledManualEndpoints: number;
  eventsLast24h: number;
  deliveriesLast24h: DeliveryCountsDto;
  attentionDeliveries: AttentionDeliveryDto[];
  hourlyBuckets24h: HourlyDeliveryBucketDto[];
}

export interface ApplicationSummaryDto {
  applicationId: string;
  activeEndpoints: number;
  pausedEndpoints: number;
  disabledEndpoints: number;
  eventsLast24h: number;
  lastEventAt: string | null;
  deliveriesLast24h: DeliveryCountsDto;
  hourlyBuckets24h: HourlyDeliveryBucketDto[];
}

export interface EndpointPingResultDto {
  reachable: boolean;
  statusCode: number | null;
  latencyMs: number;
  errorCategory: string | null;
}

interface CsrfBootstrap {
  headerName: string;
  token: string;
}

let csrf: CsrfBootstrap | null = null;

/** Fetches the CSRF bootstrap (also sets the readable XSRF-TOKEN cookie). */
export async function fetchCsrf(): Promise<CsrfBootstrap> {
  const body = await apiFetch(`${BASE}/auth/csrf`);
  if (!isRecord(body) || typeof body.headerName !== 'string' || typeof body.token !== 'string') {
    throw new ApiClientError(200, null, 'CSRF response was not understood.');
  }
  csrf = { headerName: body.headerName, token: body.token };
  return csrf;
}

async function csrfHeaders(): Promise<HeadersInit> {
  const bootstrap = csrf ?? (await fetchCsrf());
  return { 'Content-Type': 'application/json', [bootstrap.headerName]: bootstrap.token };
}

/**
 * Sends a mutation with the double-submit CSRF header. A 403 ACCESS_DENIED —
 * which the API returns only for CSRF or request-level denials, never for role
 * checks (those carry WORKSPACE_ROLE_INSUFFICIENT) — refetches the bootstrap
 * once and retries a single time. Any other failure propagates untouched so
 * callers can split session expiry from authorization with the helpers above.
 */
async function mutation<T>(path: string, method: string, body?: unknown): Promise<T> {
  const buildInit = async (): Promise<RequestInit> => {
    const init: RequestInit = { method, headers: await csrfHeaders() };
    if (body !== undefined) init.body = JSON.stringify(body);
    return init;
  };
  const send = async (): Promise<unknown> => {
    try {
      return await apiFetch(BASE + path, await buildInit());
    } catch (error) {
      if (
        error instanceof ApiClientError &&
        error.status === 403 &&
        error.code === 'ACCESS_DENIED'
      ) {
        csrf = null;
        return await apiFetch(BASE + path, await buildInit());
      }
      throw error;
    }
  };
  return (await send()) as T;
}

async function typed<T>(path: string, signal?: AbortSignal): Promise<T> {
  return (await apiFetch(BASE + path, { signal: signal ?? null })) as T;
}

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && `${value}` !== '') {
      qs.set(key, `${value}`);
    }
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : '';
}

function extractUserDto(body: unknown, endpoint: string): UserDto {
  const candidate = isRecord(body) && 'user' in body ? body.user : body;
  if (
    !isRecord(candidate) ||
    typeof candidate.id !== 'string' ||
    typeof candidate.username !== 'string' ||
    typeof candidate.displayName !== 'string'
  ) {
    throw new ApiClientError(200, null, `${endpoint} response was not understood.`);
  }
  return {
    id: candidate.id,
    username: candidate.username,
    displayName: candidate.displayName,
    createdAt: typeof candidate.createdAt === 'string' ? candidate.createdAt : '',
  };
}

export async function fetchCurrentUser(signal?: AbortSignal): Promise<UserDto> {
  const body = await typed<unknown>('/auth/me', signal);
  return extractUserDto(body, 'Session identity');
}

export async function signIn(username: string, password: string): Promise<UserDto> {
  // Backend /auth/login returns SessionResponse { user, expiresAt }; unwrap cleanly into UserDto.
  const body = await mutation<unknown>('/auth/login', 'POST', { username, password });
  return extractUserDto(body, 'Sign-in');
}

export async function signUp(
  username: string,
  displayName: string,
  password: string,
): Promise<UserDto> {
  const body = await mutation<unknown>('/auth/register', 'POST', {
    username,
    displayName,
    password,
  });
  return extractUserDto(body, 'Registration');
}

export async function endSession(): Promise<void> {
  await mutation<void>('/auth/logout', 'POST');
}

export async function listWorkspaces(signal?: AbortSignal): Promise<WorkspaceDto[]> {
  return typed<WorkspaceDto[]>('/workspaces', signal);
}

export async function createWorkspace(name: string, slug: string): Promise<WorkspaceDto> {
  return mutation<WorkspaceDto>('/workspaces', 'POST', { name, slug });
}

export async function renameWorkspace(id: string, name: string): Promise<WorkspaceDto> {
  return mutation<WorkspaceDto>(`/workspaces/${id}`, 'PATCH', { name });
}

export async function deleteWorkspace(id: string): Promise<void> {
  await mutation<void>(`/workspaces/${id}`, 'DELETE');
}

export async function listMembers(
  workspaceId: string,
  signal?: AbortSignal,
): Promise<WorkspaceMemberDto[]> {
  return typed<WorkspaceMemberDto[]>(`/workspaces/${workspaceId}/members`, signal);
}

export async function grantMember(
  workspaceId: string,
  username: string,
  role: WorkspaceRole,
): Promise<void> {
  await mutation<void>(`/workspaces/${workspaceId}/members`, 'POST', { username, role });
}

export async function removeMember(workspaceId: string, userId: string): Promise<void> {
  await mutation<void>(`/workspaces/${workspaceId}/members/${userId}`, 'DELETE');
}

export async function listApplications(
  workspaceId: string,
  signal?: AbortSignal,
): Promise<ApplicationDto[]> {
  return typed<ApplicationDto[]>(`/workspaces/${workspaceId}/applications`, signal);
}

export async function createApplication(
  workspaceId: string,
  name: string,
  slug: string,
): Promise<ApplicationDto> {
  return mutation<ApplicationDto>(`/workspaces/${workspaceId}/applications`, 'POST', {
    name,
    slug,
  });
}

export async function updateApplication(
  workspaceId: string,
  applicationId: string,
  updates: { name: string; slug: string; enabled: boolean },
): Promise<ApplicationDto> {
  return mutation<ApplicationDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}`,
    'PATCH',
    updates,
  );
}

export async function deleteApplication(workspaceId: string, applicationId: string): Promise<void> {
  await mutation<void>(`/workspaces/${workspaceId}/applications/${applicationId}`, 'DELETE');
}

export async function listApiKeys(
  workspaceId: string,
  applicationId: string,
  signal?: AbortSignal,
): Promise<ApiKeyDto[]> {
  return typed<ApiKeyDto[]>(
    `/workspaces/${workspaceId}/applications/${applicationId}/api-keys`,
    signal,
  );
}

export async function createApiKey(
  workspaceId: string,
  applicationId: string,
  name: string,
): Promise<CreatedApiKeyDto> {
  return mutation<CreatedApiKeyDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}/api-keys`,
    'POST',
    { name },
  );
}

export async function rotateApiKey(
  workspaceId: string,
  applicationId: string,
  keyId: string,
): Promise<CreatedApiKeyDto> {
  return mutation<CreatedApiKeyDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}/api-keys/${keyId}/rotate`,
    'POST',
  );
}

export async function revokeApiKey(
  workspaceId: string,
  applicationId: string,
  keyId: string,
): Promise<ApiKeyDto> {
  return mutation<ApiKeyDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}/api-keys/${keyId}/revoke`,
    'POST',
  );
}

export async function listEndpoints(
  workspaceId: string,
  applicationId: string,
  signal?: AbortSignal,
  includeDeleted?: boolean,
): Promise<EndpointDto[]> {
  const qs = includeDeleted === undefined ? '' : `?includeDeleted=${includeDeleted}`;
  return typed<EndpointDto[]>(
    `/workspaces/${workspaceId}/applications/${applicationId}/endpoints${qs}`,
    signal,
  );
}

export async function getEndpoint(
  workspaceId: string,
  applicationId: string,
  endpointId: string,
  signal?: AbortSignal,
): Promise<EndpointDto> {
  return typed<EndpointDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}/endpoints/${endpointId}`,
    signal,
  );
}

export async function createEndpoint(
  workspaceId: string,
  applicationId: string,
  name: string,
  url: string,
): Promise<CreatedEndpointDto> {
  return mutation<CreatedEndpointDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}/endpoints`,
    'POST',
    { name, url },
  );
}

export async function updateEndpoint(
  workspaceId: string,
  applicationId: string,
  endpointId: string,
  patch: { name?: string; url?: string },
): Promise<EndpointDto> {
  return mutation<EndpointDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}/endpoints/${endpointId}`,
    'PATCH',
    patch,
  );
}

export async function pingEndpoint(
  workspaceId: string,
  applicationId: string,
  endpointId: string,
): Promise<EndpointPingResultDto> {
  return mutation<EndpointPingResultDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}/endpoints/${endpointId}/ping`,
    'POST',
  );
}

export async function updateEndpointStatus(
  workspaceId: string,
  applicationId: string,
  endpointId: string,
  status: 'ACTIVE' | 'PAUSED' | 'DISABLED',
  reason?: DisableReason,
): Promise<EndpointDto> {
  return mutation<EndpointDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}/endpoints/${endpointId}/status`,
    'POST',
    reason ? { status, reason } : { status },
  );
}

export async function deleteEndpoint(
  workspaceId: string,
  applicationId: string,
  endpointId: string,
): Promise<EndpointDto> {
  return mutation<EndpointDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}/endpoints/${endpointId}`,
    'DELETE',
  );
}

export async function listSubscriptions(
  workspaceId: string,
  applicationId: string,
  endpointId: string,
  signal?: AbortSignal,
): Promise<SubscriptionDto[]> {
  return typed<SubscriptionDto[]>(
    `/workspaces/${workspaceId}/applications/${applicationId}/endpoints/${endpointId}/subscriptions`,
    signal,
  );
}

export async function addSubscription(
  workspaceId: string,
  applicationId: string,
  endpointId: string,
  eventType: string,
): Promise<SubscriptionDto> {
  return mutation<SubscriptionDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}/endpoints/${endpointId}/subscriptions`,
    'POST',
    { eventType },
  );
}

export async function removeSubscription(
  workspaceId: string,
  applicationId: string,
  endpointId: string,
  subscriptionId: string,
): Promise<void> {
  await mutation<void>(
    `/workspaces/${workspaceId}/applications/${applicationId}/endpoints/${endpointId}/subscriptions/${subscriptionId}`,
    'DELETE',
  );
}

export async function listEndpointSecrets(
  workspaceId: string,
  applicationId: string,
  endpointId: string,
  signal?: AbortSignal,
): Promise<SecretMetadataDto[]> {
  return typed<SecretMetadataDto[]>(
    `/workspaces/${workspaceId}/applications/${applicationId}/endpoints/${endpointId}/secrets`,
    signal,
  );
}

export async function rotateEndpointSecret(
  workspaceId: string,
  applicationId: string,
  endpointId: string,
): Promise<{ signingSecret: string }> {
  return mutation<{ signingSecret: string }>(
    `/workspaces/${workspaceId}/applications/${applicationId}/endpoints/${endpointId}/secret/rotate`,
    'POST',
  );
}

export async function retireEndpointSecret(
  workspaceId: string,
  applicationId: string,
  endpointId: string,
  secretId: string,
): Promise<SecretMetadataDto> {
  return mutation<SecretMetadataDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}/endpoints/${endpointId}/secrets/${secretId}/retire`,
    'POST',
  );
}

export async function listEvents(
  workspaceId: string,
  applicationId: string,
  filters: {
    eventType?: string;
    q?: string;
    from?: string;
    to?: string;
    hasDeliveries?: boolean;
    cursor?: string | null;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<PageResponseDto<EventSummaryDto>> {
  return typed<PageResponseDto<EventSummaryDto>>(
    `/workspaces/${workspaceId}/applications/${applicationId}/events${buildQuery(filters)}`,
    signal,
  );
}

export async function ingestEvent(options: {
  apiKey: string;
  eventType: string;
  contentType: string;
  idempotencyKey: string;
  payloadText: string;
}): Promise<{ eventId: string; duplicate: boolean }> {
  return (await apiFetch(`${BASE}/events`, {
    method: 'POST',
    headers: {
      'Content-Type': options.contentType.trim() || 'application/json',
      Authorization: `Bearer ${options.apiKey.trim()}`,
      'Idempotency-Key': options.idempotencyKey.trim(),
      'X-Vouchwire-Event-Type': options.eventType.trim(),
    },
    body: options.payloadText,
  })) as { eventId: string; duplicate: boolean };
}

export async function getEventDetail(
  workspaceId: string,
  applicationId: string,
  eventId: string,
  signal?: AbortSignal,
): Promise<EventDetailDto> {
  return typed<EventDetailDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}/events/${eventId}`,
    signal,
  );
}

export async function listDeliveries(
  workspaceId: string,
  applicationId: string,
  filters: {
    status?: DeliveryStatus | '';
    endpointId?: string;
    eventId?: string;
    errorCategory?: string;
    from?: string;
    to?: string;
    cursor?: string | null;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<PageResponseDto<DeliverySummaryDto>> {
  return typed<PageResponseDto<DeliverySummaryDto>>(
    `/workspaces/${workspaceId}/applications/${applicationId}/deliveries${buildQuery(filters)}`,
    signal,
  );
}

export async function getWorkspaceSummary(
  workspaceId: string,
  signal?: AbortSignal,
): Promise<WorkspaceSummaryDto> {
  return typed<WorkspaceSummaryDto>(`/workspaces/${workspaceId}/summary`, signal);
}

export async function getApplicationSummary(
  workspaceId: string,
  applicationId: string,
  signal?: AbortSignal,
): Promise<ApplicationSummaryDto> {
  return typed<ApplicationSummaryDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}/summary`,
    signal,
  );
}

export async function getDeliveryDetail(
  workspaceId: string,
  applicationId: string,
  deliveryId: string,
  signal?: AbortSignal,
): Promise<DeliveryDetailDto> {
  return typed<DeliveryDetailDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}/deliveries/${deliveryId}`,
    signal,
  );
}

export async function retryDeliveryNow(
  workspaceId: string,
  applicationId: string,
  deliveryId: string,
): Promise<DeliverySummaryDto> {
  return mutation<DeliverySummaryDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}/deliveries/${deliveryId}/retry`,
    'POST',
  );
}

export async function replayDelivery(
  workspaceId: string,
  applicationId: string,
  deliveryId: string,
): Promise<DeliverySummaryDto> {
  return mutation<DeliverySummaryDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}/deliveries/${deliveryId}/replay`,
    'POST',
  );
}

export async function batchReplayEndpointDeliveries(
  workspaceId: string,
  applicationId: string,
  endpointId: string,
  options: { limit?: number; from?: string; to?: string } = {},
): Promise<BatchReplayResultDto> {
  return mutation<BatchReplayResultDto>(
    `/workspaces/${workspaceId}/applications/${applicationId}/endpoints/${endpointId}/deliveries/replay`,
    'POST',
    options,
  );
}

export async function listAuditEvents(
  workspaceId: string,
  filters: {
    targetType?: string;
    targetId?: string;
    action?: string;
    cursor?: string | null;
    limit?: number;
  } = {},
  signal?: AbortSignal,
): Promise<PageResponseDto<AuditEventDto>> {
  return typed<PageResponseDto<AuditEventDto>>(
    `/workspaces/${workspaceId}/audit-events${buildQuery(filters)}`,
    signal,
  );
}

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

export async function apiFetch(path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(path, {
    ...init,
    credentials: 'include',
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
}

export async function fetchReadiness(signal?: AbortSignal): Promise<ReadinessResponse> {
  const response = await fetch('/actuator/health/readiness', {
    headers: { Accept: 'application/json' },
    signal: signal ?? null,
  });
  const body: unknown = await readJson(response);
  if (!isRecord(body) || typeof body.status !== 'string') {
    throw new ApiClientError(
      response.status,
      parseErrorBody(body),
      'Readiness response was not understood.',
    );
  }
  if (!response.ok && response.status !== 503) {
    throw new ApiClientError(
      response.status,
      parseErrorBody(body),
      `Readiness request failed (${response.status}).`,
    );
  }
  return body as unknown as ReadinessResponse;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/* ------------------------------------------------------------------ */
/* Core platform: cookie sessions, workspaces (tenants), applications  */
/* ------------------------------------------------------------------ */

const BASE = '/api/v1';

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

export async function fetchCurrentUser(signal?: AbortSignal): Promise<UserDto> {
  return typed<UserDto>('/auth/me', signal);
}

export async function signIn(username: string, password: string): Promise<UserDto> {
  return mutation<UserDto>('/auth/login', 'POST', { username, password });
}

export async function signUp(
  username: string,
  displayName: string,
  password: string,
): Promise<UserDto> {
  return mutation<UserDto>('/auth/register', 'POST', { username, displayName, password });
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

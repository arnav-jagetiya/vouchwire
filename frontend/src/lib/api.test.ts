import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, apiFetch, fetchReadiness, getPublicApiBaseUrl, signIn } from './api';
import { routeBreadcrumb, routeTitle } from './routes';

describe('API client & routes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('normalizes canonical error envelopes without exposing raw response objects', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Check the fields.',
            correlationId: 'req-1',
            details: [{ field: 'name', reason: 'must not be blank' }],
          },
        }),
        { status: 400 },
      ),
    );
    const error = await apiFetch('/api/v1/test').catch((value: unknown) => value);
    expect(error).toBeInstanceOf(ApiClientError);
    expect(error).toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
      correlationId: 'req-1',
      details: [{ field: 'name', reason: 'must not be blank' }],
    });
  });

  it('uses a safe fallback for a non-JSON failure', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('not json', { status: 502 }));
    await expect(apiFetch('/api/v1/test')).rejects.toMatchObject({
      code: 'HTTP_ERROR',
      message: 'Request failed (502).',
    });
  });

  it('accepts a 503 readiness payload so the UI can show a real DOWN state', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'DOWN', components: { db: { status: 'DOWN' } } }), {
        status: 503,
      }),
    );
    await expect(fetchReadiness()).resolves.toMatchObject({
      status: 'DOWN',
      components: { db: { status: 'DOWN' } },
    });
  });

  it('rejects an unrecognized readiness payload', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    await expect(fetchReadiness()).rejects.toThrow('Readiness response was not understood.');
  });

  it('aborts hung requests with REQUEST_TIMEOUT (NX-DEF-011)', async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        }),
    );

    const request = apiFetch('/api/v1/slow').catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(15_500);
    const error = await request;
    expect(error).toBeInstanceOf(ApiClientError);
    expect(error).toMatchObject({
      code: 'REQUEST_TIMEOUT',
      status: 408,
    });
  });

  it('maps application console routes to accessible titles and breadcrumbs', () => {
    expect(routeBreadcrumb('/workspaces/ws-1/applications/app-1')).toEqual({
      section: 'Applications',
      current: 'Console',
    });
    expect(routeTitle('/workspaces/ws-1/applications/app-1')).toBe('Application Console');
  });

  it('unwraps SessionResponse { user, expiresAt } returned by POST /auth/login into UserDto', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/auth/csrf')) {
        return new Response(
          JSON.stringify({ headerName: 'X-XSRF-TOKEN', parameterName: '_csrf', token: 'tok-1' }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          user: {
            id: 'u-1',
            username: 'demo_owner',
            displayName: 'Elena Vance',
            createdAt: '2026-12-15T10:00:00Z',
          },
          expiresAt: '2026-12-16T10:00:00Z',
        }),
        { status: 200 },
      );
    });

    await expect(signIn('demo_owner', 'DemoPass!Vouchwire2026')).resolves.toEqual({
      id: 'u-1',
      username: 'demo_owner',
      displayName: 'Elena Vance',
      createdAt: '2026-12-15T10:00:00Z',
    });
  });

  it('rejects a malformed sign-in response that lacks user identity fields', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ expiresAt: '2026-12-16T10:00:00Z' }), { status: 200 }),
    );
    await expect(signIn('demo_owner', 'DemoPass!Vouchwire2026')).rejects.toThrow(
      'Sign-in response was not understood.',
    );
  });

  it('derives public API base URL from active origin or VITE_API_ORIGIN without hardcoded ports', () => {
    vi.unstubAllEnvs();
    expect(getPublicApiBaseUrl('http://localhost:5173')).toBe('http://localhost:5173/api/v1');
    expect(getPublicApiBaseUrl('http://localhost:5175/')).toBe('http://localhost:5175/api/v1');
    expect(getPublicApiBaseUrl('')).toBe('/api/v1');

    vi.stubEnv('VITE_API_ORIGIN', 'https://api.vouchwire.example/');
    expect(getPublicApiBaseUrl('http://localhost:5173')).toBe(
      'https://api.vouchwire.example/api/v1',
    );
    vi.unstubAllEnvs();
  });
});

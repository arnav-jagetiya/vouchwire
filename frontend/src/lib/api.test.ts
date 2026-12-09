import { describe, expect, it, vi } from 'vitest';
import { ApiClientError, apiFetch, fetchReadiness } from './api';

describe('API client', () => {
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
});

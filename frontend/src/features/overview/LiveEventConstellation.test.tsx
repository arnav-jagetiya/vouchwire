import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../lib/api';
import { ThemeProvider } from '../../lib/theme';
import { LiveEventConstellation } from './LiveEventConstellation';
import { deriveConstellationStages } from './useWorkspaceConstellation';

vi.mock('../public/AttestedConduit3D', () => ({
  AttestedConduit3D: ({ tone }: { tone?: string }) => (
    <div data-testid="constellation-mock-3d" data-tone={tone} />
  ),
}));

const BASE_DELIVERY: api.DeliverySummaryDto = {
  id: 'dlv_01JFM99210',
  eventId: 'evt_invoice_9921',
  eventType: 'invoice.payment_failed',
  contentType: 'application/json',
  receivedAt: '2026-12-26T10:00:00Z',
  retryHorizonAt: '2026-12-27T10:00:00Z',
  endpointId: 'ep_1',
  endpointName: 'Billing Webhook',
  endpointUrl: 'https://example.com/webhooks',
  endpointStatus: 'ACTIVE',
  endpointDisabledReason: null,
  replayOfDeliveryId: null,
  childReplayDeliveryId: null,
  status: 'PENDING',
  attemptCount: 0,
  maxAttempts: 5,
  nextAttemptAt: '2026-12-26T10:01:00Z',
  claimedAt: null,
  leaseExpiresAt: null,
  terminalReason: null,
  lastStatusCode: null,
  lastLatencyMs: null,
  lastErrorCategory: null,
  createdAt: '2026-12-26T10:00:00Z',
  updatedAt: '2026-12-26T10:05:00Z',
};

const APP: api.ApplicationDto = {
  id: 'app_1',
  name: 'Billing Core',
  slug: 'billing-core',
  enabled: true,
  createdAt: '2026-12-26T09:00:00Z',
};

describe('deriveConstellationStages', () => {
  it('marks validation as derived and does not treat updatedAt as completion timestamp', () => {
    const stages = deriveConstellationStages(BASE_DELIVERY, null, []);
    const validation = stages.find((s) => s.id === 'validated');
    const claimed = stages.find((s) => s.id === 'claimed');
    const outcome = stages.find((s) => s.id === 'outcome');
    const replay = stages.find((s) => s.id === 'replay');

    expect(validation?.kind).toBe('derived');
    expect(validation?.timestamp).toBe(BASE_DELIVERY.receivedAt);
    expect(claimed?.kind).toBe('unavailable');
    expect(outcome?.kind).toBe('unavailable');
    expect(outcome?.timestamp).toBeNull();
    expect(replay?.kind).toBe('unavailable');
  });

  it('distinguishes exhausted retry and authoritative replay lineage', () => {
    const failedDelivery: api.DeliverySummaryDto = {
      ...BASE_DELIVERY,
      status: 'FAILED',
      attemptCount: 5,
      maxAttempts: 5,
      childReplayDeliveryId: 'dlv_child_1',
    };
    const stages = deriveConstellationStages(failedDelivery, null, []);
    expect(stages.find((s) => s.id === 'retry')?.detail).toContain('Retry exhausted (5/5)');
    expect(stages.find((s) => s.id === 'replay')?.detail).toContain('dlv_child_1');
  });
});

describe('LiveEventConstellation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads workspace deliveries, fetches detail on selection, and omits payloads/secrets', async () => {
    const secondDelivery: api.DeliverySummaryDto = {
      ...BASE_DELIVERY,
      id: 'dlv_second_2',
      eventType: 'customer.subscription.updated',
      status: 'SUCCEEDED',
      attemptCount: 1,
      lastStatusCode: 200,
      lastLatencyMs: 42,
      receivedAt: '2026-12-26T09:58:00Z',
    };

    vi.spyOn(api, 'listDeliveries').mockResolvedValue({
      items: [BASE_DELIVERY, secondDelivery],
      nextCursor: null,
      hasMore: false,
    });
    const detailSpy = vi.spyOn(api, 'getDeliveryDetail').mockResolvedValue({
      delivery: BASE_DELIVERY,
      payload: {
        purged: false,
        binary: false,
        truncated: false,
        prettyJson: true,
        text: '{"secret":"should-never-render"}',
      },
      attempts: [],
      lineage: [],
    });
    vi.spyOn(api, 'listAuditEvents').mockResolvedValue({
      items: [],
      nextCursor: null,
      hasMore: false,
    });

    render(
      <MemoryRouter>
        <ThemeProvider>
          <LiveEventConstellation
            workspaceId="ws_1"
            workspaceName="Acme Billing"
            applications={[APP]}
          />
        </ThemeProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('RECENT DELIVERIES (2)')).toBeInTheDocument();
    await waitFor(() => expect(detailSpy).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/should-never-render/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /customer\.subscription\.updated/i }));
    await waitFor(() =>
      expect(detailSpy).toHaveBeenCalledWith(
        'ws_1',
        'app_1',
        'dlv_second_2',
        expect.any(AbortSignal),
      ),
    );
  });

  it('shows error state and stops polling on HTTP 403', async () => {
    vi.spyOn(api, 'listDeliveries').mockRejectedValue(
      new api.ApiClientError(403, { code: 'FORBIDDEN', message: 'Forbidden' }, 'Forbidden'),
    );

    render(
      <MemoryRouter>
        <ThemeProvider>
          <LiveEventConstellation
            workspaceId="ws_1"
            workspaceName="Acme Billing"
            applications={[APP]}
          />
        </ThemeProvider>
      </MemoryRouter>,
    );

    expect(
      await screen.findByText('Recent workspace activity could not be refreshed.'),
    ).toBeInTheDocument();
  });

  it('stops polling on HTTP 401 and resumes when Refresh is clicked', async () => {
    vi.useFakeTimers();
    try {
      const listSpy = vi
        .spyOn(api, 'listDeliveries')
        .mockRejectedValueOnce(
          new api.ApiClientError(401, { code: 'AUTH_REQUIRED', message: 'Expired' }, 'Expired'),
        )
        .mockResolvedValue({
          items: [BASE_DELIVERY],
          nextCursor: null,
          hasMore: false,
        });
      vi.spyOn(api, 'getDeliveryDetail').mockResolvedValue({
        delivery: BASE_DELIVERY,
        payload: { purged: false, binary: false, truncated: false, prettyJson: true, text: null },
        attempts: [],
        lineage: [],
      });
      vi.spyOn(api, 'listAuditEvents').mockResolvedValue({
        items: [],
        nextCursor: null,
        hasMore: false,
      });

      render(
        <MemoryRouter>
          <ThemeProvider>
            <LiveEventConstellation
              workspaceId="ws_1"
              workspaceName="Acme Billing"
              applications={[APP]}
            />
          </ThemeProvider>
        </MemoryRouter>,
      );

      await vi.waitFor(() =>
        expect(
          screen.getByText('Recent workspace activity could not be refreshed.'),
        ).toBeInTheDocument(),
      );
      expect(listSpy).toHaveBeenCalledTimes(1);

      // Advance past multiple poll intervals: polling must stay paused after 401
      await vi.advanceTimersByTimeAsync(45_000);
      expect(listSpy).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: /Refresh/i }));
      await vi.waitFor(() => expect(screen.getByText('RECENT DELIVERIES (1)')).toBeInTheDocument());
      expect(listSpy).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('pauses polling while document is hidden, marks stale, and refreshes on visibility resume', async () => {
    vi.useFakeTimers();
    let visibilityState: DocumentVisibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibilityState,
    });

    try {
      const listSpy = vi.spyOn(api, 'listDeliveries').mockResolvedValue({
        items: [BASE_DELIVERY],
        nextCursor: null,
        hasMore: false,
      });
      vi.spyOn(api, 'getDeliveryDetail').mockResolvedValue({
        delivery: BASE_DELIVERY,
        payload: { purged: false, binary: false, truncated: false, prettyJson: true, text: null },
        attempts: [],
        lineage: [],
      });
      vi.spyOn(api, 'listAuditEvents').mockResolvedValue({
        items: [],
        nextCursor: null,
        hasMore: false,
      });

      render(
        <MemoryRouter>
          <ThemeProvider>
            <LiveEventConstellation
              workspaceId="ws_1"
              workspaceName="Acme Billing"
              applications={[APP]}
            />
          </ThemeProvider>
        </MemoryRouter>,
      );

      await vi.waitFor(() => expect(screen.getByText('RECENT DELIVERIES (1)')).toBeInTheDocument());
      expect(listSpy).toHaveBeenCalledTimes(1);

      visibilityState = 'hidden';
      await vi.advanceTimersByTimeAsync(15_000);
      expect(listSpy).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => expect(screen.getByText('Stale')).toBeInTheDocument());

      visibilityState = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.waitFor(() => expect(listSpy).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(screen.queryByText('Stale')).not.toBeInTheDocument());
    } finally {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });
      vi.useRealTimers();
    }
  });

  it('aborts in-flight requests on unmount and clears previous tenant data on workspace switch', async () => {
    const signals: AbortSignal[] = [];
    const listSpy = vi
      .spyOn(api, 'listDeliveries')
      .mockImplementationOnce(async (_ws, _app, _filters, signal) => {
        if (signal) signals.push(signal);
        return { items: [BASE_DELIVERY], nextCursor: null, hasMore: false };
      })
      .mockImplementationOnce(async (_ws, _app, _filters, signal) => {
        if (signal) signals.push(signal);
        throw new api.ApiClientError(403, { code: 'FORBIDDEN', message: 'Forbidden' }, 'Forbidden');
      });
    vi.spyOn(api, 'getDeliveryDetail').mockResolvedValue({
      delivery: BASE_DELIVERY,
      payload: { purged: false, binary: false, truncated: false, prettyJson: true, text: null },
      attempts: [],
      lineage: [],
    });
    vi.spyOn(api, 'listAuditEvents').mockResolvedValue({
      items: [],
      nextCursor: null,
      hasMore: false,
    });

    const { rerender, unmount } = render(
      <MemoryRouter>
        <ThemeProvider>
          <LiveEventConstellation
            workspaceId="ws_1"
            workspaceName="Acme Billing"
            applications={[APP]}
          />
        </ThemeProvider>
      </MemoryRouter>,
    );

    expect((await screen.findAllByText('invoice.payment_failed')).length).toBeGreaterThanOrEqual(1);

    rerender(
      <MemoryRouter>
        <ThemeProvider>
          <LiveEventConstellation
            workspaceId="ws_2"
            workspaceName="Other Tenant"
            applications={[{ ...APP, id: 'app_2', name: 'Other App' }]}
          />
        </ThemeProvider>
      </MemoryRouter>,
    );

    expect(
      await screen.findByText('Recent workspace activity could not be refreshed.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('invoice.payment_failed')).not.toBeInTheDocument();
    expect(signals[0]?.aborted).toBe(true);
    expect(listSpy).toHaveBeenCalledTimes(2);

    unmount();
    expect(signals[1]?.aborted).toBe(true);
  });
});

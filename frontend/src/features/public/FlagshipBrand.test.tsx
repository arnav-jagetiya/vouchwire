import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { VouchwireMark } from '../../components/VouchwireMark';
import { ThemeProvider } from '../../lib/theme';
import { SessionContext } from '../session/session-context';
import { AttestedConduitStage } from './AttestedConduitStage';
import { ConduitFlowBanner } from './ConduitFlowBanner';
import LandingPage from './LandingPage';
import { LANDING_SCENARIOS } from './landingScenarios';
import { ReplayLineagePreview } from './ReplayLineagePreview';

describe('VouchwireMark', () => {
  it('renders scalable Attested Conduit geometry at 16px, 24px, and 48px', () => {
    const { container, rerender } = render(<VouchwireMark size={16} />);
    const svg16 = container.querySelector('svg');
    expect(svg16).toHaveAttribute('width', '16');
    expect(svg16).toHaveAttribute('height', '16');
    expect(svg16).toHaveAttribute('viewBox', '0 0 64 64');

    rerender(<VouchwireMark size={24} variant="mono" />);
    const svg24 = container.querySelector('svg');
    expect(svg24).toHaveAttribute('width', '24');

    rerender(<VouchwireMark size={48} decorative={false} />);
    expect(screen.getByRole('img', { name: 'Vouchwire' })).toHaveAttribute('width', '48');
  });
});

describe('ConduitFlowBanner', () => {
  it('renders the four webhook lifecycle stages for the active scenario', () => {
    const replayScenario = LANDING_SCENARIOS.find((s) => s.id === 'replay') ?? LANDING_SCENARIOS[0];
    if (!replayScenario) {
      throw new Error('Missing replay scenario');
    }
    render(<ConduitFlowBanner scenario={replayScenario} />);

    expect(screen.getByLabelText('Webhook lifecycle conduit')).toBeInTheDocument();
    expect(screen.getByText('01 · EVENT')).toBeInTheDocument();
    expect(screen.getByText('02 · DELIVERY')).toBeInTheDocument();
    expect(screen.getByText('03 · OUTCOME')).toBeInTheDocument();
    expect(screen.getByText('04 · RECOVERY')).toBeInTheDocument();
    expect(screen.getByText('D0 -> D1')).toBeInTheDocument();
  });
});

describe('LandingPage authenticated workspace folio', () => {
  it('renders onboarding empty state without fabricating events when authenticated user has no workspaces', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    render(
      <MemoryRouter>
        <ThemeProvider>
          <SessionContext.Provider
            value={{
              state: {
                kind: 'authenticated',
                user: {
                  id: 'u1',
                  username: 'owner1',
                  displayName: 'Owner',
                  createdAt: '2026-12-25T00:00:00Z',
                },
              },
              signInWith: vi.fn(),
              signUpWith: vi.fn(),
              signOut: vi.fn(),
              reportExpired: vi.fn(),
              retry: vi.fn(),
            }}
          >
            <LandingPage />
          </SessionContext.Provider>
        </ThemeProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: /Open Operations Console/i })).toHaveAttribute(
      'href',
      '/console',
    );
    await waitFor(() => {
      expect(screen.getByText('No workspace events yet')).toBeVisible();
    });
    expect(screen.getByRole('link', { name: /Create your first workspace/i })).toHaveAttribute(
      'href',
      '/workspaces',
    );
    vi.restoreAllMocks();
  });

  it('selects the newest delivery across multiple applications, renders replay lineage, and omits payloads/secrets', async () => {
    const ws = {
      id: 'ws-1',
      name: 'Acme Prod',
      slug: 'acme-prod',
      createdAt: '2026-12-25T00:00:00Z',
    };
    const app1 = {
      id: 'app-1',
      workspaceId: 'ws-1',
      name: 'Billing',
      slug: 'billing',
      enabled: true,
      createdAt: '2026-12-25T00:00:00Z',
    };
    const app2 = {
      id: 'app-2',
      workspaceId: 'ws-1',
      name: 'Orders',
      slug: 'orders',
      enabled: true,
      createdAt: '2026-12-25T01:00:00Z',
    };
    const olderDelivery = {
      id: 'dlv-old',
      eventId: 'evt-old',
      eventType: 'invoice.paid',
      contentType: 'application/json',
      receivedAt: '2026-12-25T09:00:00Z',
      retryHorizonAt: '2026-12-28T09:00:00Z',
      endpointId: 'ep-1',
      endpointName: 'Billing Hook',
      endpointUrl: 'https://example.com/billing',
      endpointStatus: 'ACTIVE',
      endpointDisabledReason: null,
      replayOfDeliveryId: null,
      childReplayDeliveryId: null,
      status: 'SUCCEEDED',
      attemptCount: 1,
      maxAttempts: 5,
      nextAttemptAt: null,
      claimedAt: null,
      leaseExpiresAt: null,
      terminalReason: null,
      lastStatusCode: 200,
      lastLatencyMs: 32,
      lastErrorCategory: null,
      createdAt: '2026-12-25T09:00:00Z',
      updatedAt: '2026-12-25T09:00:00Z',
    };
    const newerDelivery = {
      ...olderDelivery,
      id: 'dlv-new',
      eventId: 'evt-new',
      eventType: 'order.fulfilled',
      replayOfDeliveryId: 'dlv-parent-0',
      lastLatencyMs: 47,
      createdAt: '2026-12-25T11:30:00Z',
      updatedAt: '2026-12-25T11:30:00Z',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/workspaces')) {
        return Promise.resolve(
          new Response(JSON.stringify([ws]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      if (url.endsWith('/workspaces/ws-1/applications')) {
        return Promise.resolve(
          new Response(JSON.stringify([app1, app2]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      if (url.includes('/applications/app-1/deliveries')) {
        return Promise.resolve(
          new Response(JSON.stringify({ items: [olderDelivery], nextCursor: null }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      if (url.includes('/applications/app-2/deliveries')) {
        return Promise.resolve(
          new Response(JSON.stringify({ items: [newerDelivery], nextCursor: null }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });

    render(
      <MemoryRouter>
        <ThemeProvider>
          <SessionContext.Provider
            value={{
              state: {
                kind: 'authenticated',
                user: {
                  id: 'u1',
                  username: 'owner1',
                  displayName: 'Owner',
                  createdAt: '2026-12-25T00:00:00Z',
                },
              },
              signInWith: vi.fn(),
              signUpWith: vi.fn(),
              signOut: vi.fn(),
              reportExpired: vi.fn(),
              retry: vi.fn(),
            }}
          >
            <LandingPage />
          </SessionContext.Provider>
        </ThemeProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'order.fulfilled' })).toBeVisible();
    });
    expect(screen.getAllByText(/Replay child of dlv-parent-0/).length).toBeGreaterThan(0);
    expect(screen.queryByText('invoice.paid')).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Inspect live delivery in Delivery Inspector/i }),
    ).toHaveAttribute('href', '/inspector?workspaceId=ws-1&applicationId=app-2&deliveryId=dlv-new');
    vi.restoreAllMocks();
  });

  it.each([401, 403, 404])(
    'shows safe unavailable state without leaking tenant details when API returns HTTP %s',
    async (statusCode) => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({ code: 'ERR', message: 'Denied' }), {
          status: statusCode,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      render(
        <MemoryRouter>
          <ThemeProvider>
            <SessionContext.Provider
              value={{
                state: {
                  kind: 'authenticated',
                  user: {
                    id: 'u1',
                    username: 'viewer1',
                    displayName: 'Viewer',
                    createdAt: '2026-12-25T00:00:00Z',
                  },
                },
                signInWith: vi.fn(),
                signUpWith: vi.fn(),
                signOut: vi.fn(),
                reportExpired: vi.fn(),
                retry: vi.fn(),
              }}
            >
              <LandingPage />
            </SessionContext.Provider>
          </ThemeProvider>
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Workspace telemetry unavailable')).toBeVisible();
      });
      expect(screen.queryByText('Denied')).not.toBeInTheDocument();
      vi.restoreAllMocks();
    },
  );
});

describe('AttestedConduitStage and ReplayLineagePreview', () => {
  it('renders the canonical octahedral sculpture and replay lineage preview', () => {
    const replayScenario = LANDING_SCENARIOS.find((s) => s.id === 'replay') ?? LANDING_SCENARIOS[0];
    if (!replayScenario) {
      throw new Error('Missing replay scenario');
    }

    const { container } = render(
      <ThemeProvider>
        <AttestedConduitStage />
        <ReplayLineagePreview scenario={replayScenario} />
      </ThemeProvider>,
    );

    expect(container.querySelector('.vw-octahedron-body polygon')).toBeInTheDocument();
    expect(screen.getByLabelText('Replay lineage preview')).toBeInTheDocument();
    expect(screen.getByText('D0 -> D1 · Audit intact')).toBeVisible();
  });
});

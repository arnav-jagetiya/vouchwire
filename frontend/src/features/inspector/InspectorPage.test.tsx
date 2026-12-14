import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReplayLineageGraph } from './ReplayLineageGraph';
import InspectorPage from './InspectorPage';
import { SessionContext, type SessionValue } from '../session/session-context';
import * as api from '../../lib/api';
import { renderWithTheme } from '../../test/render';

function makeSession(username = 'alice'): SessionValue {
  return {
    state: {
      kind: 'authenticated',
      user: {
        id: 'u-1',
        username,
        displayName: 'Alice',
        createdAt: '2026-12-01T00:00:00Z',
      },
    },
    signInWith: vi.fn(),
    signUpWith: vi.fn(),
    signOut: vi.fn(),
    reportExpired: vi.fn(),
    retry: vi.fn(),
  };
}

const WORKSPACE: api.WorkspaceDto = {
  id: 'ws-1',
  name: 'Prod Ops',
  slug: 'prod-ops',
  createdAt: '2026-12-01T00:00:00Z',
};

const APP: api.ApplicationDto = {
  id: 'app-1',
  name: 'billing',
  slug: 'billing',
  enabled: true,
  createdAt: '2026-12-01T00:00:00Z',
};

const DELIVERY_SUMMARY: api.DeliverySummaryDto = {
  id: 'del-1',
  eventId: 'evt-1',
  eventType: 'invoice.paid',
  contentType: 'application/json',
  receivedAt: '2026-12-10T10:00:00Z',
  retryHorizonAt: '2026-12-20T10:00:00Z',
  endpointId: 'ep-1',
  endpointName: 'Billing receiver',
  endpointUrl: 'https://hooks.example.com/billing',
  endpointStatus: 'DISABLED',
  endpointDisabledReason: 'SECURITY',
  replayOfDeliveryId: null,
  childReplayDeliveryId: null,
  status: 'FAILED',
  attemptCount: 2,
  maxAttempts: 8,
  nextAttemptAt: null,
  claimedAt: null,
  leaseExpiresAt: null,
  terminalReason: 'SSRF_BLOCKED',
  lastStatusCode: null,
  lastLatencyMs: null,
  lastErrorCategory: 'SECURITY_POLICY',
  createdAt: '2026-12-10T10:00:01Z',
  updatedAt: '2026-12-10T10:01:00Z',
};

describe('ReplayLineageGraph & InspectorPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('switches delivery selection when clicking a node in ReplayLineageGraph', async () => {
    const user = userEvent.setup();
    const onSelectDelivery = vi.fn();
    renderWithTheme(
      <ReplayLineageGraph
        eventType="invoice.paid"
        eventId="evt-12345678"
        activeDeliveryId="del-1"
        onSelectDelivery={onSelectDelivery}
        nodes={[
          {
            id: 'del-0',
            replayOfDeliveryId: null,
            status: 'FAILED',
            terminalReason: 'ATTEMPTS_EXHAUSTED',
            attemptCount: 8,
            maxAttempts: 8,
            lastStatusCode: 503,
            lastErrorCategory: 'HTTP_503',
            createdAt: '2026-12-10T09:00:00Z',
            sequence: 0,
          },
          {
            id: 'del-1',
            replayOfDeliveryId: 'del-0',
            status: 'SUCCEEDED',
            terminalReason: null,
            attemptCount: 1,
            maxAttempts: 8,
            lastStatusCode: 200,
            lastErrorCategory: null,
            createdAt: '2026-12-10T10:00:00Z',
            sequence: 1,
          },
        ]}
      />,
    );

    expect(screen.getByRole('button', { name: /Replay D1/i })).toHaveAttribute(
      'aria-current',
      'step',
    );
    await user.click(screen.getByRole('button', { name: /Origin D0/i }));
    expect(onSelectDelivery).toHaveBeenCalledWith('del-0');
  });

  it('renders ABANDONED vs LATE_SEND attempts, safe escaped payload preview, and VIEWER read-only guard', async () => {
    vi.spyOn(api, 'listWorkspaces').mockResolvedValue([WORKSPACE]);
    vi.spyOn(api, 'listApplications').mockResolvedValue([APP]);
    vi.spyOn(api, 'listEndpoints').mockResolvedValue([]);
    vi.spyOn(api, 'listMembers').mockResolvedValue([
      {
        userId: 'u-1',
        username: 'alice',
        displayName: 'Alice',
        role: 'VIEWER',
        joinedAt: '2026-12-01T00:00:00Z',
      },
    ]);
    vi.spyOn(api, 'listDeliveries').mockResolvedValue({
      items: [DELIVERY_SUMMARY],
      nextCursor: null,
      hasMore: false,
    });
    vi.spyOn(api, 'getDeliveryDetail').mockResolvedValue({
      delivery: DELIVERY_SUMMARY,
      payload: {
        purged: false,
        binary: false,
        truncated: true,
        prettyJson: true,
        text: '{\n  "html": "<script>alert(1)</script>"\n}',
      },
      attempts: [
        {
          id: 'att-1',
          attemptNumber: 1,
          claimVersion: 1,
          claimedAt: '2026-12-10T10:00:02Z',
          finishedAt: '2026-12-10T10:00:32Z',
          outcome: 'ABANDONED',
          statusCode: null,
          latencyMs: null,
          errorCategory: 'LEASE_EXPIRED',
          createdAt: '2026-12-10T10:00:32Z',
        },
        {
          id: 'att-2',
          attemptNumber: 1,
          claimVersion: 1,
          claimedAt: '2026-12-10T10:00:02Z',
          finishedAt: '2026-12-10T10:00:40Z',
          outcome: 'LATE_SEND',
          statusCode: 502,
          latencyMs: 420,
          errorCategory: 'HTTP_502',
          createdAt: '2026-12-10T10:00:40Z',
        },
      ],
      lineage: [
        {
          id: 'del-1',
          replayOfDeliveryId: null,
          status: 'FAILED',
          terminalReason: 'SSRF_BLOCKED',
          attemptCount: 2,
          maxAttempts: 8,
          lastStatusCode: null,
          lastErrorCategory: 'SECURITY_POLICY',
          createdAt: '2026-12-10T10:00:01Z',
          sequence: 0,
        },
      ],
    });

    renderWithTheme(
      <MemoryRouter
        initialEntries={['/inspector?workspaceId=ws-1&applicationId=app-1&deliveryId=del-1']}
      >
        <SessionContext.Provider value={makeSession()}>
          <InspectorPage />
        </SessionContext.Provider>
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(screen.getByText(/Abandoned Lease · Attempt #1 \(v1\)/i)).toBeInTheDocument(),
    );
    expect(screen.getByText(/Fenced Late Result \(HTTP_502\)/i)).toBeInTheDocument();
    expect(
      screen.getByText(/PAYLOAD PREVIEW \(MAX 64 KiB · JSON · TRUNCATED\)/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeInTheDocument();
    expect(document.querySelector('script')).toBeNull();
    expect(screen.getByText(/Read-only access \(VIEWER\)/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Replay Delivery/i })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Revalidate & Reactivate Endpoint/i }),
    ).not.toBeInTheDocument();
  });

  it('announces Copy URL via polite live region and displays eventId filter clear button', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    vi.spyOn(api, 'listWorkspaces').mockResolvedValue([WORKSPACE]);
    vi.spyOn(api, 'listApplications').mockResolvedValue([APP]);
    vi.spyOn(api, 'listEndpoints').mockResolvedValue([]);
    vi.spyOn(api, 'listMembers').mockResolvedValue([]);
    vi.spyOn(api, 'listDeliveries').mockResolvedValue({
      items: [DELIVERY_SUMMARY],
      nextCursor: null,
      hasMore: false,
    });
    vi.spyOn(api, 'getDeliveryDetail').mockResolvedValue({
      delivery: DELIVERY_SUMMARY,
      payload: { purged: false, binary: false, truncated: false, prettyJson: true, text: '{}' },
      attempts: [],
      lineage: [],
    });

    renderWithTheme(
      <MemoryRouter
        initialEntries={[
          '/inspector?workspaceId=ws-1&applicationId=app-1&eventId=evt-1&deliveryId=del-1',
        ]}
      >
        <SessionContext.Provider value={makeSession()}>
          <InspectorPage />
        </SessionContext.Provider>
      </MemoryRouter>,
    );

    const copyBtn = await screen.findByRole('button', { name: 'Copy URL' });
    await user.click(copyBtn);
    expect(writeText).toHaveBeenCalledWith('https://hooks.example.com/billing');
    expect(screen.getByText('Copied endpoint URL to clipboard.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Event evt-1/i })).toBeInTheDocument();
  });
});

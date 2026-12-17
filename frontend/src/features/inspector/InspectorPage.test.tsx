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
  retryHorizonAt: '2099-12-20T10:00:00Z',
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

const EMPTY_AUDIT_PAGE: api.PageResponseDto<api.AuditEventDto> = {
  items: [],
  nextCursor: null,
  hasMore: false,
};

function mockBaseInspectorApis(
  role: api.WorkspaceRole = 'OWNER',
  summary: api.DeliverySummaryDto = DELIVERY_SUMMARY,
) {
  vi.spyOn(api, 'listWorkspaces').mockResolvedValue([WORKSPACE]);
  vi.spyOn(api, 'listApplications').mockResolvedValue([APP]);
  vi.spyOn(api, 'listEndpoints').mockResolvedValue([]);
  vi.spyOn(api, 'listMembers').mockResolvedValue([
    {
      userId: 'u-1',
      username: 'alice',
      displayName: 'Alice',
      role,
      joinedAt: '2026-12-01T00:00:00Z',
    },
  ]);
  vi.spyOn(api, 'listDeliveries').mockResolvedValue({
    items: [summary],
    nextCursor: null,
    hasMore: false,
  });
  vi.spyOn(api, 'listAuditEvents').mockResolvedValue(EMPTY_AUDIT_PAGE);
}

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

  it('renders grouped ABANDONED + LATE_SEND attempts, ADR-0006 omission disclosures, safe escaped payload preview, and VIEWER read-only guard', async () => {
    mockBaseInspectorApis('VIEWER', DELIVERY_SUMMARY);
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
          id: 'att-0',
          attemptNumber: 1,
          claimVersion: 1,
          claimedAt: '2026-12-10T10:00:02Z',
          finishedAt: null,
          outcome: 'CLAIM_RESULT',
          statusCode: null,
          latencyMs: null,
          errorCategory: null,
          createdAt: '2026-12-10T10:00:02Z',
        },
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
      expect(screen.getByText('Abandoned Lease + Fenced Late Send')).toBeInTheDocument(),
    );
    expect(screen.getByText('Attempt #1 · v1')).toBeInTheDocument();
    expect(screen.getByText('LATE_SEND Fenced')).toBeInTheDocument();
    expect(screen.getAllByText(/HTTP 502/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('HTTP_502')).toBeInTheDocument();
    expect(
      screen.getByText(/PAYLOAD PREVIEW \(MAX 64 KiB · JSON · TRUNCATED\)/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/response bodies & response headers \(ADR-0006 closes sockets/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Current Endpoint Config \(Live\)/i)).toBeInTheDocument();
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeInTheDocument();
    expect(document.querySelector('script')).toBeNull();
    expect(screen.getByText(/Read-only access \(VIEWER\)/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Replay delivery/i })).not.toBeInTheDocument();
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
    mockBaseInspectorApis('VIEWER', DELIVERY_SUMMARY);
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

  it('keeps Retry Now single-click with attempt-consumption warning and loads audit trail safely', async () => {
    const user = userEvent.setup();
    const pendingSummary: api.DeliverySummaryDto = {
      ...DELIVERY_SUMMARY,
      endpointStatus: 'ACTIVE',
      endpointDisabledReason: null,
      status: 'PENDING',
      attemptCount: 1,
      terminalReason: null,
      lastErrorCategory: 'HTTP_503',
      nextAttemptAt: '2099-12-15T12:00:00Z',
    };
    mockBaseInspectorApis('MAINTAINER', pendingSummary);
    vi.spyOn(api, 'getDeliveryDetail').mockResolvedValue({
      delivery: pendingSummary,
      payload: { purged: false, binary: false, truncated: false, prettyJson: true, text: '{}' },
      attempts: [],
      lineage: [],
    });
    const retrySpy = vi.spyOn(api, 'retryDeliveryNow').mockResolvedValue(pendingSummary);
    vi.spyOn(api, 'listAuditEvents').mockImplementation(async (_ws, filters) => {
      if (filters?.targetType === 'delivery') {
        return {
          items: [
            {
              id: 'aud-1',
              actorKind: 'USER',
              actorId: 'u-1',
              actorUsername: 'alice',
              action: 'delivery.retried',
              targetType: 'delivery',
              targetId: 'del-1',
              metadata: { endpointId: 'ep-1' },
              createdAt: '2026-12-15T11:00:00Z',
            },
          ],
          nextCursor: null,
          hasMore: false,
        };
      }
      return EMPTY_AUDIT_PAGE;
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

    const retryBtn = await screen.findByRole('button', { name: 'Retry Now' });
    expect(
      screen.getByText(/worker's subsequent claim consumes an ordinary attempt \(2\/8\)/i),
    ).toBeInTheDocument();
    expect(await screen.findByText('delivery.retried')).toBeInTheDocument();

    await user.click(retryBtn);
    await waitFor(() => expect(retrySpy).toHaveBeenCalledWith('ws-1', 'app-1', 'del-1'));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(
      await screen.findByText(/Delivery scheduled for immediate worker claim/i),
    ).toBeInTheDocument();
  });

  it('gates Replay and SSRF Endpoint Reactivation with ConfirmDialog and loads event siblings lazily without exposing SHA-256', async () => {
    const user = userEvent.setup();
    const activeFailed: api.DeliverySummaryDto = {
      ...DELIVERY_SUMMARY,
      endpointStatus: 'ACTIVE',
      endpointDisabledReason: null,
      status: 'FAILED',
      terminalReason: 'ATTEMPTS_EXHAUSTED',
      attemptCount: 8,
    };
    mockBaseInspectorApis('OWNER', activeFailed);
    vi.spyOn(api, 'getDeliveryDetail').mockResolvedValue({
      delivery: activeFailed,
      payload: { purged: false, binary: false, truncated: false, prettyJson: true, text: '{}' },
      attempts: [],
      lineage: [],
    });
    const secretSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const eventSpy = vi.spyOn(api, 'getEventDetail').mockResolvedValue({
      id: 'evt-1',
      eventType: 'invoice.paid',
      contentType: 'application/json',
      receivedAt: '2026-12-10T10:00:00Z',
      retryHorizonAt: '2099-12-20T10:00:00Z',
      payloadSizeBytes: 512,
      payloadSha256: secretSha,
      payloadPurged: false,
      payloadPurgedAt: null,
      payload: { purged: false, binary: false, truncated: false, prettyJson: true, text: '{}' },
      deliveries: [
        activeFailed,
        {
          ...activeFailed,
          id: 'del-sib-2',
          endpointId: 'ep-2',
          endpointName: 'Secondary Analytics Sink',
          status: 'SUCCEEDED',
          attemptCount: 1,
          lastStatusCode: 202,
          terminalReason: null,
        },
      ],
    });
    const replaySpy = vi.spyOn(api, 'replayDelivery').mockResolvedValue({
      ...activeFailed,
      id: 'del-child-1',
      replayOfDeliveryId: 'del-1',
      status: 'PENDING',
      attemptCount: 0,
      terminalReason: null,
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

    // Event context is lazy until requested
    await screen.findByRole('button', { name: 'Replay delivery' });
    expect(eventSpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Load event & sibling deliveries' }));
    await waitFor(() =>
      expect(eventSpy).toHaveBeenCalledWith('ws-1', 'app-1', 'evt-1', expect.any(AbortSignal)),
    );
    expect(await screen.findByText('Secondary Analytics Sink')).toBeInTheDocument();
    expect(screen.getByText(/512 B/i)).toBeInTheDocument();
    expect(screen.queryByText(secretSha)).not.toBeInTheDocument();

    // Replay opens ConfirmDialog; cancelling mutates nothing; confirming calls replayDelivery
    await user.click(screen.getByRole('button', { name: 'Replay delivery' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(/Queue single-lineage replay delivery/i);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(replaySpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Replay delivery' }));
    await screen.findByRole('alertdialog');
    await user.click(screen.getByRole('button', { name: 'Queue replay delivery' }));
    await waitFor(() => expect(replaySpy).toHaveBeenCalledWith('ws-1', 'app-1', 'del-1'));
  });

  it('requires ConfirmDialog before reactivating SSRF-disabled endpoint and passes UTC filter presets', async () => {
    const user = userEvent.setup();
    mockBaseInspectorApis('OWNER', DELIVERY_SUMMARY);
    const listDelSpy = vi.spyOn(api, 'listDeliveries');
    vi.spyOn(api, 'getDeliveryDetail').mockResolvedValue({
      delivery: DELIVERY_SUMMARY,
      payload: { purged: false, binary: false, truncated: false, prettyJson: true, text: '{}' },
      attempts: [],
      lineage: [],
    });
    const reactivateSpy = vi.spyOn(api, 'updateEndpointStatus').mockResolvedValue({
      id: 'ep-1',
      name: 'Billing receiver',
      url: 'https://hooks.example.com/billing',
      status: 'ACTIVE',
      disabledReason: null,
      deleted: false,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-15T12:00:00Z',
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

    const reactivateBtn = await screen.findByRole('button', {
      name: /Revalidate & Reactivate Endpoint/i,
    });
    await user.click(reactivateBtn);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(/positive IANA DNS\/SSRF validation/i);
    await user.click(screen.getByRole('button', { name: 'Revalidate & Reactivate' }));
    await waitFor(() =>
      expect(reactivateSpy).toHaveBeenCalledWith('ws-1', 'app-1', 'ep-1', 'ACTIVE'),
    );

    await user.click(screen.getByRole('button', { name: 'Last 24h UTC' }));
    await waitFor(() =>
      expect(listDelSpy).toHaveBeenLastCalledWith(
        'ws-1',
        'app-1',
        expect.objectContaining({
          from: expect.stringMatching(/Z$/),
          to: expect.stringMatching(/Z$/),
        }),
        expect.any(AbortSignal),
      ),
    );
  });

  it('blocks recovery controls clearly for disabled applications and DELETED endpoints', async () => {
    mockBaseInspectorApis('OWNER', {
      ...DELIVERY_SUMMARY,
      endpointStatus: 'DELETED',
      endpointDisabledReason: null,
      terminalReason: 'ENDPOINT_DELETED',
    });
    vi.spyOn(api, 'listApplications').mockResolvedValue([{ ...APP, enabled: false }]);
    vi.spyOn(api, 'getDeliveryDetail').mockResolvedValue({
      delivery: {
        ...DELIVERY_SUMMARY,
        endpointStatus: 'DELETED',
        endpointDisabledReason: null,
        terminalReason: 'ENDPOINT_DELETED',
      },
      payload: {
        purged: false,
        binary: false,
        truncated: false,
        prettyJson: true,
        text: '{}',
      },
      attempts: [],
      lineage: [],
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

    expect(
      await screen.findByText(/Application is disabled \(APPLICATION_DISABLED\)/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Target endpoint is DELETED \(ENDPOINT_DELETED\)/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Replay delivery/i })).not.toBeInTheDocument();
  });
});

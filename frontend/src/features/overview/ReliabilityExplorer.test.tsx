import { screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../lib/api';
import { renderWithTheme } from '../../test/render';
import { ReliabilityExplorer } from './ReliabilityExplorer';

describe('ReliabilityExplorer', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders generic reliability shortcuts and role-appropriate first-webhook CTA on standard workspaces', () => {
    renderWithTheme(
      <MemoryRouter>
        <ReliabilityExplorer
          workspace={{
            id: 'ws-std',
            name: 'Standard Workspace',
            slug: 'standard-ws',
            createdAt: '2026-12-10T00:00:00Z',
          }}
          applications={[
            {
              id: 'app-std',
              name: 'Orders API',
              slug: 'orders-api',
              enabled: true,
              createdAt: '2026-12-10T00:00:00Z',
            },
          ]}
          role="OWNER"
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: /Send live event to Orders API/i })).toHaveAttribute(
      'href',
      '/workspaces/ws-std/applications/app-std?tab=send',
    );
    expect(screen.getByRole('link', { name: /SSRF Security Blocks/i })).toHaveAttribute(
      'href',
      '/inspector?workspaceId=ws-std&errorCategory=SSRF_BLOCKED',
    );
    expect(screen.getByRole('link', { name: /HTTP 410 Auto-Disables/i })).toHaveAttribute(
      'href',
      '/inspector?workspaceId=ws-std&errorCategory=HTTP_410',
    );
    expect(screen.queryByText(/Forensic Scenarios/i)).not.toBeInTheDocument();
  });

  it('queries persisted Meridian events/deliveries and distinguishes seeded fixtures from live ingested events', async () => {
    vi.spyOn(api, 'listEvents').mockResolvedValue({
      items: [
        {
          id: '00000000-0000-4000-000a-000000000001',
          eventType: 'invoice.paid',
          contentType: 'application/json',
          receivedAt: '2026-12-15T13:50:00Z',
          retryHorizonAt: '2026-12-16T13:50:00Z',
          payloadSizeBytes: 96,
          payloadSha256: 'hash0',
          payloadPurged: false,
          payloadPurgedAt: null,
          deliveryCount: 1,
          failedCount: 0,
        },
        {
          id: '00000000-0000-4000-000a-000000000002',
          eventType: 'invoice.payment_failed',
          contentType: 'application/json',
          receivedAt: '2026-12-15T14:00:00Z',
          retryHorizonAt: '2026-12-16T14:00:00Z',
          payloadSizeBytes: 120,
          payloadSha256: 'hash1',
          payloadPurged: false,
          payloadPurgedAt: null,
          deliveryCount: 1,
          failedCount: 0,
        },
        {
          id: '77777777-7777-4777-8777-777777777777',
          eventType: 'invoice.paid',
          contentType: 'application/json',
          receivedAt: '2026-12-16T18:00:00Z',
          retryHorizonAt: '2026-12-17T18:00:00Z',
          payloadSizeBytes: 88,
          payloadSha256: 'hash2',
          payloadPurged: false,
          payloadPurgedAt: null,
          deliveryCount: 1,
          failedCount: 0,
        },
      ],
      nextCursor: null,
      hasMore: false,
    });
    vi.spyOn(api, 'listDeliveries').mockResolvedValue({
      items: [
        {
          id: '00000000-0000-4000-0014-000000000002',
          eventId: '00000000-0000-4000-000a-000000000002',
          eventType: 'invoice.payment_failed',
          contentType: 'application/json',
          receivedAt: '2026-12-15T14:00:00Z',
          retryHorizonAt: '2026-12-16T14:00:00Z',
          endpointId: 'ep-1',
          endpointName: 'Primary Hook',
          endpointUrl: 'https://receiver.vouchwire.test/hooks/ok',
          endpointStatus: 'ACTIVE',
          endpointDisabledReason: null,
          replayOfDeliveryId: null,
          childReplayDeliveryId: null,
          status: 'SUCCEEDED',
          attemptCount: 2,
          maxAttempts: 8,
          nextAttemptAt: null,
          claimedAt: null,
          leaseExpiresAt: null,
          lastStatusCode: 200,
          lastLatencyMs: 51,
          lastErrorCategory: null,
          terminalReason: null,
          createdAt: '2026-12-15T14:00:00Z',
          updatedAt: '2026-12-15T14:02:00Z',
        },
        {
          id: 'del-live-1',
          eventId: '77777777-7777-4777-8777-777777777777',
          eventType: 'invoice.paid',
          contentType: 'application/json',
          receivedAt: '2026-12-16T18:00:00Z',
          retryHorizonAt: '2026-12-17T18:00:00Z',
          endpointId: 'ep-1',
          endpointName: 'Primary Hook',
          endpointUrl: 'https://receiver.vouchwire.test/hooks/ok',
          endpointStatus: 'ACTIVE',
          endpointDisabledReason: null,
          replayOfDeliveryId: null,
          childReplayDeliveryId: null,
          status: 'PENDING',
          attemptCount: 0,
          maxAttempts: 8,
          nextAttemptAt: '2026-12-16T18:00:00Z',
          claimedAt: null,
          leaseExpiresAt: null,
          lastStatusCode: null,
          lastLatencyMs: null,
          lastErrorCategory: null,
          terminalReason: null,
          createdAt: '2026-12-16T18:00:00Z',
          updatedAt: '2026-12-16T18:00:00Z',
        },
      ],
      nextCursor: null,
      hasMore: false,
    });

    renderWithTheme(
      <MemoryRouter>
        <ReliabilityExplorer
          workspace={{
            id: 'ws-meridian',
            name: 'Meridian Commerce Sandbox',
            slug: 'meridian-commerce-sandbox',
            createdAt: '2026-12-10T00:00:00Z',
          }}
          applications={[
            {
              id: 'app-billing',
              name: 'Billing Engine',
              slug: 'billing-engine',
              enabled: true,
              createdAt: '2026-12-10T00:00:00Z',
            },
          ]}
          role="VIEWER"
        />
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(screen.getByText('Forensic Scenarios & Live Sandbox Triggers')).toBeInTheDocument(),
    );
    expect(screen.getByText('SUCCEEDED (2/8)')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Open Lease Expiry & Fenced LATE_SEND in Inspector/i }),
    ).toHaveAttribute(
      'href',
      '/inspector?workspaceId=ws-meridian&applicationId=app-billing&deliveryId=00000000-0000-4000-0014-000000000002',
    );
    expect(screen.getByText(/LIVE INGESTED EVENTS \(1\)/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Trace live delivery' })).toHaveAttribute(
      'href',
      '/inspector?workspaceId=ws-meridian&applicationId=app-billing&deliveryId=del-live-1',
    );
    // VIEWER does not receive Send live event CTA
    expect(screen.queryByRole('link', { name: /Send live event/i })).not.toBeInTheDocument();
  });
});

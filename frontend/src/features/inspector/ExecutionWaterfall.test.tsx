import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { DeliveryAttemptDto, DeliverySummaryDto } from '../../lib/api';
import { renderWithTheme } from '../../test/render';
import { ExecutionWaterfall } from './ExecutionWaterfall';
import { analyzeAttemptHistory } from './inspectorModel';

function makeDelivery(overrides: Partial<DeliverySummaryDto> = {}): DeliverySummaryDto {
  return {
    id: 'del-100',
    eventId: 'evt-100',
    eventType: 'invoice.paid',
    contentType: 'application/json',
    receivedAt: '2026-12-15T10:00:00Z',
    retryHorizonAt: '2026-12-18T10:00:00Z',
    endpointId: 'ep-1',
    endpointName: 'Billing Sink',
    endpointUrl: 'https://hooks.billing.example/events',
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
    terminalReason: null,
    lastStatusCode: 200,
    lastLatencyMs: 145,
    lastErrorCategory: null,
    createdAt: '2026-12-15T10:00:01Z',
    updatedAt: '2026-12-15T10:02:00Z',
    ...overrides,
  };
}

describe('ExecutionWaterfall & analyzeAttemptHistory', () => {
  it('groups records by (attemptNumber, claimVersion) preserving coexisting ABANDONED and LATE_SEND facts', () => {
    const attempts: DeliveryAttemptDto[] = [
      {
        id: 'att-1',
        attemptNumber: 1,
        claimVersion: 1,
        claimedAt: '2026-12-15T10:00:02Z',
        finishedAt: null,
        outcome: 'CLAIM_RESULT',
        statusCode: null,
        latencyMs: null,
        errorCategory: null,
        createdAt: '2026-12-15T10:00:02Z',
      },
      {
        id: 'att-2',
        attemptNumber: 1,
        claimVersion: 1,
        claimedAt: '2026-12-15T10:00:02Z',
        finishedAt: '2026-12-15T10:00:32Z',
        outcome: 'ABANDONED',
        statusCode: null,
        latencyMs: null,
        errorCategory: 'LEASE_EXPIRED',
        createdAt: '2026-12-15T10:00:32Z',
      },
      {
        id: 'att-3',
        attemptNumber: 1,
        claimVersion: 1,
        claimedAt: '2026-12-15T10:00:02Z',
        finishedAt: '2026-12-15T10:00:40Z',
        outcome: 'LATE_SEND',
        statusCode: 502,
        latencyMs: 420,
        errorCategory: 'HTTP_502',
        createdAt: '2026-12-15T10:00:40Z',
      },
      {
        id: 'att-4',
        attemptNumber: 2,
        claimVersion: 2,
        claimedAt: '2026-12-15T10:01:30Z',
        finishedAt: null,
        outcome: 'CLAIM_RESULT',
        statusCode: null,
        latencyMs: null,
        errorCategory: null,
        createdAt: '2026-12-15T10:01:30Z',
      },
      {
        id: 'att-5',
        attemptNumber: 2,
        claimVersion: 2,
        claimedAt: '2026-12-15T10:01:30Z',
        finishedAt: '2026-12-15T10:01:31Z',
        outcome: 'SUCCEEDED',
        statusCode: 200,
        latencyMs: 145,
        errorCategory: null,
        createdAt: '2026-12-15T10:01:31Z',
      },
    ];

    renderWithTheme(<ExecutionWaterfall delivery={makeDelivery()} attempts={attempts} />);

    expect(screen.getByText('02 · Chronological Attempts (5)')).toBeInTheDocument();
    expect(screen.getByText('Attempt #1 · v1')).toBeInTheDocument();
    expect(screen.getByText('Abandoned Lease + Fenced Late Send')).toBeInTheDocument();
    expect(screen.getByText('LATE_SEND Fenced')).toBeInTheDocument();
    expect(screen.getByText('Attempt #2 · v2')).toBeInTheDocument();
    expect(screen.getByText('Delivered · HTTP 200')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Inspect data table' }));
    const table = screen.getByRole('table', { name: /execution ownership history/i });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).getByText('#1 · v1')).toBeInTheDocument();
    expect(
      within(table).getByText(/reaper ABANDONED \+ worker LATE_SEND fenced/i),
    ).toBeInTheDocument();
  });

  it('labels historical claims lacking a completion row as Outcome Unrecorded and preserves active IN_FLIGHT leases', () => {
    const attempts: DeliveryAttemptDto[] = [
      {
        id: 'att-old',
        attemptNumber: 1,
        claimVersion: 1,
        claimedAt: '2026-12-15T10:00:02Z',
        finishedAt: null,
        outcome: 'CLAIM_RESULT',
        statusCode: null,
        latencyMs: null,
        errorCategory: null,
        createdAt: '2026-12-15T10:00:02Z',
      },
      {
        id: 'att-live',
        attemptNumber: 2,
        claimVersion: 2,
        claimedAt: '2026-12-15T10:01:00Z',
        finishedAt: null,
        outcome: 'CLAIM_RESULT',
        statusCode: null,
        latencyMs: null,
        errorCategory: null,
        createdAt: '2026-12-15T10:01:00Z',
      },
    ];

    const delivery = makeDelivery({
      status: 'IN_FLIGHT',
      attemptCount: 2,
      claimedAt: '2026-12-15T10:01:00Z',
      leaseExpiresAt: '2026-12-15T10:01:45Z',
      lastStatusCode: null,
      lastLatencyMs: null,
    });

    renderWithTheme(<ExecutionWaterfall delivery={delivery} attempts={attempts} />);

    expect(screen.getAllByText('Outcome Unrecorded').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Active Lease · Holding v2')).toBeInTheDocument();
    expect(screen.queryByText(/worker crashed/i)).not.toBeInTheDocument();
  });

  it('flags inconsistent attemptNumber mappings within a claimVersion without silently merging rows', () => {
    const brokenAttempts: DeliveryAttemptDto[] = [
      {
        id: 'att-a',
        attemptNumber: 1,
        claimVersion: 1,
        claimedAt: '2026-12-15T10:00:02Z',
        finishedAt: null,
        outcome: 'CLAIM_RESULT',
        statusCode: null,
        latencyMs: null,
        errorCategory: null,
        createdAt: '2026-12-15T10:00:02Z',
      },
      {
        id: 'att-b',
        attemptNumber: 2,
        claimVersion: 1,
        claimedAt: '2026-12-15T10:00:02Z',
        finishedAt: '2026-12-15T10:00:10Z',
        outcome: 'FAILED',
        statusCode: 500,
        latencyMs: 300,
        errorCategory: 'HTTP_500',
        createdAt: '2026-12-15T10:00:10Z',
      },
    ];

    const analysis = analyzeAttemptHistory(brokenAttempts, makeDelivery({ status: 'FAILED' }));
    expect(analysis.groups).toHaveLength(2);
    expect(
      analysis.inconsistencies.some((msg) =>
        msg.includes('claimVersion v1 spans multiple attempt numbers'),
      ),
    ).toBe(true);

    renderWithTheme(
      <ExecutionWaterfall
        delivery={makeDelivery({ status: 'FAILED' })}
        attempts={brokenAttempts}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/Attempt history integrity warning/i);
  });

  it('explains RETRY_HORIZON_EXHAUSTED honestly when no worker claim attempts were recorded', () => {
    renderWithTheme(
      <ExecutionWaterfall
        delivery={makeDelivery({
          status: 'FAILED',
          attemptCount: 0,
          terminalReason: 'RETRY_HORIZON_EXHAUSTED',
          lastStatusCode: null,
        })}
        attempts={[]}
      />,
    );
    expect(screen.getByText('No worker attempts recorded yet')).toBeInTheDocument();
    expect(
      screen.getByText(/terminalised without incrementing attempt_count/i),
    ).toBeInTheDocument();
  });
});

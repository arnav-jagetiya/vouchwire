import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { HourlyDeliveryBucketDto } from '../../lib/api';
import { renderWithTheme } from '../../test/render';
import { HourlyBucketsVisualization } from './HourlyBucketsVisualization';

function make24Buckets(zeroAll = false): HourlyDeliveryBucketDto[] {
  const baseMs = Date.parse('2026-12-14T14:00:00Z');
  return Array.from({ length: 24 }, (_, idx) => ({
    bucketStart: new Date(baseMs + idx * 3_600_000).toISOString().replace('.000Z', 'Z'),
    pending: zeroAll ? 0 : idx % 3,
    inFlight: zeroAll ? 0 : idx % 2,
    succeeded: zeroAll ? 0 : 10 + idx,
    failed: zeroAll ? 0 : idx === 22 ? 2 : 0,
  }));
}

describe('HourlyBucketsVisualization', () => {
  it('renders loading state explicitly without fake bars or empty banner', () => {
    renderWithTheme(
      <HourlyBucketsVisualization
        title="Workspace Delivery Activity"
        buckets={undefined}
        rolling24h={null}
        loading
      />,
    );
    expect(
      screen.getByRole('status', { name: 'Loading Workspace Delivery Activity' }),
    ).toBeInTheDocument();
  });

  it('rejects missing or malformed telemetry with an error alert rather than faking zeros', () => {
    const { rerender } = renderWithTheme(
      <HourlyBucketsVisualization
        title="Workspace Delivery Activity"
        buckets={undefined}
        rolling24h={{ total: 0, pending: 0, inFlight: 0, succeeded: 0, failed: 0 }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/expected 24 contiguous UTC-hour buckets/i);

    rerender(
      <HourlyBucketsVisualization
        title="Workspace Delivery Activity"
        buckets={make24Buckets().slice(0, 12)}
        rolling24h={{ total: 0, pending: 0, inFlight: 0, succeeded: 0, failed: 0 }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/expected 24 contiguous UTC-hour buckets/i);

    const outOfOrder = make24Buckets();
    [outOfOrder[4], outOfOrder[5]] = [outOfOrder[5]!, outOfOrder[4]!];
    rerender(
      <HourlyBucketsVisualization
        title="Workspace Delivery Activity"
        buckets={outOfOrder}
        rolling24h={{ total: 10, pending: 0, inFlight: 0, succeeded: 10, failed: 0 }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/exact 1-hour UTC intervals/i);

    const extraBucket = [
      ...make24Buckets(),
      { bucketStart: '2026-12-15T14:00:00Z', pending: 0, inFlight: 0, succeeded: 1, failed: 0 },
    ];
    rerender(
      <HourlyBucketsVisualization
        title="Workspace Delivery Activity"
        buckets={extraBucket}
        rolling24h={{ total: 10, pending: 0, inFlight: 0, succeeded: 10, failed: 0 }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/expected 24 contiguous UTC-hour buckets/i);

    const invalidTs = make24Buckets();
    invalidTs[10] = { ...invalidTs[10]!, bucketStart: 'not-a-timestamp' };
    rerender(
      <HourlyBucketsVisualization
        title="Workspace Delivery Activity"
        buckets={invalidTs}
        rolling24h={{ total: 10, pending: 0, inFlight: 0, succeeded: 10, failed: 0 }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/invalid bucketStart timestamp/i);

    const halfHourShifted = make24Buckets().map((b, idx) => ({
      ...b,
      bucketStart: new Date(Date.parse('2026-12-14T14:30:00Z') + idx * 3_600_000)
        .toISOString()
        .replace('.000Z', 'Z'),
    }));
    rerender(
      <HourlyBucketsVisualization
        title="Workspace Delivery Activity"
        buckets={halfHourShifted}
        rolling24h={{ total: 10, pending: 0, inFlight: 0, succeeded: 10, failed: 0 }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/align to exact UTC hour boundaries/i);

    const gappedHours = make24Buckets().map((b, idx) => ({
      ...b,
      bucketStart: new Date(
        Date.parse('2026-12-14T14:00:00Z') + (idx >= 12 ? idx + 1 : idx) * 3_600_000,
      )
        .toISOString()
        .replace('.000Z', 'Z'),
    }));
    rerender(
      <HourlyBucketsVisualization
        title="Workspace Delivery Activity"
        buckets={gappedHours}
        rolling24h={{ total: 10, pending: 0, inFlight: 0, succeeded: 10, failed: 0 }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/exact 1-hour UTC intervals/i);

    const negativeCount = make24Buckets();
    negativeCount[0] = { ...negativeCount[0]!, failed: -1 };
    rerender(
      <HourlyBucketsVisualization
        title="Workspace Delivery Activity"
        buckets={negativeCount}
        rolling24h={{ total: 10, pending: 0, inFlight: 0, succeeded: 10, failed: 0 }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/invalid or negative status counts/i);

    const floatCount = make24Buckets();
    floatCount[3] = { ...floatCount[3]!, pending: 1.5 };
    rerender(
      <HourlyBucketsVisualization
        title="Workspace Delivery Activity"
        buckets={floatCount}
        rolling24h={{ total: 10, pending: 0, inFlight: 0, succeeded: 10, failed: 0 }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/invalid or negative status counts/i);
  });

  it('renders honest zero-activity empty state when 24 valid buckets and rolling24h are all zero', () => {
    renderWithTheme(
      <HourlyBucketsVisualization
        title="Workspace Delivery Activity"
        buckets={make24Buckets(true)}
        rolling24h={{ total: 0, pending: 0, inFlight: 0, succeeded: 0, failed: 0 }}
      />,
    );
    expect(
      screen.getByText('No deliveries recorded in this 24-hour UTC window'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('renders all 24 buckets, supports interactive bucket selection, and exposes 24-row table parity', () => {
    const buckets = make24Buckets();
    renderWithTheme(
      <HourlyBucketsVisualization
        title="Workspace Delivery Activity"
        buckets={buckets}
        rolling24h={{ total: 560, pending: 24, inFlight: 12, succeeded: 522, failed: 2 }}
      />,
    );

    expect(screen.getByText(/Rolling exact 24h count:\s*560/i)).toBeInTheDocument();

    // Select bucket index 22 (12:00Z where pending=1, inFlight=0, succeeded=32, failed=2 => total 35)
    fireEvent.click(screen.getByRole('button', { name: '12:00Z total 35' }));
    expect(screen.getByText('2026-12-15T12:00:00Z')).toBeInTheDocument();
    expect(screen.getByText('Failed: 2')).toBeInTheDocument();

    // Expand semantic table and check all 24 rows
    fireEvent.click(screen.getByRole('button', { name: 'Inspect data table' }));
    const table = screen.getByRole('table', {
      name: 'Workspace Delivery Activity — 24 contiguous UTC-hour rows',
    });
    expect(within(table).getAllByRole('row')).toHaveLength(25);
  });
});

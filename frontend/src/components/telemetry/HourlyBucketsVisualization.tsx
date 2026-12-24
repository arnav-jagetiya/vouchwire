import { useState, type ReactNode } from 'react';
import type { DeliveryCountsDto, HourlyDeliveryBucketDto } from '../../lib/api';
import { MonospaceValue } from '../ui/MonospaceValue';
import { TechnicalLabel } from '../ui/TechnicalLabel';
import { VisualizationFrame } from '../ui/VisualizationFrame';

export interface HourlyBucketsVisualizationProps {
  title: string;
  eyebrow?: string;
  buckets: unknown;
  rolling24h: DeliveryCountsDto | null | undefined;
  loading?: boolean;
  error?: string | null;
  emptyTitle?: string;
  emptyDescription?: string;
  actions?: ReactNode;
}

type BucketValidationResult =
  | { kind: 'valid'; buckets: HourlyDeliveryBucketDto[]; bucketSum: number }
  | { kind: 'malformed'; reason: string };

const UTC_HOUR_MS = 3_600_000;

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * Validates that incoming telemetry matches Batch 1's strict 24 contiguous UTC-hour contract.
 * Never converts missing, partial, unaligned, non-contiguous, or negative data into synthetic zeros.
 */
function validateHourlyBuckets24h(raw: unknown): BucketValidationResult {
  if (!Array.isArray(raw) || raw.length !== 24) {
    return {
      kind: 'malformed',
      reason:
        'Telemetry payload is missing or incomplete: expected 24 contiguous UTC-hour buckets.',
    };
  }

  const normalized: HourlyDeliveryBucketDto[] = [];
  let prevMs: number | null = null;
  let bucketSum = 0;

  for (const item of raw) {
    if (typeof item !== 'object' || item === null) {
      return { kind: 'malformed', reason: 'Malformed telemetry bucket entry received from API.' };
    }
    const candidate = item as Record<string, unknown>;
    const bucketStart = candidate.bucketStart;
    if (typeof bucketStart !== 'string') {
      return {
        kind: 'malformed',
        reason: 'Telemetry bucket is missing ISO bucketStart timestamp.',
      };
    }
    const parsedMs = Date.parse(bucketStart);
    if (Number.isNaN(parsedMs)) {
      return {
        kind: 'malformed',
        reason: 'Telemetry bucket contains an invalid bucketStart timestamp.',
      };
    }
    if (parsedMs % UTC_HOUR_MS !== 0) {
      return {
        kind: 'malformed',
        reason: 'Telemetry bucket timestamps must align to exact UTC hour boundaries.',
      };
    }
    if (prevMs !== null && parsedMs - prevMs !== UTC_HOUR_MS) {
      return {
        kind: 'malformed',
        reason: 'Telemetry bucket timestamps must be contiguous at exact 1-hour UTC intervals.',
      };
    }
    prevMs = parsedMs;

    if (
      !isNonNegativeInt(candidate.pending) ||
      !isNonNegativeInt(candidate.inFlight) ||
      !isNonNegativeInt(candidate.succeeded) ||
      !isNonNegativeInt(candidate.failed)
    ) {
      return {
        kind: 'malformed',
        reason: 'Telemetry bucket contains invalid or negative status counts.',
      };
    }

    bucketSum += candidate.pending + candidate.inFlight + candidate.succeeded + candidate.failed;
    normalized.push({
      bucketStart,
      pending: candidate.pending,
      inFlight: candidate.inFlight,
      succeeded: candidate.succeeded,
      failed: candidate.failed,
    });
  }

  return { kind: 'valid', buckets: normalized, bucketSum };
}

function formatUtcHourShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${String(date.getUTCHours()).padStart(2, '0')}:00Z`;
}

export function HourlyBucketsVisualization({
  title,
  eyebrow = 'HOURLY UTC TELEMETRY',
  buckets,
  rolling24h,
  loading = false,
  error = null,
  emptyTitle = 'No deliveries recorded in this 24-hour UTC window',
  emptyDescription = 'All 24 contiguous UTC buckets reported zero deliveries created in this interval.',
  actions,
}: HourlyBucketsVisualizationProps) {
  const [selectedIndex, setSelectedIndex] = useState<number>(23);

  const validation = validateHourlyBuckets24h(buckets);
  const resolvedError =
    error ?? (validation.kind === 'malformed' && !loading ? validation.reason : undefined);

  let status: 'loading' | 'error' | 'empty' | 'ready' = 'ready';
  if (loading) {
    status = 'loading';
  } else if (resolvedError) {
    status = 'error';
  } else if (
    validation.kind === 'valid' &&
    validation.bucketSum === 0 &&
    (rolling24h?.total ?? 0) === 0
  ) {
    status = 'empty';
  }

  const validBuckets = validation.kind === 'valid' ? validation.buckets : [];
  const bucketSum = validation.kind === 'valid' ? validation.bucketSum : 0;
  const maxTotal = Math.max(
    1,
    ...validBuckets.map((b) => b.succeeded + b.inFlight + b.pending + b.failed),
  );
  const clampedIdx = Math.min(Math.max(0, selectedIndex), Math.max(0, validBuckets.length - 1));
  const inspected = validBuckets[clampedIdx] ?? null;

  const description =
    rolling24h && validation.kind === 'valid'
      ? `Buckets group deliveries created per UTC hour (earliest truncated to date_trunc('hour', now) - 23h; bucket sum: ${bucketSum.toLocaleString('en-US')}) and classify by current lifecycle status. Rolling exact 24h count: ${rolling24h.total.toLocaleString('en-US')}.`
      : 'Buckets group deliveries created per UTC hour and classify by current lifecycle status (excludes attempt-level ABANDONED events).';

  return (
    <VisualizationFrame
      eyebrow={eyebrow}
      title={title}
      description={description}
      status={status}
      {...(resolvedError !== undefined ? { errorMessage: resolvedError } : {})}
      emptyTitle={emptyTitle}
      emptyDescription={emptyDescription}
      legend={[
        { key: 'succeeded', label: 'Succeeded', token: 'succeeded' },
        { key: 'in-flight', label: 'In Flight', token: 'in-flight' },
        { key: 'pending', label: 'Pending', token: 'pending' },
        { key: 'failed', label: 'Failed', token: 'failed' },
      ]}
      tableCaption={`${title} — 24 contiguous UTC-hour rows`}
      tableColumns={[
        { key: 'bucketStart', label: 'bucketStart (UTC)' },
        { key: 'succeeded', label: 'Succeeded', numeric: true },
        { key: 'inFlight', label: 'In Flight', numeric: true },
        { key: 'pending', label: 'Pending', numeric: true },
        { key: 'failed', label: 'Failed', numeric: true },
        { key: 'total', label: 'Total', numeric: true },
      ]}
      tableRows={validBuckets.map((b) => ({
        bucketStart: b.bucketStart,
        succeeded: b.succeeded,
        inFlight: b.inFlight,
        pending: b.pending,
        failed: b.failed,
        total: b.succeeded + b.inFlight + b.pending + b.failed,
      }))}
      {...(actions !== undefined ? { actions } : {})}
    >
      <div className="telemetry-chart-shell">
        <svg
          viewBox="0 0 720 148"
          className="telemetry-bars-svg"
          role="img"
          aria-label={`${title}: 24 contiguous UTC-hour stacked outcome bars summing to ${bucketSum} deliveries`}
        >
          <text x="16" y="16" fill="var(--text-faint)" fontSize="10" fontFamily="var(--font-mono)">
            Peak {maxTotal.toLocaleString('en-US')}/h
          </text>
          <text
            x="704"
            y="16"
            textAnchor="end"
            fill="var(--text-faint)"
            fontSize="10"
            fontFamily="var(--font-mono)"
          >
            {bucketSum.toLocaleString('en-US')} total in 24h UTC grid
          </text>
          <line
            x1="16"
            y1="26"
            x2="704"
            y2="26"
            stroke="var(--chart-grid)"
            strokeWidth="1"
            strokeDasharray="3 4"
          />
          <line
            x1="16"
            y1="68"
            x2="704"
            y2="68"
            stroke="var(--chart-grid)"
            strokeWidth="1"
            strokeDasharray="2 5"
          />
          <line x1="16" y1="112" x2="704" y2="112" stroke="var(--chart-axis)" strokeWidth="1" />
          {validBuckets.map((bucket, idx) => {
            const slotWidth = 28.5;
            const x = 18 + idx * slotWidth;
            const barWidth = 19;
            const chartHeight = 84;
            const total = bucket.succeeded + bucket.inFlight + bucket.pending + bucket.failed;
            const scale = (n: number) =>
              n === 0 ? 0 : Math.max(2, Math.round((n / maxTotal) * chartHeight));

            const hOk = scale(bucket.succeeded);
            const hFlight = scale(bucket.inFlight);
            const hPending = scale(bucket.pending);
            const hFail = scale(bucket.failed);

            let yCursor = 112;
            const yOk = yCursor - hOk;
            yCursor = yOk;
            const yFlight = yCursor - hFlight;
            yCursor = yFlight;
            const yPending = yCursor - hPending;
            yCursor = yPending;
            const yFail = yCursor - hFail;

            const isSelected = idx === clampedIdx;
            const showTick = idx === 0 || idx === 6 || idx === 12 || idx === 18 || idx === 23;

            return (
              <g
                key={bucket.bucketStart}
                className="telemetry-bar-slot"
                onClick={() => setSelectedIndex(idx)}
              >
                {isSelected ? (
                  <>
                    <line
                      x1={x + barWidth / 2}
                      y1="22"
                      x2={x + barWidth / 2}
                      y2="116"
                      stroke="var(--chart-highlight)"
                      strokeWidth="1"
                      strokeDasharray="2 2"
                    />
                    <rect
                      x={x - 3}
                      y="22"
                      width={barWidth + 6}
                      height="90"
                      rx="2"
                      fill="color-mix(in srgb, var(--chart-highlight) 12%, transparent)"
                      stroke="var(--chart-highlight)"
                      strokeWidth="1"
                    />
                  </>
                ) : null}
                {total === 0 ? (
                  <line
                    x1={x}
                    y1="111"
                    x2={x + barWidth}
                    y2="111"
                    stroke="var(--border-hairline)"
                    strokeWidth="2"
                  />
                ) : null}
                {hOk > 0 ? (
                  <rect x={x} y={yOk} width={barWidth} height={hOk} fill="var(--chart-succeeded)" />
                ) : null}
                {hFlight > 0 ? (
                  <rect
                    x={x}
                    y={yFlight}
                    width={barWidth}
                    height={hFlight}
                    fill="var(--chart-in-flight)"
                  />
                ) : null}
                {hPending > 0 ? (
                  <rect
                    x={x}
                    y={yPending}
                    width={barWidth}
                    height={hPending}
                    fill="var(--chart-pending)"
                  />
                ) : null}
                {hFail > 0 ? (
                  <rect
                    x={x}
                    y={yFail}
                    width={barWidth}
                    height={hFail}
                    fill="var(--chart-failed)"
                  />
                ) : null}
                {showTick ? (
                  <>
                    <line
                      x1={x + barWidth / 2}
                      y1="112"
                      x2={x + barWidth / 2}
                      y2="117"
                      stroke="var(--chart-axis)"
                      strokeWidth="1"
                    />
                    <text
                      x={x + barWidth / 2}
                      y="132"
                      textAnchor={idx === 0 ? 'start' : idx === 23 ? 'end' : 'middle'}
                      fill={isSelected ? 'var(--text-primary)' : 'var(--text-secondary)'}
                      fontSize="10"
                      fontFamily="var(--font-mono)"
                      fontWeight={isSelected ? '600' : '400'}
                    >
                      {formatUtcHourShort(bucket.bucketStart)}
                    </text>
                  </>
                ) : null}
              </g>
            );
          })}
        </svg>

        <div className="telemetry-scrub-row" role="group" aria-label="Select UTC hour bucket">
          {validBuckets.map((bucket, idx) => {
            const total = bucket.succeeded + bucket.inFlight + bucket.pending + bucket.failed;
            const active = idx === clampedIdx;
            return (
              <button
                key={bucket.bucketStart}
                type="button"
                className={`telemetry-scrub-btn${active ? ' telemetry-scrub-btn--active' : ''}`}
                aria-pressed={active}
                aria-label={`${formatUtcHourShort(bucket.bucketStart)} total ${total}`}
                onClick={() => setSelectedIndex(idx)}
              >
                <span className="sr-only">{formatUtcHourShort(bucket.bucketStart)}</span>
              </button>
            );
          })}
        </div>

        {inspected ? (
          <div className="telemetry-bucket-readout tabular-nums" aria-live="polite">
            <div className="telemetry-bucket-stamp">
              <TechnicalLabel tone="signal">Selected Bucket</TechnicalLabel>
              <MonospaceValue as="time" dateTime={inspected.bucketStart}>
                {inspected.bucketStart}
              </MonospaceValue>
            </div>
            <div className="telemetry-bucket-metrics">
              <span className="meta-pill">Succeeded: {inspected.succeeded}</span>
              <span className="meta-pill">In Flight: {inspected.inFlight}</span>
              <span className="meta-pill">Pending: {inspected.pending}</span>
              <span className="meta-pill">Failed: {inspected.failed}</span>
              <span className="meta-pill">
                Total:{' '}
                {inspected.succeeded + inspected.inFlight + inspected.pending + inspected.failed}
              </span>
            </div>
          </div>
        ) : null}
      </div>
    </VisualizationFrame>
  );
}

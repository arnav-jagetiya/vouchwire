import type { DeliveryAttemptDto, DeliverySummaryDto } from '../../lib/api';
import { MonospaceValue } from '../../components/ui/MonospaceValue';
import { SignalStatus, type SignalStatusKind } from '../../components/ui/SignalStatus';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
import { TimelineMarker, type TimelineMarkerKind } from '../../components/ui/TimelineMarker';
import { VisualizationFrame } from '../../components/ui/VisualizationFrame';
import {
  analyzeAttemptHistory,
  formatDurationMs,
  formatUtcTimestamp,
  type ClaimResolutionKind,
} from './inspectorModel';

function markerKindForResolution(resolution: ClaimResolutionKind): TimelineMarkerKind {
  switch (resolution) {
    case 'succeeded':
      return 'succeeded';
    case 'failed':
      return 'failed';
    case 'abandoned':
      return 'abandoned';
    case 'late':
      return 'late';
    case 'in-flight':
      return 'claim';
    case 'unrecorded':
    default:
      return 'horizon';
  }
}

function signalKindForResolution(resolution: ClaimResolutionKind): SignalStatusKind {
  switch (resolution) {
    case 'succeeded':
      return 'succeeded';
    case 'failed':
      return 'failed';
    case 'abandoned':
      return 'abandoned';
    case 'late':
      return 'late';
    case 'in-flight':
      return 'in-flight';
    case 'unrecorded':
    default:
      return 'neutral';
  }
}

export interface ExecutionWaterfallProps {
  delivery: DeliverySummaryDto;
  attempts: DeliveryAttemptDto[];
}

/**
 * Signal Loom Delivery Execution Waterfall plotting chronological `(attemptNumber, claimVersion)`
 * ownership spans with full semantic tabular parity and zero fabricated sub-timings.
 */
export function ExecutionWaterfall({ delivery, attempts }: ExecutionWaterfallProps) {
  const analysis = analyzeAttemptHistory(attempts, delivery);
  const status = analysis.groups.length === 0 ? 'empty' : 'ready';

  const emptyDescription =
    delivery.status === 'FAILED' && delivery.terminalReason === 'RETRY_HORIZON_EXHAUSTED'
      ? 'Event retry horizon elapsed before a worker claimed this delivery (terminalised without incrementing attempt_count).'
      : delivery.status === 'FAILED' && delivery.terminalReason
        ? `Delivery reached terminal state (${delivery.terminalReason}) before recording attempt history.`
        : 'No worker claim records persisted yet. Waiting for an active delivery worker to acquire a SKIP LOCKED lease.';

  return (
    <VisualizationFrame
      eyebrow="CHRONOLOGICAL EXECUTION WATERFALL"
      title={`02 · Chronological Attempts (${attempts.length})`}
      description="Groups append-only delivery_attempt rows by (attemptNumber, claimVersion) ownership identity. Plots persisted claim/finish instants and HTTP round-trip latencyMs only; DNS/TLS sub-phases, worker host IDs, and response bodies are not recorded."
      status={status}
      emptyTitle="No worker attempts recorded yet"
      emptyDescription={emptyDescription}
      legend={[
        { key: 'succeeded', label: 'Succeeded', token: 'succeeded' },
        { key: 'failed', label: 'Failed', token: 'failed' },
        { key: 'in-flight', label: 'In Flight', token: 'in-flight' },
        { key: 'abandoned', label: 'Abandoned', token: 'abandoned' },
        { key: 'late', label: 'Late Send (Fenced)', token: 'pending' },
      ]}
      tableCaption={`Delivery ${delivery.id.slice(0, 8)} execution ownership history (${analysis.groups.length} claim groups)`}
      tableColumns={[
        { key: 'ownership', label: 'Claim' },
        { key: 'resolution', label: 'Resolution' },
        { key: 'claimedAt', label: 'Claimed (UTC)' },
        { key: 'settledAt', label: 'Settled / Lease (UTC)' },
        { key: 'httpStatus', label: 'HTTP', numeric: true },
        { key: 'latency', label: 'Latency', numeric: true },
        { key: 'detail', label: 'Classification & Fencing Notes' },
      ]}
      tableRows={analysis.groups.map((g) => ({
        ownership: `#${g.attemptNumber} · v${g.claimVersion}`,
        resolution: g.resolutionLabel,
        claimedAt: formatUtcTimestamp(g.claimedAt),
        settledAt: g.settledAt
          ? formatUtcTimestamp(g.settledAt)
          : g.leaseExpiresAt
            ? `Lease until ${formatUtcTimestamp(g.leaseExpiresAt)}`
            : 'Unrecorded',
        httpStatus: g.statusCode ?? '—',
        latency: formatDurationMs(g.latencyMs),
        detail:
          g.lateSendRow && g.abandonedRow
            ? `${g.errorCategory ?? 'LEASE_EXPIRED'} (reaper ABANDONED + worker LATE_SEND fenced)`
            : (g.errorCategory ?? (g.hasMissingOutcome ? 'Outcome Unrecorded' : '—')),
      }))}
    >
      <div className="waterfall-stage-stack">
        {analysis.inconsistencies.length > 0 ? (
          <div className="vw-banner vw-banner--warning" role="alert">
            <div>
              <strong>Attempt history integrity warning</strong>
              <ul className="waterfall-anomaly-list">
                {analysis.inconsistencies.map((msg) => (
                  <li key={msg}>{msg}</li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}

        {analysis.spanStartIso && analysis.spanEndIso ? (
          <div className="waterfall-axis-meta tabular-nums">
            <TechnicalLabel tone="faint">
              Window Span · {formatDurationMs(analysis.spanMs)}
            </TechnicalLabel>
            <div className="waterfall-axis-bounds">
              <MonospaceValue as="time" dateTime={analysis.spanStartIso}>
                {analysis.spanStartIso}
              </MonospaceValue>
              <span aria-hidden="true">→</span>
              <MonospaceValue as="time" dateTime={analysis.spanEndIso}>
                {analysis.spanEndIso}
              </MonospaceValue>
            </div>
          </div>
        ) : null}

        <ol className="waterfall-list" aria-label="Chronological claim ownership timeline">
          {analysis.groups.map((group) => (
            <li key={group.key} className={`waterfall-row waterfall-row--${group.resolution}`}>
              <div className="waterfall-row-head">
                <div className="waterfall-row-identity">
                  <TimelineMarker
                    kind={markerKindForResolution(group.resolution)}
                    label={`Attempt #${group.attemptNumber} · v${group.claimVersion}`}
                    size="sm"
                  />
                  <SignalStatus
                    status={signalKindForResolution(group.resolution)}
                    label={group.resolutionLabel}
                    compact
                  />
                </div>
                <div className="waterfall-row-metrics tabular-nums">
                  {group.statusCode != null ? (
                    <span className="meta-pill">HTTP {group.statusCode}</span>
                  ) : null}
                  {group.latencyMs != null ? (
                    <span className="meta-pill">{formatDurationMs(group.latencyMs)}</span>
                  ) : null}
                  {group.errorCategory ? (
                    <code className="waterfall-error-code">{group.errorCategory}</code>
                  ) : null}
                </div>
              </div>

              <div className="waterfall-bar-track" aria-hidden="true">
                <span
                  className={`waterfall-bar waterfall-bar--${group.resolution}`}
                  style={{ left: `${group.startPct}%`, width: `${group.widthPct}%` }}
                />
              </div>

              <p className="waterfall-row-detail">{group.detailText}</p>

              <div className="waterfall-row-times tabular-nums">
                <span>
                  Claimed:{' '}
                  <MonospaceValue as="time" dateTime={group.claimedAt}>
                    {formatUtcTimestamp(group.claimedAt)}
                  </MonospaceValue>
                </span>
                {group.settledAt ? (
                  <span>
                    Settled:{' '}
                    <MonospaceValue as="time" dateTime={group.settledAt}>
                      {formatUtcTimestamp(group.settledAt)}
                    </MonospaceValue>
                  </span>
                ) : group.leaseExpiresAt ? (
                  <span>
                    Lease Expires:{' '}
                    <MonospaceValue as="time" dateTime={group.leaseExpiresAt}>
                      {formatUtcTimestamp(group.leaseExpiresAt)}
                    </MonospaceValue>
                  </span>
                ) : (
                  <span className="waterfall-unrecorded-note">
                    {group.hasMissingOutcome ? 'No finish/abandon row recorded' : 'In progress'}
                  </span>
                )}
              </div>

              {group.abandonedRow && group.lateSendRow ? (
                <div className="waterfall-fenced-callout">
                  <SignalStatus status="late" label="LATE_SEND Fenced" compact />
                  <span>
                    Fenced completion recorded at{' '}
                    <MonospaceValue
                      as="time"
                      dateTime={group.lateSendRow.finishedAt ?? group.lateSendRow.createdAt}
                    >
                      {formatUtcTimestamp(
                        group.lateSendRow.finishedAt ?? group.lateSendRow.createdAt,
                      )}
                    </MonospaceValue>
                    {group.lateSendRow.statusCode != null
                      ? ` (HTTP ${group.lateSendRow.statusCode})`
                      : ''}
                    {group.lateSendRow.errorCategory ? ` · ${group.lateSendRow.errorCategory}` : ''}
                  </span>
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      </div>
    </VisualizationFrame>
  );
}

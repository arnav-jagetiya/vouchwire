import { HairlineDivider } from '../../components/ui/HairlineDivider';
import { InstrumentHeader } from '../../components/ui/InstrumentHeader';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { MetricReadout } from '../../components/ui/MetricReadout';
import { MonospaceValue } from '../../components/ui/MonospaceValue';
import { SignalStatus } from '../../components/ui/SignalStatus';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
import { TimelineMarker } from '../../components/ui/TimelineMarker';
import { VisualizationFrame } from '../../components/ui/VisualizationFrame';
import { PREVIEW_FIXTURE_CAPTURED_AT, PREVIEW_HOURLY_BUCKETS_24H } from './signalWorkbenchData';

const FIXTURE_TOTALS = PREVIEW_HOURLY_BUCKETS_24H.reduce(
  (acc, item) => ({
    succeeded: acc.succeeded + item.succeeded,
    pending: acc.pending + item.pending,
    inFlight: acc.inFlight + item.inFlight,
    failed: acc.failed + item.failed,
    total: acc.total + item.succeeded + item.pending + item.inFlight + item.failed,
  }),
  { succeeded: 0, pending: 0, inFlight: 0, failed: 0, total: 0 },
);

const MAX_BUCKET_HEIGHT = Math.max(
  1,
  ...PREVIEW_HOURLY_BUCKETS_24H.map((b) => b.succeeded + b.pending + b.inFlight + b.failed),
);

const FIXTURE_AUDIT_ITEMS = [
  {
    ts: '14:00:00Z',
    actor: 'OWNER / ops@acme-billing.example',
    action: 'ENDPOINT_SECRET_ROTATED',
    target: 'ep_billing_primary -> key_version=2 (previous v1 retained until retiredAt)',
    tone: 'succeeded' as const,
  },
  {
    ts: '14:01:50Z',
    actor: 'SYSTEM / worker-01',
    action: 'ENDPOINT_AUTO_DISABLED',
    target: 'ep_ssrf_probe -> reason=SECURITY (169.254.169.254 pre-socket SSRF rejected)',
    tone: 'failed' as const,
  },
  {
    ts: '14:04:00Z',
    actor: 'MAINTAINER / ops@acme-billing.example',
    action: 'DELIVERY_REPLAY_CREATED',
    target: 'Alternate fixture dlv_01JFM99400 (3/3 FAILED) -> single child dlv_01JFM99401 (0/8)',
    tone: 'in-flight' as const,
  },
];

export function ProductPreviews() {
  return (
    <section aria-labelledby="previews-heading" className="previews-section">
      <InstrumentHeader
        eyebrow="CONSOLE INSTRUMENT PREVIEWS"
        title="Inspectable Telemetry, Attempt Waterfalls & Secret Audits"
        titleId="previews-heading"
        editorial
        description="Illustrative product views rendered from static preview fixtures—demonstrating exact backend contracts without claiming live production traffic."
        actions={<StatusBadge tone="neutral">Preview Fixture</StatusBadge>}
      />

      <div className="previews-stack">
        {/* 1. Operational Console Telemetry Fixture (24 contiguous UTC buckets) */}
        <VisualizationFrame
          eyebrow="Preview Fixture / Workspace Summary"
          title="24h UTC Delivery Outcome Telemetry"
          description={`Static rolling 24-hour fixture (snapshot captured at ${PREVIEW_FIXTURE_CAPTURED_AT}, buckets 2026-12-14T14:00:00Z through 2026-12-15T13:00:00Z) matching hourlyBuckets24h with full tabular parity.`}
          legend={[
            { key: 'succeeded', label: 'Succeeded', token: 'succeeded' },
            { key: 'failed', label: 'Failed', token: 'failed' },
            { key: 'in-flight', label: 'In Flight', token: 'in-flight' },
            { key: 'pending', label: 'Pending', token: 'pending' },
          ]}
          tableCaption="Preview Fixture 24h UTC sample buckets"
          tableColumns={[
            { key: 'bucketStart', label: 'bucketStart (UTC)' },
            { key: 'succeeded', label: 'Succeeded', numeric: true },
            { key: 'failed', label: 'Failed', numeric: true },
            { key: 'inFlight', label: 'In Flight', numeric: true },
            { key: 'pending', label: 'Pending', numeric: true },
          ]}
          tableRows={PREVIEW_HOURLY_BUCKETS_24H.map((bucket) => ({
            bucketStart: bucket.bucketStart,
            succeeded: bucket.succeeded,
            failed: bucket.failed,
            inFlight: bucket.inFlight,
            pending: bucket.pending,
          }))}
          actions={<StatusBadge tone="neutral">Preview Fixture</StatusBadge>}
        >
          <div className="preview-metrics-row">
            <MetricReadout
              label="Fixture 24h Deliveries"
              value={FIXTURE_TOTALS.total.toLocaleString('en-US')}
              unit="rows"
              tone="succeeded"
              hint={`${FIXTURE_TOTALS.succeeded.toLocaleString('en-US')} succeeded (Preview Fixture)`}
            />
            <MetricReadout
              label="Pending / In Flight"
              value={`${FIXTURE_TOTALS.pending} / ${FIXTURE_TOTALS.inFlight}`}
              unit="active"
              tone="pending"
              hint="Static fixture queue slice"
            />
            <MetricReadout
              label="Terminal Failed"
              value={FIXTURE_TOTALS.failed}
              unit="deliveries"
              tone="failed"
              hint="Replay-eligible fixture count"
            />
          </div>

          <svg
            viewBox="0 0 720 132"
            className="preview-bars-svg"
            role="img"
            aria-label="Preview Fixture stacked bar chart across 24 contiguous rolling UTC hour buckets ending at the snapshot hour 2026-12-15T13:00:00Z"
          >
            <line x1="20" y1="106" x2="700" y2="106" stroke="var(--chart-axis)" strokeWidth="1" />
            {PREVIEW_HOURLY_BUCKETS_24H.map((bucket, idx) => {
              const slotWidth = 28;
              const x = 24 + idx * slotWidth;
              const barWidth = 18;
              const chartHeight = 88;
              const scale = (n: number) => Math.round((n / MAX_BUCKET_HEIGHT) * chartHeight);

              const hOk = Math.max(2, scale(bucket.succeeded));
              const hFlight = bucket.inFlight > 0 ? Math.max(2, scale(bucket.inFlight)) : 0;
              const hPending = bucket.pending > 0 ? Math.max(2, scale(bucket.pending)) : 0;
              const hFail = bucket.failed > 0 ? Math.max(3, scale(bucket.failed)) : 0;

              let yCursor = 106;
              const yOk = yCursor - hOk;
              yCursor = yOk;
              const yFlight = yCursor - hFlight;
              yCursor = yFlight;
              const yPending = yCursor - hPending;
              yCursor = yPending;
              const yFail = yCursor - hFail;

              const showTick = idx === 0 || idx === 6 || idx === 12 || idx === 18 || idx === 23;

              return (
                <g key={bucket.bucketStart}>
                  <rect
                    x={x}
                    y={yOk}
                    width={barWidth}
                    height={hOk}
                    rx="1.5"
                    fill="var(--chart-succeeded)"
                  />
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
                    <text
                      x={x + barWidth / 2}
                      y="123"
                      textAnchor="middle"
                      fill="var(--text-secondary)"
                      fontSize="10"
                      fontFamily="var(--font-mono)"
                    >
                      {bucket.label}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
        </VisualizationFrame>

        <div className="previews-pair-grid">
          {/* 2. Delivery Execution Waterfall Fixture (exact evt_invoice_9921 -> dlv_01JFM99210 arc) */}
          <InstrumentSurface
            tone="plane"
            density="standard"
            accentEdge
            ariaLabel="Delivery execution waterfall preview fixture"
            className="preview-ledger-pane"
          >
            <InstrumentHeader
              eyebrow="Preview Fixture / Delivery Inspector"
              title="Execution Waterfall & Fencing"
              titleAs="h3"
              description="evt_invoice_9921 -> dlv_01JFM99210: stale v1 504 (seeded 65,000 ms LATE_SEND) vs Worker B Claim v2 (14:02:00.000Z) -> 200 OK (14:02:00.051Z, seeded 51 ms)."
              actions={<StatusBadge tone="neutral">Preview Fixture</StatusBadge>}
            />
            <HairlineDivider />
            <ul className="preview-waterfall-list">
              <li className="preview-waterfall-row">
                <TimelineMarker
                  kind="origin"
                  label="Worker A Claim v1 + Outbox (max_attempts=8)"
                  displayTimestamp="14:00:00Z"
                  size="sm"
                />
                <div className="preview-waterfall-bar-track" aria-hidden="true">
                  <span className="preview-waterfall-bar preview-waterfall-bar--origin" />
                </div>
              </li>
              <li className="preview-waterfall-row">
                <TimelineMarker
                  kind="abandoned"
                  label="Claim v1 Reaped (ABANDONED +60s)"
                  displayTimestamp="14:01:00Z"
                  size="sm"
                />
                <div className="preview-waterfall-bar-track" aria-hidden="true">
                  <span className="preview-waterfall-bar preview-waterfall-bar--abandoned" />
                </div>
              </li>
              <li className="preview-waterfall-row">
                <TimelineMarker
                  kind="late"
                  label="Worker A LATE_SEND 504 (seeded 65,000 ms)"
                  displayTimestamp="14:01:50Z"
                  size="sm"
                />
                <div className="preview-waterfall-bar-track" aria-hidden="true">
                  <span className="preview-waterfall-bar preview-waterfall-bar--late" />
                </div>
              </li>
              <li className="preview-waterfall-row">
                <TimelineMarker
                  kind="claim"
                  label="Worker B Claim v2 (CLAIM_RESULT)"
                  displayTimestamp="14:02:00.000Z"
                  size="sm"
                />
                <div className="preview-waterfall-bar-track" aria-hidden="true">
                  <span className="preview-waterfall-bar preview-waterfall-bar--claim" />
                </div>
              </li>
              <li className="preview-waterfall-row">
                <TimelineMarker
                  kind="succeeded"
                  label="Claim v2 SUCCEEDED HTTP 200 (seeded 51 ms)"
                  displayTimestamp="14:02:00.051Z"
                  size="sm"
                />
                <div className="preview-waterfall-bar-track" aria-hidden="true">
                  <span className="preview-waterfall-bar preview-waterfall-bar--succeeded" />
                </div>
              </li>
            </ul>
          </InstrumentSurface>

          {/* 3. Audit & Secret Rotation Fixture */}
          <InstrumentSurface
            tone="rail"
            density="standard"
            accentEdge
            ariaLabel="Audit and secret rotation preview fixture"
            className="preview-ledger-pane"
          >
            <InstrumentHeader
              eyebrow="Preview Fixture / Endpoint Governance"
              title="Audit Trail & Secret Rotation"
              titleAs="h3"
              description="Oldest-first co-signing overlap (v1 + v2) alongside SECURITY and single-child replay audit records."
              actions={<StatusBadge tone="neutral">Preview Fixture</StatusBadge>}
            />
            <HairlineDivider />
            <div className="preview-rotation-strip">
              <div className="preview-rotation-meta">
                <TechnicalLabel tone="faint">Secret Lifecycle Snapshot</TechnicalLabel>
                <MonospaceValue as="span" tone="signal">
                  v1 + v2 co-signed oldest-first until retiredAt
                </MonospaceValue>
              </div>
              <p className="preview-rotation-note">
                Secret material stays AES-GCM encrypted at rest and is revealed once at creation or
                rotation.
              </p>
            </div>
            <ul className="preview-audit-list">
              {FIXTURE_AUDIT_ITEMS.map((item) => (
                <li key={item.ts} className="preview-audit-item">
                  <div className="preview-audit-head">
                    <MonospaceValue as="time" tone="faint">
                      {item.ts}
                    </MonospaceValue>
                    <SignalStatus status={item.tone} label={item.action} compact />
                  </div>
                  <p className="preview-audit-target">{item.target}</p>
                  <TechnicalLabel tone="faint">{item.actor}</TechnicalLabel>
                </li>
              ))}
            </ul>
          </InstrumentSurface>
        </div>
      </div>
    </section>
  );
}

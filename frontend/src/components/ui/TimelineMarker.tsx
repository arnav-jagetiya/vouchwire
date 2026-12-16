export type TimelineMarkerKind =
  'origin' | 'claim' | 'succeeded' | 'failed' | 'abandoned' | 'late' | 'horizon';

export interface TimelineMarkerProps {
  kind: TimelineMarkerKind;
  label?: string;
  timestamp?: string;
  displayTimestamp?: string;
  size?: 'sm' | 'md';
  className?: string;
}

const MARKER_CLASS: Record<TimelineMarkerKind, string> = {
  origin: 'vw-timeline-marker--origin',
  claim: 'vw-timeline-marker--claim',
  succeeded: 'vw-timeline-marker--succeeded',
  failed: 'vw-timeline-marker--failed',
  abandoned: 'vw-timeline-marker--abandoned',
  late: 'vw-timeline-marker--late',
  horizon: 'vw-timeline-marker--horizon',
};

const DEFAULT_MARKER_LABEL: Record<TimelineMarkerKind, string> = {
  origin: 'Event ingested',
  claim: 'Claim leased',
  succeeded: 'Delivery succeeded',
  failed: 'Delivery failed',
  abandoned: 'Claim abandoned',
  late: 'Late send recorded',
  horizon: 'Retry horizon deadline',
};

function MarkerGlyph({ kind, px }: { kind: TimelineMarkerKind; px: number }) {
  return (
    <svg width={px} height={px} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      {kind === 'origin' ? (
        <>
          <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="8" cy="8" r="2" fill="currentColor" />
        </>
      ) : null}
      {kind === 'claim' ? (
        <polygon
          points="8,2 14,8 8,14 2,8"
          stroke="currentColor"
          strokeWidth="1.6"
          fill="currentColor"
          fillOpacity="0.2"
        />
      ) : null}
      {kind === 'succeeded' ? <circle cx="8" cy="8" r="5.5" fill="currentColor" /> : null}
      {kind === 'failed' ? (
        <>
          <rect
            x="2.5"
            y="2.5"
            width="11"
            height="11"
            rx="1.5"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <path
            d="M5.5 5.5L10.5 10.5M10.5 5.5L5.5 10.5"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </>
      ) : null}
      {kind === 'abandoned' ? (
        <>
          <rect
            x="2.5"
            y="2.5"
            width="11"
            height="11"
            rx="1.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray="2.2 1.6"
          />
          <path
            d="M4.5 11.5L11.5 4.5"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </>
      ) : null}
      {kind === 'late' ? (
        <polygon
          points="8,2.5 14,13 2,13"
          stroke="currentColor"
          strokeWidth="1.6"
          fill="currentColor"
          fillOpacity="0.2"
          strokeLinejoin="round"
        />
      ) : null}
      {kind === 'horizon' ? (
        <>
          <line
            x1="8"
            y1="2"
            x2="8"
            y2="14"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <line
            x1="3.5"
            y1="2.5"
            x2="12.5"
            y2="2.5"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <line
            x1="3.5"
            y1="13.5"
            x2="12.5"
            y2="13.5"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </>
      ) : null}
    </svg>
  );
}

export function TimelineMarker({
  kind,
  label,
  timestamp,
  displayTimestamp,
  size = 'md',
  className,
}: TimelineMarkerProps) {
  const px = size === 'sm' ? 14 : 16;
  const visibleLabel = label ?? DEFAULT_MARKER_LABEL[kind];

  return (
    <span
      className={['vw-timeline-marker', MARKER_CLASS[kind], className].filter(Boolean).join(' ')}
    >
      <span className="vw-timeline-glyph">
        <MarkerGlyph kind={kind} px={px} />
      </span>
      <span>{visibleLabel}</span>
      {displayTimestamp || timestamp ? (
        <time dateTime={timestamp} className="vw-timeline-marker-time">
          {displayTimestamp ?? timestamp}
        </time>
      ) : null}
    </span>
  );
}

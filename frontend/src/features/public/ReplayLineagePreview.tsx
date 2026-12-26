import { useId } from 'react';
import { GitBranch } from 'lucide-react';
import type { DeliverySummaryDto } from '../../lib/api';
import type { LandingScenario } from './landingScenarios';

interface ReplayLineagePreviewProps {
  scenario: LandingScenario;
  liveDelivery?: DeliverySummaryDto | null;
}

/**
 * Floating spatial Replay Lineage preview paired with EventFolio on the landing stage.
 * Uses truthful demonstration labels for anonymous visitors and real DeliverySummaryDto
 * lineage fields for authenticated users.
 */
export function ReplayLineagePreview({ scenario, liveDelivery }: ReplayLineagePreviewProps) {
  const gradId = useId();
  const isReplay = liveDelivery
    ? Boolean(liveDelivery.replayOfDeliveryId || liveDelivery.childReplayDeliveryId)
    : scenario.id === 'replay';

  const summaryLine = liveDelivery
    ? liveDelivery.childReplayDeliveryId
      ? `D0 -> ${liveDelivery.childReplayDeliveryId} · Child created`
      : liveDelivery.replayOfDeliveryId
        ? `${liveDelivery.replayOfDeliveryId} -> D1 · Audit intact`
        : 'Single delivery · Audit intact'
    : scenario.id === 'replay'
      ? 'D0 -> D1 · Audit intact'
      : scenario.id === 'fenced'
        ? 'v1 fenced -> v2 200 OK · Audit intact'
        : 'Audit intact · Lineage ready';

  const footerLabel = liveDelivery
    ? `${liveDelivery.status} · ${liveDelivery.attemptCount}/${liveDelivery.maxAttempts} attempts`
    : 'Simulated lineage preview';

  return (
    <aside className="vw-lineage-panel" aria-label="Replay lineage preview">
      <div className="vw-lineage-head">
        <span className="vw-lineage-title">
          <GitBranch size={14} aria-hidden="true" />
          <span>Replay Lineage</span>
        </span>
        <span className="vw-lineage-badge mono">{liveDelivery ? 'LIVE' : 'DEMO'}</span>
      </div>

      <p className="vw-lineage-summary mono">{summaryLine}</p>

      <svg className="vw-lineage-graph" viewBox="0 0 260 52" fill="none" aria-hidden="true">
        <defs>
          <linearGradient
            id={gradId}
            x1="16"
            y1="26"
            x2="244"
            y2="26"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="var(--brand-conduit-start)" />
            <stop offset="100%" stopColor="var(--brand-conduit-end)" />
          </linearGradient>
        </defs>
        <path d="M 20 28 L 136 28" stroke="var(--border-subtle)" strokeWidth="1.5" />
        <path
          d="M 136 28 C 166 28, 174 14, 210 14 L 240 14"
          stroke={`url(#${gradId})`}
          strokeWidth={isReplay ? '2.2' : '1.5'}
        />
        <path
          d="M 136 28 C 166 28, 174 40, 210 40 L 240 40"
          stroke="var(--border-subtle)"
          strokeWidth="1.3"
          strokeDasharray="3 3"
        />
        <circle
          cx="20"
          cy="28"
          r="4"
          fill="var(--bg-canvas)"
          stroke="var(--border-strong)"
          strokeWidth="1.5"
        />
        <circle
          cx="78"
          cy="28"
          r="4"
          fill="var(--bg-canvas)"
          stroke="var(--brand-conduit-start)"
          strokeWidth="1.8"
        />
        <circle cx="136" cy="28" r="4.5" fill="var(--brand-conduit-start)" />
        <circle cx="212" cy="14" r="4.5" fill="var(--brand-conduit-end)" />
        <circle
          cx="212"
          cy="40"
          r="3.5"
          fill="var(--bg-canvas)"
          stroke="var(--border-subtle)"
          strokeWidth="1.4"
        />
      </svg>

      <div className="vw-lineage-foot mono">{footerLabel}</div>
    </aside>
  );
}
